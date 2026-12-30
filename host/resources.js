import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESOURCE_INTERVAL_MS, RESOURCES_SNAPSHOT } from '../shared/resources.js';

const PROC_ROOT = '/proc';
const CGROUP_ROOT = '/sys/fs/cgroup';
const CLOCK_TICKS = 100;

function procSample(pid) {
  try {
    const stat = readFileSync(join(PROC_ROOT, String(pid), 'stat'), 'utf8');
    const end = stat.lastIndexOf(')');
    if (end < 0) return null;
    const fields = stat.slice(end + 2).trim().split(/\s+/);
    const ticks = Number(fields[11]) + Number(fields[12]);
    const status = readFileSync(join(PROC_ROOT, String(pid), 'status'), 'utf8');
    const memory = Number(/^VmRSS:\s+(\d+) kB$/m.exec(status)?.[1] ?? 0) * 1024;
    return Number.isFinite(ticks) ? { ticks, memory } : null;
  } catch {
    return null;
  }
}

function scopedPids(pid) {
  const ids = new Set([pid]);
  if (process.platform !== 'linux') return ids;
  try {
    const line = readFileSync(join(PROC_ROOT, String(pid), 'cgroup'), 'utf8')
      .split('\n')
      .find((entry) => entry.startsWith('0::'));
    const relative = line?.slice(3);
    if (!relative) return ids;
    for (const value of readFileSync(join(CGROUP_ROOT, relative, 'cgroup.procs'), 'utf8').split(/\s+/)) {
      const valuePid = Number(value);
      if (Number.isInteger(valuePid) && valuePid > 0) ids.add(valuePid);
    }
  } catch {
    /* Linux without a readable cgroup is still supported through the root pid. */
  }
  return ids;
}

function emptyGroup() {
  return { memory: 0, cpu: 0 };
}

export function createResources(runtime, sessions) {
  const intervalNs = BigInt(RESOURCE_INTERVAL_MS) * 1_000_000n;
  let previousAt, previousDsh, latest, timer;
  const previousAgents = new Map();
  const followers = new Set();

  function read() {
    const now = process.hrtime.bigint();
    if (latest && now - previousAt < intervalNs) return latest;
    const elapsed = previousAt === undefined ? 1 : Number(now - previousAt) / 1e9;

    const usage = process.cpuUsage();
    const dsh = {
      memory: process.memoryUsage().rss,
      cpu: previousDsh ? Math.max(0, (usage.user - previousDsh.user + usage.system - previousDsh.system) / 10000 / elapsed) : 0,
    };
    previousAt = now;
    previousDsh = usage;

    const agentPids = new Set([
      ...(runtime?.resourcePids?.() ?? []),
      ...(sessions?.resourcePids?.() ?? []),
    ].filter((pid) => Number.isInteger(pid) && pid > 0));
    const expanded = new Set();
    for (const pid of agentPids) for (const value of scopedPids(pid)) expanded.add(value);
    expanded.delete(process.pid);
    const agent = emptyGroup();
    for (const pid of expanded) {
      const sample = procSample(pid);
      if (!sample) continue;
      agent.memory += sample.memory;
      const previous = previousAgents.get(pid);
      if (previous != null) agent.cpu += Math.max(0, (sample.ticks - previous) / CLOCK_TICKS / elapsed * 100);
      previousAgents.set(pid, sample.ticks);
    }
    for (const pid of previousAgents.keys()) if (!expanded.has(pid)) previousAgents.delete(pid);

    latest = {
      dsh,
      agent,
      sampledAt: Date.now(),
    };
    return latest;
  }

  function publish(follower, sample) {
    if (follower.last === sample) return;
    follower.last = sample;
    follower.output.snapshot(RESOURCES_SNAPSHOT, sample);
  }

  function tick() {
    timer = undefined;
    const sample = read();
    for (const follower of followers) publish(follower, sample);
    if (!followers.size) return;
    const remaining = intervalNs - (process.hrtime.bigint() - previousAt);
    timer = setTimeout(tick, Math.max(1, Math.ceil(Number(remaining) / 1e6)));
    timer.unref?.();
  }

  function follow(output, { signal } = {}) {
    if (signal?.aborted) return;
    const follower = { output, last: null };
    followers.add(follower);
    const stop = () => {
      if (!followers.delete(follower)) return;
      signal?.removeEventListener('abort', stop);
      if (!followers.size) {
        clearTimeout(timer);
        timer = undefined;
      }
    };
    signal?.addEventListener('abort', stop, { once: true });
    if (timer) publish(follower, read());
    else tick();
    return stop;
  }

  return { read, follow };
}
