import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { EventHub } from '../host/events.js';
import { createLocalActivity } from '../host/local-activity.js';
import { createThreadSync } from '../host/sync.js';

const canProbe = process.platform === 'linux' && spawnSync('flock', ['--version']).status === 0;

test('local activity requires a matching open turn and a current writer', { skip: !canProbe }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'mek-local-activity-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const id = '00300000-0000-0000-0000-000000000001';
  const turnId = '00300000-0000-0000-0000-000000000002';
  const path = join(home, 'rollout.jsonl');
  const lockDir = join(home, 'thread-writer-locks');
  const lock = join(lockDir, id + '.lock');
  const startedAt = Date.now() - 5000;
  const line = type => JSON.stringify({ timestamp: new Date(startedAt).toISOString(), type: 'event_msg', payload: { type, turn_id: turnId } }) + '\n';
  await mkdir(lockDir);
  await writeFile(lock, '');
  await utimes(lock, new Date(startedAt - 1000), new Date(startedAt - 1000));
  const longOutput = JSON.stringify({ type: 'test', text: 'x'.repeat(9 * 1024 * 1024) }) + '\n';
  await writeFile(path, line('task_started') + longOutput);
  const hub = new EventHub(), activity = createLocalActivity(hub, home);
  const thread = { id, path, status: { type: 'notLoaded' } };
  const runtime = { isOwned: () => false, request: async method => method === 'thread/read' ? { thread }
    : { data: [{ id: turnId, status: 'interrupted', items: [] }] } };
  const sync = createThreadSync(runtime, hub, undefined, activity);

  assert.equal(await activity.inspect(thread), null);
  const child = spawn('flock', ['-x', '-F', lock, '/bin/sh', '-c', 'printf held; read -r line'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const exited = once(child, 'exit');
  t.after(() => { child.stdin.end(); return exited; });
  assert.equal(await Promise.race([once(child.stdout, 'data').then(([data]) => String(data)), exited.then(() => null)]), 'held');
  assert.deepEqual(await activity.inspect(thread), { turnId, startedAt });
  const cold = createLocalActivity(hub, home);
  assert.deepEqual(await cold.inspect(thread), { turnId, startedAt });
  const observed = await sync({ threadId: id });
  assert.equal(observed.observation.source, 'local');
  assert.equal(observed.turns[0].status, 'inProgress');
  const noTurns = { ...runtime, request: async method => method === 'thread/read' ? { thread } : { data: [] } };
  const beforeHistory = await createThreadSync(noTurns, hub, undefined, activity)({ threadId: id });
  assert.equal(beforeHistory.observation.state, 'running');
  assert.deepEqual(beforeHistory.turns, []);

  await appendFile(path, line('task_complete').slice(0, -2));
  assert.deepEqual(await activity.inspect(thread), { turnId, startedAt });
  await appendFile(path, '}\n' + longOutput);
  assert.equal(await activity.inspect(thread), null);
  assert.equal(await createLocalActivity(hub, home).inspect(thread), null);
  await appendFile(path, line('task_started'));
  await utimes(lock, new Date(), new Date());
  assert.equal(await activity.inspect(thread), null);
  child.stdin.end();
  await exited;
  const unknown = await sync({ threadId: id });
  assert.equal(unknown.observation.verified, false);
  assert.equal(unknown.turns[0].status, 'unknown');
});
