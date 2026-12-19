import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createOperationService } from '../host/operation-service.js';
import { EventHub } from '../host/events.js';
import { createHandlers } from '../host/handlers.js';
import { apply } from '../host/index.js';
import { StateStore } from '../host/state.js';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mek-codex-bridge-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hub = new EventHub();
  const calls = [];
  const approvals = { snapshot: () => [] };
  const runtime = {
    owns: new Map(),
    isOwned(id) { return this.owns.has(id); },
    async request(method, args) {
      calls.push({ method, args });
      if (method === 'thread/read' || method === 'thread/resume') return { thread: { id: args.threadId, name: 'Existing project' } };
      if (method === 'turn/start') return { turn: { id: 'thread-turn-1' } };
      if (method === 'thread/turns/list') return { data: [
        { id: 'other-turn', status: 'completed', items: [] },
        { id: 'thread-turn-1', status: 'completed', items: [{ type: 'agentMessage', text: 'Tests passed' }, { type: 'commandExecution', command: 'internal' }] },
      ] };
      return {};
    },
  };
  const sync = { read: async () => ({ observation: { state: 'unknown' }, turns: [] }) };
  const threadFeed = { recover: () => ({}) };
  function open() {
    const store = new StateStore(dir);
    const handlers = createHandlers(runtime, hub, store, approvals, dir);
    return { service: createOperationService({ runtime, store, hub, approvals, sync, operations: handlers.operations, handlers, threadFeed }), handlers };
  }
  return { ...open(), open, calls, hub, runtime, sync, approvals, threadFeed };
}

const target = { threadId: 'existing-thread' };
const send = { ...target, requestId: 'same-request', text: 'Verify the change' };

test('the host service resumes the original thread, steers and reads the exact turn across a reload', async t => {
  const f = setup(t);
  const accepted = await f.service.send(send);
  assert.equal(accepted.turnId, 'thread-turn-1');
  assert.deepEqual(await f.open().service.send(send), accepted);
  assert.equal(f.calls.filter(call => call.method === 'turn/start').length, 1);
  assert.equal(f.calls.find(call => call.method === 'thread/resume').args.threadId, target.threadId);
  assert.equal(f.calls.find(call => call.method === 'turn/start').args.threadId, target.threadId);
  await assert.rejects(f.service.send({ ...send, text: 'Different command' }), { code: 'request-conflict' });
  f.hub.push('turn/started', { threadId: target.threadId, turn: { id: accepted.turnId } });
  f.approvals.snapshot = () => [{ threadId: target.threadId, turnId: accepted.turnId }];
  assert.equal((await f.service.status(target)).state, 'waiting-approval');
  await f.service.steer({ ...target, turnId: accepted.turnId, text: 'Only run the tests' });
  assert.equal(f.calls.at(-1).args.expectedTurnId, accepted.turnId);
  await f.service.interrupt({ ...target, turnId: accepted.turnId });
  assert.equal(f.calls.at(-1).args.turnId, accepted.turnId);
  assert.equal((await f.service.readTurn({ ...target, turnId: accepted.turnId })).text, 'Tests passed');
  f.hub.push('turn/started', { threadId: target.threadId, turn: { id: 'other-turn' } });
  await assert.rejects(f.service.interrupt({ ...target, turnId: accepted.turnId }), { code: 'stale-turn' });
});

test('an external writer leaves the thread read-only and an ambiguous send is never replayed', async t => {
  const f = setup(t);
  f.sync.read = async () => ({ observation: { state: 'running' } });
  await assert.rejects(f.service.send(send), { code: 'active-writer' });
  assert.ok(!f.calls.some(call => call.method === 'thread/resume'));
  f.sync.read = async () => ({ observation: { state: 'idle' } });
  const upstream = f.runtime.request.bind(f.runtime);
  let release;
  const started = new Promise(resolve => { release = resolve; });
  let fail;
  let sends = 0;
  f.runtime.request = (method, args) => {
    if (method !== 'turn/start') return upstream(method, args);
    sends++;
    return new Promise((_resolve, reject) => { fail = reject; release(); });
  };
  const sending = f.service.send(send);
  await started;
  await assert.rejects(f.handlers.send({ threadId: target.threadId, text: 'Web message' }), { code: 'send-in-progress' });
  fail(new Error('transport closed'));
  const result = await sending;
  assert.equal(result.status, 'unknown');
  assert.deepEqual(await f.open().service.send(send), result);
  assert.equal(sends, 1);
});

test('reads an external writer’s latest exact turn before its progress is saved to history', async t => {
  const f = setup(t);
  f.threadFeed.recover = () => ({ snapshot: { observation: { source: 'shared', state: 'running' }, turnIds: ['external-turn'],
    'turn:external-turn': { id: 'external-turn', status: 'inProgress', itemsView: 'full', items: [
      { type: 'agentMessage', text: 'Second phase verified' }, { type: 'commandExecution', command: 'internal' },
    ] },
  } });
  assert.deepEqual(await f.service.readTurn({ ...target, turnId: 'external-turn' }), {
    ...target, turnId: 'external-turn', status: 'inProgress', text: 'Second phase verified', truncated: false,
  });
  assert.equal(f.calls.length, 0);
  assert.equal((await f.service.readTurn({ ...target, turnId: 'thread-turn-1' })).text, 'Tests passed');
  assert.equal(f.calls.at(-1).method, 'thread/turns/list');
});

test('the Cordis service is available without a Bot plugin and distinct from browser RPC', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mek-codex-bridge-route-'));
  const routes = new Map();
  let stop, service, agents;
  apply({ connection: { fetch: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } } },
    effect(fn) { stop = fn(); },
    provide(name, value) { if (name === 'mekAgentBridge') { agents = value; return; } assert.equal(name, 'mekCodexBridge'); service = value; },
  }, { stateDir: dir, codexBin: '/nonexistent/mek-test' });
  t.after(async () => { await stop(); rmSync(dir, { recursive: true, force: true }); });
  const fetch = routes.get('/api/dsh-mek-codex').fetch;
  const request = method => new Request('http://localhost/api/dsh-mek-codex', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', method: 'dsh-mek-codex', rpcId: 'fixture', payload: { method, payload: target } }),
  });
  assert.equal(service.version, 1);
  assert.equal(agents.catalog()[0].id, 'codex');
  await assert.rejects(agents.send({ ...send, agentId: 'missing' }), { code: 'unknown-agent' });
  assert.equal(typeof service.send, 'function');
  assert.equal(typeof service.attach, 'function');
  assert.equal(typeof service.follow, 'function');
  assert.equal((await (await fetch(request('bot.send'))).json()).result.error.code, 'unknown-method');
});

test('resume retries only a missing VS Code profile, keeping the same thread and a read-only sandbox', async t => {
  const { runtime, handlers } = setup(t);
  const attempts = [];
  const missing = Object.assign(new Error('-32600: failed to load configuration: Could not load saved permission profile `vscode-workspace`: default_permissions requires a `[permissions]` table.'), { code: -32600 });
  runtime.request = async (method, args) => {
    assert.equal(method, 'thread/resume');
    attempts.push(args);
    if (attempts.length === 1) throw missing;
    return { thread: { id: args.threadId } };
  };
  await handlers.resume(target);
  assert.deepEqual(attempts, [target, { ...target, sandbox: 'read-only', approvalPolicy: 'on-request' }]);
  assert.equal(runtime.isOwned(target.threadId), true);
});

test('resume respects explicit sandbox, other profiles and active writers', async t => {
  const { runtime, handlers } = setup(t);
  let attempts = 0;
  for (const [args, message] of [
    [{ ...target, sandbox: 'read-only' }, 'Could not load saved permission profile `vscode-workspace`'],
    [target, 'Could not load saved permission profile `another`'],
    [target, 'active writer'],
  ]) {
    runtime.request = async () => { attempts++; throw Object.assign(new Error(message), { code: -32600 }); };
    await assert.rejects(handlers.resume(args));
  }
  assert.equal(attempts, 3);
  assert.equal(runtime.isOwned(target.threadId), false);
});
