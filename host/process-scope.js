import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

// Keep a soft ceiling below the hard ceiling so an agent can reclaim memory
// before systemd has to terminate the whole process tree.
// Keep each Agent scope bounded even when a child tool or test process hangs.
// MemoryHigh also makes large file caches reclaimable before they crowd out
// the web host or sibling sessions.
const MEMORY_HIGH = () => process.env.MEK_AGENT_MEMORY_HIGH || '2G';
const MEMORY_MAX = () => process.env.MEK_AGENT_MEMORY_MAX || '4G';
const MEMORY_SWAP_MAX = () => process.env.MEK_AGENT_MEMORY_SWAP_MAX || '1G';

export function scopeEnabled() {
  if (process.env.MEK_PROCESS_SCOPE === '0') return false;
  if (process.env.MEK_PROCESS_SCOPE === '1') return true;
  return process.platform === 'linux' && Boolean(process.env.INVOCATION_ID);
}

export function scopeUnit(label) {
  const clean = String(label || 'agent').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'agent';
  return `mek-${clean}-${process.pid}-${randomBytes(3).toString('hex')}`;
}

export function scopeCommand(command, args, label) {
  const unit = scopeUnit(label);
  return {
    command: 'systemd-run',
    unit: `${unit}.scope`,
    args: [
      '--user', '--scope', '--collect', '--quiet',
      '--slice=app.slice',
      `--unit=${unit}`,
      '--property=PartOf=dsh-web.service',
      '--property=BindsTo=dsh-web.service',
      '--property=After=dsh-web.service',
      `--property=MemoryHigh=${MEMORY_HIGH()}`,
      `--property=MemoryMax=${MEMORY_MAX()}`,
      `--property=MemorySwapMax=${MEMORY_SWAP_MAX()}`,
      '--',
      command,
      ...args,
    ],
  };
}

export function spawnAgent(command, args, options = {}, label = 'agent') {
  const { isolatedEnv, ...spawnOptions } = options;
  if (!scopeEnabled()) return spawn(command, args, spawnOptions);
  const busKeys = ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'];
  const scoped = isolatedEnv
    ? scopeCommand('/usr/bin/env', [...busKeys.flatMap(key => ['-u', key]), command, ...args], label)
    : scopeCommand(command, args, label);
  if (isolatedEnv) {
    const busEnv = Object.fromEntries(busKeys.filter(key => process.env[key]).map(key => [key, process.env[key]]));
    spawnOptions.env = { ...spawnOptions.env, ...busEnv };
  }
  const child = spawn(scoped.command, scoped.args, spawnOptions);
  child.scopeUnit = scoped.unit;
  return child;
}
