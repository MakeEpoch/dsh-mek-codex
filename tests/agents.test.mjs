import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { setupInstaller } from '../host/agents/install.js';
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

test('agent enabled settings are backend-persisted and default to disabled', async (t) => {
  const { state, open } = setup(t);
  assert.equal(state.agentEnabled('demo'), false);
  assert.deepEqual(state.setAgentEnabled('demo', true), { agentId: 'demo', enabled: true });
  assert.equal(state.agentEnabled('demo'), true);
  state.close();
  const fresh = open();
  try {
    assert.equal(fresh.state.agentEnabled('demo'), true);
  } finally {
    fresh.state.close();
  }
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
    return { state, b: r.bridge, service: r.get('demo').service };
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
  const create = async () => ({
    ...(await b.create({ agentId: 'demo', cwd: dir })),
    requestId: 'r',
    text: 'test',
  });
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

test('built-in Grok uses native ACP flags, resumes and keeps approvals interactive', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mek-grok-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const command = join(dir, 'grok');
  const fixture = new URL('./acp-fixture.mjs', import.meta.url).href;
  writeFileSync(
    command,
    `#!${process.execPath}
if (JSON.stringify(process.argv.slice(2)) !== '["agent","--no-leader","stdio"]') process.exit(1);
import(${JSON.stringify(fixture)});
`,
    { mode: 0o700 },
  );
  const config = { agents: { grok: { command } } };
  const registry = createRegistry();
  const state = createSessions(registry, dir, config);
  try {
    const h = {};
    setupInstaller(h, dir, registry, config);
    const grok = h['agents.catalog']().find((a) => a.id === 'grok');
    assert.equal(grok.available, true);
    assert.equal(grok.login, command + ' login');
    assert.equal(grok.installable, false);
    const b = registry.bridge;
    const a = await b.create({ agentId: 'grok', cwd: dir });
    state.update({ ...a, action: 'release' });
    await b.attach(a);
    const rec = await b.send({ ...a, text: 'test', requestId: 'grok-test' });
    await until(() => state.read(a).approval);
    assert.equal(state.read(a).turns[0].text, 'testing');
    await b.interrupt(rec);
    await until(() => state.read(a).status === 'interrupted');
  } finally {
    state.close();
  }
});

test('ACP controls follow provider updates and image uploads stay inside MEK', async (t) => {
  const { state, b, dir, service } = setup(t);
  const a = await b.create({ agentId: 'demo', cwd: dir });
  await until(() => state.read(a).usage);
  assert.equal(state.read(a).commands[0].name, 'compact');
  assert.equal(state.read(a).usage.used, 50);
  const set = (configId, value) => service.configure({ ...a, configId, value });
  await set('mode', 'plan');
  await set('fast', true);
  assert.equal(state.read(a).controls.at(-1).current, true);
  await assert.rejects(set('mode', 'yolo'));
  await assert.rejects(set('fast', 'true'));
  await set('model', 'b');
  assert.equal(state.read(a).model, 'b');
  await assert.rejects(set('effort', 'high'));
  const upload = join(dir, 'uploads');
  mkdirSync(upload);
  const image = join(upload, '1-00000000-0000-0000-0000-000000000000-a.png');
  writeFileSync(image, Buffer.from('89504e470d0a1a0a', 'hex'));
  const send = (path) => b.send({ ...a, requestId: 'i', text: '', images: [path] });
  symlinkSync(image, image + '-link');
  await assert.rejects(send(image + '-link'));
  await assert.rejects(send(join(dir, 'agents.sqlite')));
  const receipt = await send(image);
  await until(() => state.read(a).approval);
  await assert.rejects(set('mode', 'default'));
  const turn = state.read(a).turns[0];
  assert.equal(turn.plan[0].text, 'Check image');
  assert.equal(turn.tools.length, 1);
  assert.equal(turn.tools[0].output, 'OK');
  assert.deepEqual(turn.images, [image]);
  await b.interrupt(receipt);
});
test('follow-ups run only after success, can be withdrawn, and stay paused on interrupt', async (t) => {
  const { state, b, dir, service } = setup(t);
  const a = await b.create({ agentId: 'demo', cwd: dir });
  const start = await b.send({ ...a, requestId: 'start', text: 'first' });
  await until(() => state.read(a).approval);
  for (const id of ['second', 'second', 'third', 'fourth']) service.enqueue({ ...start, requestId: id, text: id });
  state.update({ ...a, action: 'dequeue', value: 'third' });
  assert.equal(state.read(a).queueCount, 2);
  state.update({ ...a, action: 'decide', key: state.read(a).approval.key, value: 'ok' });
  await until(() => state.read(a).approval && state.read(a).turnId !== start.turnId);
  assert.equal(state.read(a).turns[0].prompt, 'second');
  await b.interrupt({ ...a, turnId: state.read(a).turnId });
  await until(() => !state.read(a).running);
  assert.equal(state.read(a).queue[0].text, 'fourth');
  assert.equal(state.read(a).turns.length, 2);
  await service.resumeQueue({ ...a, requestId: 'fourth' });
  assert.equal(state.read(a).queueCount, 0);
});
