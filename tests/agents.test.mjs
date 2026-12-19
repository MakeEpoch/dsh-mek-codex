import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createSessions } from '../host/agents/sessions.js';
import { createRegistry } from '../host/agents/registry.js';
import { installAgentWeb } from '../host/agents/web.js';

test('a late subscriber replays current metadata for new and updated sessions without chat bodies', async (t) => {
  const { state, b, dir } = setup(t);
  const first = await b.create({ agentId: 'demo', cwd: dir });
  let open;
  const events = {
    version: 1,
    register(topic, handler) {
      assert.equal(topic, 'agents.sessions');
      open = handler;
    },
  };
  installAgentWeb({ inject: (_, run) => run({ get: () => events, effect: (fn) => fn() }) }, {}, {}, state);
  let snapshot;
  const dispose = open(
    {
      snapshot: (name, rows) => {
        assert.equal(name, 'sessions');
        snapshot = rows;
      },
      patch: (base, name, changes) => {
        assert.equal(base, 'sessions');
        assert.equal(name, 'session');
        snapshot = { ...snapshot, ...changes };
      },
    },
    { signal: new AbortController().signal },
  );
  t.after(dispose);
  const second = await b.create({ agentId: 'demo', cwd: dir });
  await b.send({ ...first, requestId: 'late-tab', text: 'approval' });
  await until(() => snapshot[first.threadId].status === 'waiting-approval');
  assert.equal(snapshot[second.threadId].status, 'idle');
  assert.deepEqual(Object.values(snapshot), state.list());
  for (const key of ['turns', 'approval', 'nativeId']) assert.equal(key in snapshot[first.threadId], false);
});

export function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mek-agents-'));
  const states = [];
  t.after(() => {
    for (const state of states) state.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const open = () => {
    const r = createRegistry();
    const state = createSessions(r, dir, {
      acpAgents: [
        {
          id: 'demo',
          name: 'Demo',
          command: process.execPath,
          args: [new URL('./acp-fixture.mjs', import.meta.url).pathname],
        },
      ],
    });
    states.push(state);
    return { state, b: r.bridge };
  };
  return { dir, open, ...open() };
}
async function until(fn) {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await wait(20);
  }
  assert.fail('timed out');
}
test('independent approvals, stale interrupt protection and durable exact receipts', async (t) => {
  const { state, b, dir, open } = setup(t);
  t.after(() => state.close());
  const create = async () => ({ ...(await b.create({ agentId: 'demo', cwd: dir })), requestId: 'r', text: 'test' });
  const a = await create(),
    other = await create();
  const [one, two] = await Promise.all([b.send(a), b.send(other)]);
  assert.equal((await b.send(a)).turnId, one.turnId);
  await until(() => state.read(a).approval && state.read(other).approval);
  const { key, choices } = state.read(a).approval;
  assert.equal(choices.length, 1);
  assert.throws(() => state.update({ ...other, action: 'decide', key, value: 'ok' }));
  state.update({ ...a, action: 'decide', key, value: 'ok' });
  await assert.rejects(b.interrupt({ ...other, turnId: one.turnId }));
  await b.interrupt(two);
  await until(() => !state.read(a).running && !state.read(other).running);
  assert.equal(state.read(other).status, 'interrupted');
  assert.equal(state.read(a).status, 'completed');
  state.close();
  const fresh = open();
  try {
    assert.equal((await fresh.b.send(a)).turnId, one.turnId);
    assert.equal((await fresh.b.readTurn(one)).text, 'testing');
    assert.equal(fresh.state.read(a).owned, false);
  } finally {
    fresh.state.close();
  }
});
test('unexpected ACP exit blocks automatic replay', async (t) => {
  const { state, b, dir } = setup(t);
  try {
    const a = await b.create({ agentId: 'demo', cwd: dir });
    await b.send({ ...a, text: 'crash', requestId: '1' });
    await until(() => state.read(a).status === 'unknown');
    await assert.rejects(b.send({ ...a, text: 'oops', requestId: '2' }));
  } finally {
    state.close();
  }
});

test('a restart preserves in-flight evidence and rejects stale read or approval actions', async (t) => {
  const { state, b, dir, open } = setup(t);
  const a = await b.create({ agentId: 'demo', cwd: dir });
  const timeline = [];
  const off = b.follow(a, (event) => timeline.push(event));
  const run = await b.send({ ...a, text: 'proof', requestId: 'first' });
  await until(() => timeline.some((e) => e.state === 'waiting-approval'));
  const { key } = state.read(a).approval;
  off();
  state.close();
  const fresh = open();
  try {
    assert.equal(fresh.state.read(a).status, 'unknown');
    assert.equal((await fresh.b.readTurn(run)).text, 'testing');
    assert.throws(() => fresh.state.update({ ...a, action: 'decide', key, value: 'ok' }));
    fresh.state.update({ ...a, action: 'read', turnId: 'stale' });
    assert.equal(fresh.state.read(a).unread, true);
    fresh.state.update({ ...run, action: 'ack' });
    assert.equal((await fresh.b.send({ ...a, text: 'proof', requestId: 'first' })).status, 'unknown');
  } finally {
    fresh.state.close();
  }
});
