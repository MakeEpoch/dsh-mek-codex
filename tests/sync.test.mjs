import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventHub } from '../host/events.js';
import { createThreadSync } from '../host/sync.js';
import { createThreadFeed } from '../host/thread-feed.js';
import { ReadOnlyObserver } from '../host/observer.js';
import { WebSocketServer } from 'ws';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

test('selected thread observers share one file watch and recover deltas by cursor', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mek-thread-feed-'));
  const file = join(dir, 'rollout');
  await writeFile(file, 'initial');
  let loads = 0, text = 'first';
  const hub = new EventHub();
  const feed = createThreadFeed(async () => {
    loads++;
    return { path: file, thread: { id: 'thread' }, page: { nextCursor: 'older' },
      turns: [{ id: 'turn', status: 'completed', items: [{ id: 'i', text }] }],
      observation: { source: 'history', checkedAt: Date.now(), verified: false, state: 'unknown' } };
  }, hub);
  t.after(async () => { feed.close(); await rm(dir, { recursive: true, force: true }); });
  const snapshots = [], updates = [];
  const watch = feed.follow('thread', {
    snapshot: (_event, value) => snapshots.push(value),
    patch: (_base, _event, value) => updates.push(value),
  });
  const another = feed.follow('thread', { snapshot() {}, patch() {} });
  const until = async condition => {
    for (let i = 0; i < 100 && !condition(); i++) await delay(15);
    assert.ok(condition());
  };
  await until(() => snapshots.length === 1);
  assert.equal(loads, 1);
  assert.equal(snapshots[0].nextCursor, 'older');
  text = 'changed from disk';
  await writeFile(file, text);
  await until(() => updates.length === 1);
  assert.equal(loads, 2);
  assert.equal(updates[0]['turn:turn'].items[0].text, text);
  assert.equal(updates[0].thread, undefined);
  assert.deepEqual(feed.recover({ threadId: 'thread', streamId: snapshots[0].streamId, since: 1 }), { patches: updates });
  assert.deepEqual(feed.recover({ threadId: 'thread', streamId: snapshots[0].streamId, since: 2 }), { patches: [] });
  watch();
  assert.equal(hub.listeners.size, 1);
  another();
  assert.equal(hub.listeners.size, 0);
});

test('shared history keeps full replies and cursors when generated images exceed the snapshot budget', async t => {
  const result = 'A'.repeat(4 * 1024 * 1024);
  const image = { id: 'image', type: 'imageGeneration', status: 'completed', savedPath: '/generated/image.png', result };
  const reply = { id: 'reply', type: 'agentMessage', text: 'Progress after generating two images' };
  const attached = { id: 'user', type: 'userMessage', content: [{ type: 'image', url: 'data:image/png;base64,ABCD' }] };
  const turn = { id: 'large', status: 'completed', itemsView: 'full', items: [attached, image, { ...image, id: 'image-2' }, reply] };
  const older = { id: 'older', status: 'completed', itemsView: 'full', items: [{ ...reply, id: 'older-reply' }] };
  const queries = [];
  const runtime = { isOwned: () => false, async request(method, params) {
    if (method === 'thread/read') return { thread: { id: 't' } };
    assert.equal(method, 'thread/turns/list');
    queries.push(params.itemsView);
    return { data: params.itemsView === 'full' ? [turn, older] : [{ ...turn, itemsView: 'summary', items: [attached] }], nextCursor: 'older-page' };
  } };
  const hub = new EventHub();
  const feed = createThreadFeed(createThreadSync(runtime, hub).read, hub);
  t.after(() => feed.close());
  let timeout;
  const snapshot = await new Promise((resolve, reject) => {
    timeout = setTimeout(() => reject(new Error('Timed out waiting for the thread snapshot')), 3000);
    feed.follow('t', { snapshot: (_event, value) => resolve(value), emit: (_event, error) => reject(new Error(error.message)) });
  }).finally(() => clearTimeout(timeout));
  assert.deepEqual(queries, ['full']);
  assert.equal(snapshot.nextCursor, 'older-page');
  assert.deepEqual(snapshot.turnIds, ['large', 'older']);
  const { result: _result, ...metadata } = image;
  assert.deepEqual(snapshot['turn:large'].items, [attached, metadata, { ...metadata, id: 'image-2' }, reply]);
  assert.equal(snapshot['turn:large'].itemsView, 'full');
  assert.equal(turn.items[1].result, result);

  const itemEvent = hub.push('item/completed', { threadId: 't', item: image });
  const turnEvent = hub.push('turn/completed', { threadId: 't', turn });
  assert.deepEqual(itemEvent.params.item, metadata);
  assert.deepEqual(turnEvent.params.turn.items, snapshot['turn:large'].items);
});

test('cold history cannot turn an external active session into an interrupted verdict', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mek-sync-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'rollout'); await writeFile(file, 'one');
  let reads = 0;
  const runtime = { isOwned: () => false, request: async method => {
    if (method === 'thread/read') return { thread: { id: 't', path: file, status: { type: 'notLoaded' } } };
    reads++; return { data: [{ id: 'turn', status: 'interrupted', items: [{ id: 'i', type: 'agentMessage', text: `Update ${reads}` }] }] };
  } };
  const observer = { request: async () => ({ thread: { id: 't', status: { type: 'notLoaded' } } }) };
  const sync = createThreadSync(runtime, new EventHub(), observer);
  const first = await sync({ threadId: 't' });
  assert.equal(first.observation.verified, false); assert.equal(first.observation.state, 'unknown');
  assert.equal(first.turns[0].status, 'unknown'); assert.equal(first.turns[0].recordedStatus, 'interrupted');
  const unchanged = await sync({ threadId: 't', revision: first.revision });
  assert.equal(unchanged.unchanged, true); assert.equal(unchanged.turns, undefined); assert.equal(reads, 1);
  await writeFile(file, 'two updates');
  const changed = await sync({ threadId: 't', revision: first.revision });
  assert.equal(changed.unchanged, false); assert.equal(reads, 2);
  assert.equal(changed.turns[0].items[0].text, 'Update 2');
});

test('loaded shared instance supplies runtime truth and rechecks in-memory text before disk flush', async () => {
  let sharedReads = 0;
  const runtime = { isOwned: () => false, request: async method => { assert.equal(method, 'thread/read'); return { thread: { id: 't', status: { type: 'notLoaded' } } }; } };
  const methods = [];
  const observer = { request: async method => {
    methods.push(method);
    if (method === 'thread/read') return { thread: { id: 't', status: { type: sharedReads < 2 ? 'active' : 'idle', activeFlags: ['waitingOnApproval'] } } };
    return { data: [{ id: 'turn', status: sharedReads < 2 ? 'inProgress' : 'completed', items: [{ id: 'i', type: 'agentMessage', text: `Stream ${++sharedReads}` }] }] };
  } };
  const sync = createThreadSync(runtime, new EventHub(), observer);
  const first = await sync({ threadId: 't' });
  assert.equal(first.observation.source, 'shared'); assert.equal(first.observation.state, 'running');
  assert.equal(first.observation.verified, true); assert.equal(first.turns[0].status, 'inProgress');
  const second = await sync({ threadId: 't', revision: first.revision });
  assert.equal(second.unchanged, false); assert.equal(second.turns[0].items[0].text, 'Stream 2');
  const end = await sync({ threadId: 't' });
  assert.equal(end.observation.state, 'idle'); assert.equal(end.turns[0].status, 'completed');
  observer.request = async () => { throw new Error('connection lost'); };
  runtime.request = async method => method === 'thread/read' ? { thread: { id: 't', status: { type: 'notLoaded' } } } : { data: [{ id: 'turn', status: 'interrupted', items: [] }] };
  const lost = await sync({ threadId: 't' });
  assert.equal(lost.observation.verified, false); assert.equal(lost.observation.state, 'unknown'); assert.equal(lost.turns[0].status, 'unknown');
  assert.ok(methods.every(method => ['thread/read', 'thread/turns/list'].includes(method)));
});

test('owned thread uses its writer stream; overlapping snapshots share one request', async () => {
  const hub = new EventHub(); hub.push('turn/started', { threadId: 't', turn: { id: 'turn' } });
  let reads = 0;
  const runtime = { isOwned: () => true, request: async method => {
    reads++; if (method === 'thread/read') return { thread: { id: 't', status: { type: 'active' } } };
    return { data: [{ id: 'turn', status: 'inProgress', items: [] }] };
  } };
  const sync = createThreadSync(runtime, hub, { request: () => { throw new Error('must not observe an owned thread'); } });
  const results = await Promise.all([sync({ threadId: 't' }), sync({ threadId: 't' })]);
  assert.equal(reads, 2); assert.equal(results[0].observation.source, 'panel');
  assert.equal(results[1].observation.state, 'running');
});

test('observer Unix WebSocket connection is read-only, reconnects and never owns the daemon', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mek-observer-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'server.sock'); const server = createServer(); const wss = new WebSocketServer({ server }); const calls = [];
  await new Promise(resolve => server.listen(path, resolve));
  const observer = new ReadOnlyObserver({ observerSocket: path, observerTimeoutMs: 500 });
  t.after(async () => { observer.close(); for (const client of wss.clients) client.terminate(); await new Promise(resolve => wss.close(resolve)); await new Promise(resolve => server.close(resolve)); });
  wss.on('connection', socket => socket.on('message', bytes => {
    const request = JSON.parse(bytes); calls.push(request.method);
    if (request.id !== undefined) socket.send(JSON.stringify({ id: request.id, result: request.method === 'initialize' ? { userAgent: 'fixture' } : { thread: { id: 't', status: { type: 'active' } } } }));
  }));
  const value = await observer.request('thread/read', { threadId: 't' });
  assert.equal(value.thread.status.type, 'active');
  for (const method of ['thread/resume', 'turn/start', 'turn/interrupt', 'approval.decide']) await assert.rejects(observer.request(method, {}), /只允许读取/);
  assert.deepEqual(calls, ['initialize', 'initialized', 'thread/read']);
  for (const socket of wss.clients) socket.terminate();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal((await observer.request('thread/read', { threadId: 't' })).thread.id, 't');
  for (const socket of wss.clients) socket.send(JSON.stringify({ id: 99, method: 'item/commandExecution/requestApproval', params: { threadId: 't' } }));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(observer.peer.closed, true);
  assert.ok(calls.every(method => ['initialize', 'initialized', 'thread/read'].includes(method)));
});
