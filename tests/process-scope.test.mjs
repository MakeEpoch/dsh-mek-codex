import assert from 'node:assert/strict';
import test from 'node:test';
import { scopeCommand, scopeEnabled } from '../host/process-scope.js';

test('agent scopes stay out of the dsh-web cgroup and keep their own memory cap', () => {
  const previous = process.env.MEK_AGENT_MEMORY_MAX;
  delete process.env.MEK_AGENT_MEMORY_MAX;
  try {
    const scoped = scopeCommand('/usr/bin/codex', ['app-server', '--stdio'], 'codex');
    assert.equal(scoped.command, 'systemd-run');
    assert.match(scoped.unit, /^mek-codex-\d+-[0-9a-f]+\.scope$/);
    assert.ok(scoped.args.includes('--slice=app.slice'));
    assert.ok(scoped.args.includes('--property=PartOf=dsh-web.service'));
    assert.ok(scoped.args.includes('--property=BindsTo=dsh-web.service'));
    assert.ok(scoped.args.includes('--property=MemoryHigh=8G'));
    assert.ok(scoped.args.includes('--property=MemoryMax=12G'));
    assert.ok(scoped.args.includes('--property=MemorySwapMax=4G'));
    assert.deepEqual(scoped.args.slice(-4), ['--', '/usr/bin/codex', 'app-server', '--stdio']);
    assert.equal(scoped.args.some((arg) => arg.includes('dsh-web.service.scope') || arg.includes('--slice=dsh-web')), false);
  } finally {
    if (previous == null) delete process.env.MEK_AGENT_MEMORY_MAX;
    else process.env.MEK_AGENT_MEMORY_MAX = previous;
  }
});

test('scope memory settings can be tuned without changing the command shape', () => {
  const previous = {
    high: process.env.MEK_AGENT_MEMORY_HIGH,
    max: process.env.MEK_AGENT_MEMORY_MAX,
    swap: process.env.MEK_AGENT_MEMORY_SWAP_MAX,
  };
  process.env.MEK_AGENT_MEMORY_HIGH = '6G';
  process.env.MEK_AGENT_MEMORY_MAX = '10G';
  process.env.MEK_AGENT_MEMORY_SWAP_MAX = '2G';
  try {
    const scoped = scopeCommand('/usr/bin/claude', [], 'claude');
    assert.ok(scoped.args.includes('--property=MemoryHigh=6G'));
    assert.ok(scoped.args.includes('--property=MemoryMax=10G'));
    assert.ok(scoped.args.includes('--property=MemorySwapMax=2G'));
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      const name = { high: 'MEK_AGENT_MEMORY_HIGH', max: 'MEK_AGENT_MEMORY_MAX', swap: 'MEK_AGENT_MEMORY_SWAP_MAX' }[key];
      if (value == null) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test('MEK_PROCESS_SCOPE=0 keeps the direct child process', () => {
  const previous = process.env.MEK_PROCESS_SCOPE;
  process.env.MEK_PROCESS_SCOPE = '0';
  try {
    assert.equal(scopeEnabled(), false);
  } finally {
    if (previous == null) delete process.env.MEK_PROCESS_SCOPE;
    else process.env.MEK_PROCESS_SCOPE = previous;
  }
});
