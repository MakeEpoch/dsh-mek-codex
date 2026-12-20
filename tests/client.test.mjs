import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
const initialDOM = new JSDOM('<html></html>');
globalThis.window = initialDOM.window; globalThis.document = initialDOM.window.document;
const { createRoot } = await import('react-dom/client');
initialDOM.window.close();
import { Panel } from '../client/panel.js';
import { Conversation } from '../client/conversation.js';
import { ApprovalCard } from '../client/components/approval.js';
import { useEvents } from '../client/hooks/use-events.js';
import { mergeLiveItems } from '../client/helpers.js';
import { TurnBlock, TurnList } from '../client/components/turns.js';
import { createListCache } from '../client/list-cache.js';
import { useSessionList } from '../client/hooks/use-session-list.js';
import { useConversationSync, mergeRecentTurns } from '../client/hooks/use-conversation-sync.js';
import { preferredAgent } from '../client/hooks/use-agents.js';
import { AgentSettings, preference } from '../client/agent-settings.js';
import { threadTopic } from '../shared/thread-events.js';

const h = React.createElement;
function dom(t) {
  const env = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  globalThis.window = env.window; globalThis.document = env.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.getElementById('root'));
  t.after(async () => { await act(async () => root.unmount()); env.window.close(); });
  return root;
}
const navigation = { projects: [{ id: 'project-a', nativeId: 'project-a', name: 'Example project', roots: ['/example/project'], pinned: true }], sections: [] };
const meta = { projectId: 'project-a', id: 't1', title: 'Example conversation', cwd: '/example/project', turnCount: 1 };
const turns = [{ id: 'turn-1', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: 'Example response' }, { id: 'tool', type: 'commandExecution', command: 'git status', aggregatedOutput: 'clean' }] }];
const client = {
  health: async () => ({ status: 'connected', detail: '已连接' }),
  models: async () => ({ data: [{ id: 'example', displayName: 'Example model', reasoningEfforts: ['low', 'high'] }] }),
  list: async () => ({ navigation, data: [{ ...meta, sourceKind: 'cli', updatedAt: 100 }] }),
  read: async () => meta,
  turns: async () => ({ turns }),
  events: (_payload, signal) => new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(Object.assign(new Error('abort'), { name: 'AbortError' })), { once: true }); }),
};
const click = async text => {
  const button = [...document.querySelectorAll('button')].find(el => el.textContent === text || el.getAttribute('aria-label') === text);
  assert.ok(button, `Missing button: ${text}`);
  await act(async () => button.click());
};
test('the panel receives live events and health over SSE without starting long polling', async t => {
  const root = dom(t);
  let publish, signal, polls = 0;
  const api = {
    ...client, health: () => new Promise(() => {}),
    events: (...args) => { polls++; return client.events(...args); },
    eventsStream: (cursor, onBatch, abortSignal) => {
      assert.equal(cursor.since, 0);
      publish = onBatch; signal = abortSignal;
      return new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    },
  };
  await act(async () => root.render(h(Panel, { client: api })));
  await act(async () => publish({ lastSeq: 1, health: { status: 'connected' }, presence: {}, fullPresence: true }));
  assert.ok(document.querySelector('.cp-thread-title'));
  await act(async () => publish({ lastSeq: 2, events: [{ seq: 2, method: 'turn/started', params: { threadId: 't1', turn: { id: 'live' } } }], presence: { t1: { owned: true, running: true } } }));
  assert.ok(document.querySelector('.cp-thread [aria-label="运行中"]'));
  assert.equal(polls, 0);
  await act(async () => root.render(null));
  assert.equal(signal.aborted, true);
});

test('an unavailable SSE route falls back to the existing long poll', async t => {
  const root = dom(t);
  let polls = 0;
  const api = {
    ...client,
    eventsStream: async () => { throw Object.assign(new Error('HTTP 404'), { code: 'no-event-stream' }); },
    events: (...args) => { polls++; return client.events(...args); },
  };
  await act(async () => root.render(h(Panel, { client: api })));
  assert.equal(polls, 1);
});

test('shared Codex events keep private SSE and periodic RPC idle through reconnect', async t => {
  const root = dom(t);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  let publish, detached = false, healthReads = 0, privateStreams = 0;
  const reads = [];
  const api = {
    ...client,
    health: async () => { healthReads++; return { status: 'connected' }; },
    eventsStream: async () => { privateStreams++; },
    events: async payload => {
      reads.push(payload);
      return { lastSeq: reads.length === 1 ? 1 : 3, streamId: 'fixture', health: { status: 'connected' } };
    },
  };
  const sharedEvents = { subscribe(topic, listener) {
    assert.equal(topic, 'codex.events');
    publish = listener;
    return () => { detached = true; };
  } };
  await act(async () => root.render(h(Panel, { client: api, sharedEvents })));
  assert.equal(reads.length, 0);
  await act(async () => publish('ready', {}));
  assert.ok(document.querySelector('.cp-thread-title'));
  await act(async () => publish('batch', { streamId: 'fixture', lastSeq: 2, presence: { t1: { owned: true, running: true } } }));
  assert.ok(document.querySelector('.cp-thread [aria-label="运行中"]'));
  await act(async () => publish('lost', {}));
  assert.equal(reads.length, 1);
  await act(async () => publish('ready', {}));
  assert.deepEqual(reads, [{ since: 0, timeoutMs: 0 }, { since: 2, streamId: 'fixture', timeoutMs: 0 }]);
  assert.equal(healthReads, 0);
  assert.equal(privateStreams, 0);
  await act(async () => root.render(null));
  assert.equal(detached, true);
});

test('local activity marks and sorts unopened chats from the shared event stream', async t => {
  const root = dom(t);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  let publish, lists = 0;
  const api = {
    ...client,
    list: async () => {
      lists++;
      return { navigation, data: [
        { ...meta, title: 'Quiet chat', updatedAt: 100 },
        { ...meta, id: 't2', title: 'Running elsewhere', updatedAt: 20 },
      ] };
    },
    events: async () => ({ lastSeq: 1, streamId: 'fixture', health: { status: 'connected' }, localActivity: {} }),
  };
  const sharedEvents = { subscribe(_topic, listener) { publish = listener; return () => {}; } };
  const first = () => document.querySelector('.cp-thread');
  await act(async () => root.render(h(Panel, { client: api, sharedEvents })));
  await act(async () => publish('ready', {}));
  assert.equal(first().textContent, 'Quiet chat');
  await act(async () => publish('batch', { streamId: 'fixture', lastSeq: 2, localActivity: { t2: 50 } }));
  assert.equal(first().textContent, 'Running elsewhere');
  assert.ok(first().querySelector('[aria-label="运行中"]'));
  assert.equal(lists, 1);
  await act(async () => publish('batch', { streamId: 'fixture', lastSeq: 3, localActivity: {} }));
  assert.equal(first().textContent, 'Quiet chat');
  assert.equal(document.querySelector('.cp-thread [aria-label="运行中"]'), null);
  assert.equal(lists, 2);
});

test('a folded project shows active work, then a completed chat stays unread until viewed', async t => {
  const root = dom(t);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  let publish, readState = { firstUnread: null, revision: 'initial' };
  const marks = [];
  const api = {
    ...client,
    list: async () => ({ navigation, data: [{ ...meta, readState }] }),
    read: async () => ({ ...meta, readState }),
    events: async () => ({ lastSeq: 1, streamId: 'fixture', health: { status: 'connected' } }),
    markRead: async params => {
      marks.push(params);
      readState = { firstUnread: null, revision: 'seen' };
      return { readState };
    },
  };
  const sharedEvents = { subscribe(_topic, listener) { publish = listener; return () => {}; } };
  const batch = (lastSeq, payload) => publish('batch', { streamId: 'fixture', lastSeq, ...payload });
  await act(async () => root.render(h(Panel, { client: api, sharedEvents })));
  await act(async () => publish('ready', {}));
  await click('Example project');
  assert.equal(document.querySelector('.cp-thread'), null);
  await act(async () => batch(2, { presence: { t1: { owned: true, running: true } } }));
  assert.ok(document.querySelector('.cp-group[aria-expanded="false"] .cp-spinner'));
  await click('Example project');
  assert.ok(document.querySelector('.cp-group[aria-expanded="true"] .cp-spinner'));
  assert.ok(document.querySelector('.cp-thread .cp-spinner'));
  await click('Example project');
  assert.ok(document.querySelector('.cp-group[aria-expanded="false"] .cp-spinner'));
  readState = { firstUnread: { type: 'turn', turnId: 'turn-1' }, revision: 'complete' };
  await act(async () => batch(3, {
    presence: { t1: { owned: true, running: false } },
    events: [{ seq: 3, method: 'thread/readState/changed', at: Date.now(), params: { threadId: 't1', readState } }],
  }));
  assert.equal(document.querySelector('.cp-group .cp-spinner'), null);
  assert.ok(document.querySelector('.cp-group[aria-expanded="false"] .cp-unread-dot'));
  await click('Example project');
  assert.equal(document.querySelector('.cp-group[aria-expanded="true"] .cp-unread-dot'), null);
  assert.ok(document.querySelector('.cp-thread .cp-unread-dot'));
  assert.deepEqual(marks, []);
  await click('Example conversation');
  assert.match(document.body.textContent, /Example response/);
  assert.deepEqual(marks, [{ threadId: 't1', expectedRevision: 'complete' }]);
  assert.equal(document.querySelector('.cp-thread .cp-unread-dot'), null);
  await click('Example project');
  assert.equal(document.querySelector('.cp-group[aria-expanded="false"] .cp-unread-dot'), null);
});

test('opening a completed unread reply clears its badge even when later history is unverified', async t => {
  const root = dom(t);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  const subscribers = new Map(), marks = [];
  const readState = { firstUnread: { type: 'turn', turnId: 'turn-1' }, revision: 'unread' };
  const api = {
    ...client,
    list: async () => ({ navigation, data: [{ ...meta, readState }] }),
    events: async () => ({ lastSeq: 1, streamId: 'panel', health: { status: 'connected' } }),
    markRead: async params => {
      marks.push(params);
      return { readState: { firstUnread: null, revision: 'read' } };
    },
  };
  const sharedEvents = { topicFamilies: true, subscribe(topic, listener) {
    subscribers.set(topic, listener);
    return () => subscribers.delete(topic);
  } };
  await act(async () => root.render(h(Panel, { client: api, sharedEvents })));
  await act(async () => subscribers.get('codex.events')('ready', {}));
  assert.ok(document.querySelector('.cp-thread .cp-unread-dot'));
  await click('Example conversation');
  const receive = subscribers.get(threadTopic('t1'));
  const reply = { ...turns[0], itemsView: 'full' };
  const later = { id: 'later', status: 'unknown', itemsView: 'full', items: reply.items };
  const snapshot = {
    streamId: 'thread', thread: { ...meta, readState }, nextCursor: null,
    observation: { source: 'history', verified: false, state: 'unknown' },
    turnIds: [later.id, reply.id], 'turn:turn-1': reply,
  };
  await act(async () => receive('thread', { ...snapshot, seq: 1, 'turn:later': { ...later, recordedStatus: 'inProgress' } }));
  assert.deepEqual(marks, []);
  await act(async () => receive('thread-update', { streamId: 'thread', seq: 2, 'turn:later': { ...later, recordedStatus: 'interrupted' } }));
  assert.deepEqual(marks, [{ threadId: 't1', expectedRevision: 'unread' }]);
  assert.equal(document.querySelector('.cp-thread .cp-unread-dot'), null);
});

test('shared readonly preview starts from SSE, marks the list and only requests a cursor gap', async t => {
  const root = dom(t);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  const subscribers = new Map(), calls = [];
  const api = {
    ...client,
    events: async () => ({ lastSeq: 0, streamId: 'panel', health: { status: 'connected' } }),
    read: async () => { calls.push('read'); return meta; },
    turns: async () => { calls.push('turns'); return { turns }; },
    sync: async () => { calls.push('sync'); return {}; },
    catchupThread: async cursor => {
      calls.push(cursor);
      return { patches: [{ seq: 2, streamId: 'thread', observation: { verified: true, state: 'idle' } }] };
    },
  };
  const sharedEvents = { topicFamilies: true, subscribe(topic, listener) {
    subscribers.set(topic, listener);
    return () => subscribers.delete(topic);
  } };
  await act(async () => root.render(h(Panel, { client: api, sharedEvents })));
  await act(async () => subscribers.get('codex.events')('ready', {}));
  await act(async () => document.querySelector('.cp-thread').click());
  const update = subscribers.get(threadTopic('t1'));
  assert.equal(typeof update, 'function');
  assert.deepEqual(calls, []);
  await act(async () => update('thread', { streamId: 'thread', seq: 1, thread: meta,
    observation: { verified: true, state: 'running' }, turnIds: ['turn-1'], 'turn:turn-1': turns[0] }));
  assert.match(document.body.textContent, /Example response/);
  assert.ok(document.querySelector('.cp-thread [aria-label="运行中"]'));
  await act(async () => update('lost', {}));
  assert.equal(document.querySelector('.cp-thread [aria-label="运行中"]'), null);
  await act(async () => update('thread', { streamId: 'thread', seq: 1, thread: meta,
    observation: { verified: true, state: 'running' }, turnIds: ['turn-1'], 'turn:turn-1': turns[0] }));
  assert.deepEqual(calls, []);
  await act(async () => update('thread-update', { streamId: 'thread', seq: 3, thread: { ...meta, title: 'Updated' } }));
  assert.deepEqual(calls, [{ threadId: 't1', streamId: 'thread', since: 1 }]);
  assert.equal(document.querySelector('.cp-thread [aria-label="运行中"]'), null);
  assert.match(document.body.textContent, /Updated/);
});
test('panel renders lists and read-only preview without a composer', async t => {
  const root = dom(t);
  await act(async () => root.render(h(Panel, { client })));
  assert.ok(document.querySelector('.cp-thread-title'));
  await act(async () => document.querySelector('.cp-thread').click());
  assert.match(document.body.textContent, /Example response/);
  assert.match(document.body.textContent, /git status/);
  assert.equal(document.querySelector('textarea'), null);
  assert.match(document.body.textContent, /继续此聊天/);
});

test('cached list renders before health and fresh data replaces it without hiding the list', async t => {
  const root = dom(t); let healthReady, listReady, requests = 0;
  createListCache(window).write([{ ...meta, title: 'Cached title', presence: { owned: true, running: true } }], navigation);
  const api = { ...client, health: () => new Promise(resolve => { healthReady = resolve; }), list: () => { requests++; return new Promise(resolve => { listReady = resolve; }); } };
  await act(async () => root.render(h(Panel, { client: api })));
  assert.equal(requests, 0);
  assert.equal(document.querySelector('.cp-thread-title').textContent, 'Cached title');
  assert.equal(document.querySelector('.cp-thread [aria-label="运行中"]'), null);
  assert.match(document.querySelector('.cp-sidebar-footer .cp-list-status').textContent, /已显示上次列表/);
  await act(async () => healthReady({ status: 'connected' }));
  assert.equal(requests, 1);
  const originalList = document.querySelector('.cp-list-scroll');
  await act(async () => document.querySelector('.cp-thread').click());
  assert.equal(document.querySelector('textarea'), null);
  await act(async () => listReady({ navigation, data: [{ ...meta, title: 'Updated title' }] }));
  assert.equal(document.querySelector('.cp-list-scroll'), originalList);
  assert.equal(document.querySelector('.cp-thread-title').textContent, 'Updated title');
  assert.ok(document.querySelector('.cp-thread.selected'));
  assert.equal(document.querySelector('.cp-list-status'), null);
  assert.equal(createListCache(window).read().items[0].title, 'Updated title');
  assert.equal(document.querySelector('[aria-label="收起聊天列表"]'), null);
  assert.equal(document.querySelectorAll('.cp-chat-header > svg').length, 0);
  assert.ok(document.querySelector('[aria-label="切换聊天列表"]'));
});

test('refreshing an open list preserves its scroll region and loaded pages until fresh rows are ready', async t => {
  const root = dom(t);
  const pending = [];
  const api = { ...client, list: params => new Promise(resolve => pending.push({ params, resolve })) };
  const page = (start, prefix) => Array.from({ length: 20 }, (_, offset) => {
    const index = start + offset;
    return { id: `chat-${index}`, title: `${prefix} ${index}`, updatedAt: 1000 - index, cwd: meta.cwd };
  });
  await act(async () => root.render(h(Panel, { client: api })));
  await act(async () => pending[0].resolve({ data: page(0, 'Old'), nextCursor: 'old-page-2' }));
  await click('加载更多历史聊天');
  assert.equal(pending[1].params.cursor, 'old-page-2');
  await act(async () => pending[1].resolve({ data: page(20, 'Old'), nextCursor: 'old-page-3' }));
  const list = document.querySelector('.cp-list-scroll');
  const loadMore = document.querySelector('.cp-load-more');
  const height = list.firstChild.style.height;
  list.scrollTop = 330;
  await click('刷新');
  assert.equal(pending[2].params.cursor, undefined);
  assert.equal(document.querySelector('.cp-list-status'), null);
  assert.equal(document.querySelector('.cp-load-more'), loadMore);
  assert.equal(loadMore.disabled, true);
  assert.equal(list.firstChild.style.height, height);

  await act(async () => pending[2].resolve({ data: page(0, 'Fresh'), nextCursor: 'fresh-page-2' }));
  assert.equal(pending[3].params.cursor, 'fresh-page-2');
  assert.equal(list.firstChild.style.height, height);
  assert.match(list.textContent, /Old 0/);

  await act(async () => pending[3].resolve({ data: page(20, 'Fresh'), nextCursor: 'fresh-page-3' }));
  assert.equal(document.querySelector('.cp-list-scroll'), list);
  assert.equal(list.scrollTop, 330);
  assert.equal(list.firstChild.style.height, height);
  assert.match(list.textContent, /Fresh 0/);
  assert.equal(loadMore.disabled, false);
});

test('Bot creation refreshes an open project after an in-flight list request', async t => {
  const root = dom(t);
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
  const pending = [];
  let publish;
  const api = {
    ...client,
    events: async () => ({ streamId: 'fixture', lastSeq: 0, health: { status: 'connected' } }),
    list: (params, signal) => new Promise(resolve => pending.push({ params, signal, resolve })),
  };
  const sharedEvents = { subscribe(_topic, listener) { publish = listener; return () => {}; } };
  const botChat = { ...meta, id: 'bot-chat', title: 'New Bot chat', updatedAt: 5 };
  const olderChat = { ...meta, id: 'old-chat', projectId: null, title: 'Older chat' };
  const batch = (lastSeq, id) => publish('batch', { streamId: 'fixture', lastSeq,
    events: [{ seq: lastSeq, method: 'thread/created', at: Date.now(), params: { threadId: id } }] });

  await act(async () => root.render(h(Panel, { client: api, sharedEvents })));
  await act(async () => publish('ready', {}));
  assert.equal(pending.length, 1);
  await act(async () => { batch(1, botChat.id); batch(2, 'another-chat'); });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].signal.aborted, false);
  await act(async () => pending[0].resolve({ navigation, data: [meta], nextCursor: 'stale-cursor' }));
  assert.equal(pending.length, 2);
  assert.equal(pending[1].params.cursor, undefined);
  await act(async () => pending[1].resolve({ navigation, data: [botChat, meta], nextCursor: 'page-two' }));
  assert.deepEqual([...document.querySelectorAll('.cp-thread-title')].map(row => row.textContent), [botChat.title, meta.title]);
  assert.match(document.querySelector('.cp-group').textContent, /Example project/);

  assert.equal(pending.length, 3);
  assert.equal(pending[2].params.cursor, 'page-two');
  await act(async () => pending[2].resolve({ data: [olderChat] }));
  await click('刷新');
  assert.equal(pending[3].params.cursor, undefined);
  await act(async () => pending[3].resolve({ navigation, data: [botChat, meta], nextCursor: 'fresh-page-two' }));
  assert.equal(pending[4].params.cursor, 'fresh-page-two');
  await act(async () => pending[4].resolve({ data: [olderChat] }));
  assert.deepEqual(createListCache(window).read().items.map(item => [item.id, item.projectId]),
    [[botChat.id, meta.projectId], [meta.id, meta.projectId]]);
  assert.deepEqual([...document.querySelectorAll('.cp-thread-title')].map(row => row.textContent),
    [botChat.title, meta.title, olderChat.title]);
  assert.equal(pending.length, 5);
});

test('background refresh failure retains cached rows and retry reconciles removals', async t => {
  const root = dom(t); let calls = 0;
  createListCache(window).write([{ ...meta, title: 'Retained cached chat' }], navigation);
  const api = { ...client, list: async () => { if (++calls === 1) throw new Error('network failed'); return { navigation, data: [] }; } };
  await act(async () => root.render(h(Panel, { client: api })));
  const list = document.querySelector('.cp-list-scroll');
  assert.equal(document.querySelector('.cp-thread-title').textContent, 'Retained cached chat');
  assert.match(document.querySelector('.cp-sidebar-footer .cp-list-status').textContent, /更新失败/);
  await click('重试');
  assert.equal(calls, 2);
  assert.equal(document.querySelector('.cp-list-scroll'), list);
  assert.equal(document.querySelector('.cp-thread-title'), null);
  assert.deepEqual(createListCache(window).read().items, []);
});

test('list requests deduplicate pagination and discard outdated filters and responses after unmount', async t => {
  const root = dom(t); let state, setFilter, setConnected, pending = [];
  const api = { list: (params, signal) => new Promise(resolve => pending.push({ params, signal, resolve })) };
  function Harness() {
    const [query, changeQuery] = React.useState('');
    const [connected, changeConnected] = React.useState(true);
    const [, setPresence] = React.useState({});
    setFilter = changeQuery; setConnected = changeConnected;
    state = useSessionList({ client: api, connected, query, cwd: '', archived: false, setPresence });
    return null;
  }
  await act(async () => root.render(h(Harness)));
  await act(async () => { void state.refreshList(); void state.refreshList(); });
  assert.equal(pending.length, 1);
  await act(async () => pending[0].resolve({ data: [{ ...meta, title: 'First' }], navigation, nextCursor: 'page-2' }));
  await act(async () => { void state.loadMore(); void state.loadMore(); });
  assert.equal(pending.length, 2);
  assert.equal(pending[1].params.cursor, 'page-2');
  await act(async () => setFilter('different'));
  assert.equal(pending[1].signal.aborted, true);
  assert.equal(state.items.length, 0);
  assert.equal(pending.length, 3);
  await act(async () => pending[2].resolve({ data: [{ ...meta, title: 'Filtered' }] }));
  await act(async () => pending[1].resolve({ data: [{ id: 'late', title: 'Outdated' }] }));
  assert.equal(state.items[0].title, 'Filtered');
  assert.equal(createListCache(window).read().items[0].title, 'First');
  await act(async () => setConnected(false));
  assert.equal(state.items[0].title, 'Filtered');
  await act(async () => setConnected(true));
  assert.equal(pending.length, 4);
  await act(async () => root.render(null));
  assert.equal(pending[3].signal.aborted, true);
  await act(async () => pending[3].resolve({ data: [{ id: 'late', title: 'After unmount' }] }));
  assert.equal(createListCache(window).read().items[0].title, 'First');
});

test('successful mutation refresh supersedes a list requested before the mutation', async t => {
  const root = dom(t); let state; const requests = [];
  const api = { list: (params, signal) => new Promise(resolve => requests.push({ params, signal, resolve })) };
  function Harness() {
    const [, setPresence] = React.useState({});
    state = useSessionList({ client: api, connected: true, query: '', cwd: '', archived: false, setPresence });
    return null;
  }
  await act(async () => root.render(h(Harness)));
  await act(async () => { void state.refreshList({ force: true }); });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].signal.aborted, true);
  await act(async () => requests[1].resolve({ data: [{ ...meta, title: 'Renamed' }], navigation }));
  await act(async () => requests[0].resolve({ data: [{ ...meta, title: 'Before rename' }], navigation }));
  assert.equal(state.items[0].title, 'Renamed');
  assert.equal(createListCache(window).read().items[0].title, 'Renamed');
});

test('background refresh waits for pagination and includes the page that just loaded', async t => {
  const root = dom(t); let state; const requests = [];
  const api = { list: (params, signal) => new Promise(resolve => requests.push({ params, signal, resolve })) };
  function Harness() {
    const [, setPresence] = React.useState({});
    state = useSessionList({ client: api, connected: true, query: '', cwd: '', archived: false, setPresence });
    return null;
  }
  const row = (id, title) => ({ ...meta, id, title });
  await act(async () => root.render(h(Harness)));
  await act(async () => requests[0].resolve({ data: [row('first', 'First')], navigation, nextCursor: 'page-2' }));
  await act(async () => { void state.loadMore(); });
  await act(async () => {
    const refresh = state.refreshList();
    assert.equal(state.refreshList(), refresh);
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].signal.aborted, false);
  await act(async () => requests[1].resolve({ data: [row('second', 'Second')], nextCursor: 'page-3' }));
  assert.deepEqual(state.items.map(item => item.title), ['First', 'Second']);
  assert.equal(requests[2].params.cursor, undefined);
  await act(async () => requests[2].resolve({ data: [row('first', 'Updated first')], navigation, nextCursor: 'fresh-page-2' }));
  assert.equal(requests[3].params.cursor, 'fresh-page-2');
  await act(async () => requests[3].resolve({ data: [row('second', 'Updated second')], nextCursor: 'fresh-page-3' }));
  assert.deepEqual(state.items.map(item => item.title), ['Updated first', 'Updated second']);
  assert.equal(state.cursor, 'fresh-page-3');
  assert.equal(requests.length, 4);
});

test('owned conversation renders settings, approvals and restores text and image drafts', async t => {
  const root = dom(t);
  let decide;
  await act(async () => root.render(h(Conversation, {
    client, threadId: 't1', connected: true, runtime: { presence: { owned: true, resumeSafe: false }, unsafe: { message: 'unknown' }, pendingDraft: { text: 'retained draft', images: ['/example/image.png'] } },
    approvals: [{ requestId: 'a', method: 'item/commandExecution/requestApproval', available: ['decline', 'cancel'] }], models: [{ id: 'example', displayName: 'Example model', reasoningEfforts: ['low', 'high'] }], notices: [], onDecide: (...args) => { decide = args; },
  })));
  await click('恢复草稿');
  assert.equal(document.querySelector('textarea').value, 'retained draft');
  assert.match(document.body.textContent, /image.png/);
  await click('拒绝');
  assert.deepEqual(decide, ['a', 'decline']);
  await click('模型设置');
  assert.match(document.body.textContent, /推理档/);
});

test('draft and sent thumbnails open an image dialog and preserve draft removal', async t => {
  const root = dom(t);
  const path = '/example/image.png';
  const requests = [];
  const api = {
    ...client,
    fileUrl: params => `/api/file?${new URLSearchParams(params)}`,
    filePreview: async params => { requests.push(params); },
    turns: async () => ({ turns: [{ ...turns[0], items: [{ id: 'u', type: 'userMessage', content: [{ type: 'localImage', path }] }] }] }),
  };
  await act(async () => root.render(h(Conversation, {
    client: api, threadId: 't1', connected: true, runtime: { presence: { owned: true } },
    draftSnapshot: { attachments: [{ path, name: 'image.png' }] },
  })));
  assert.equal(document.querySelectorAll('img[alt="image.png"]').length, 2);
  const draftImage = document.querySelector('.cp-draft-attachments .cp-image-thumb');
  await act(async () => draftImage.click());
  assert.ok(document.querySelector('.cp-image-dialog img'));
  await click('关闭');
  assert.equal(document.activeElement, draftImage);
  await click('移除 image.png');
  assert.equal(document.querySelectorAll('img[alt="image.png"]').length, 1);
  await click('预览 image.png');
  const dialog = document.querySelector('.cp-image-dialog[role="dialog"]');
  assert.ok(dialog?.querySelector('img[alt="image.png"]'));
  assert.equal(new URL(dialog.querySelector('img').src).searchParams.get('href'), path);
  assert.equal(new URL(dialog.querySelector('a[download]').href).searchParams.get('download'), '1');
  assert.deepEqual(requests, []);
  assert.equal(document.querySelector('.cp-file-preview'), null);
  await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(document.querySelector('.cp-image-dialog'), null);
  assert.equal(document.activeElement, document.querySelector('.cp-image-thumb'));
});

test('external preview updates while running without exposing composer or a takeover action', async t => {
  const root = dom(t); let revision = 0;
  const api = { ...client,
    turns: async () => ({ turns: [{ id: 'current', status: 'interrupted', items: [{ id: 'reply', type: 'agentMessage', text: 'Old snapshot' }] }] }),
    sync: async () => ({ revision: String(++revision), thread: { id: 't1', title: 'External task' }, observation: { source: 'shared', verified: true, state: 'running', activeFlags: ['waitingOnApproval'] }, turns: [{ id: 'current', status: 'inProgress', items: [{ id: 'reply', type: 'agentMessage', text: 'Live external update' }] }] }),
  };
  await act(async () => root.render(h(Conversation, { client: api, threadId: 't1', connected: true })));
  assert.match(document.body.textContent, /Live external update/);
  assert.match(document.body.textContent, /正在其他客户端运行/);
  assert.match(document.body.textContent, /等待原客户端审批/);
  assert.equal(document.querySelector('.cp-thinking-state'), null);
  assert.equal(document.body.textContent.includes('已中断'), false);
  assert.equal(document.querySelector('textarea'), null);
  assert.equal([...document.querySelectorAll('button')].find(button => button.textContent === '继续此聊天').disabled, true);
});

test('a verified external turn shows thinking between operations, but suppresses it while a visible tool is running', async t => {
  const root = dom(t);
  const turn = { id: 'active', status: 'inProgress', items: [{ id: 'message', type: 'agentMessage', text: 'Latest update' }] };
  await act(async () => root.render(h(TurnList, { turns: [turn], working: true, threadId: 'external' })));
  assert.equal(document.querySelector('.cp-thinking-state').textContent, '正在思考');
  const command = { id: 'tool', type: 'commandExecution', status: 'inProgress', command: 'git status' };
  await act(async () => root.render(h(TurnList, { turns: [{ ...turn, items: [...turn.items, command] }], working: true, threadId: 'external' })));
  assert.equal(document.querySelector('.cp-thinking-state'), null);
  assert.equal(document.querySelector('.cp-tool-standalone summary').textContent, '正在运行命令');
});

test('unverified history and broken observation keep messages without a false interrupted verdict', async t => {
  const root = dom(t);
  const api = { ...client,
    turns: async () => ({ turns: [{ id: 'current', status: 'interrupted', items: [{ id: 'reply', type: 'agentMessage', text: 'Retained history' }] }] }),
    sync: async () => { throw new Error('disconnected'); },
  };
  await act(async () => root.render(h(Conversation, { client: api, threadId: 't1', connected: true,
    live: { threadId: 't1', turnId: 'current', status: 'running', items: [{ id: 'obsolete', type: 'agentMessage', text: 'Obsolete replay' }] } })));
  assert.match(document.body.textContent, /Retained history/);
  assert.match(document.body.textContent, /实时状态未核实/);
  assert.match(document.body.textContent, /自动更新暂时失败/);
  assert.equal(document.body.textContent.includes('已中断'), false);
  assert.equal(document.body.textContent.includes('Obsolete replay'), false);
  assert.equal(document.querySelector('textarea'), null);
});

test('file links open a scoped resizable preview, preserve chat and restore focus on close', async t => {
  const root = dom(t); const requests = [];
  const api = { ...client,
    turns: async () => ({ turns: [{ id: 't', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: '[代码](src/app.js#L12-L13)\n\n[图片](docs/preview.png)\n\n[说明](docs/readme.md)\n\n[网站](https://example.com)' }] }] }),
    fileUrl: params => `/mock-files?${new URLSearchParams(params)}`,
    filePreview: async params => { requests.push(params); return { kind: 'text', name: 'app.js', path: '/example/project/src/app.js', text: 'line eleven\nline twelve\nline thirteen', startLine: 11, line: 12, endLine: 13 }; },
  };
  await act(async () => root.render(h(Conversation, { client: api, threadId: 't1', connected: true })));
  const anchor = [...document.querySelectorAll('a')].find(a => a.textContent === '代码');
  await act(async () => anchor.click());
  assert.equal(requests[0].threadId, 't1'); assert.equal(requests[0].href, 'src/app.js#L12-L13'); assert.equal(requests[0].baseDirectory, '/example/project');
  assert.ok(document.querySelector('.cp-message-agent'));
  assert.equal(document.querySelector('.cp-file-preview').getAttribute('role'), 'complementary');
  assert.equal(document.querySelectorAll('.cp-file-highlight').length, 2);
  assert.ok(document.querySelector('.cp-file-header a[download]'));
  const handle = document.querySelector('[role="separator"]');
  await act(async () => handle.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
  assert.equal(document.querySelector('.cp-file-preview').style.width, '444px');
  await click('关闭文件预览');
  assert.equal(document.querySelector('.cp-file-preview'), null); assert.equal(document.activeElement, anchor);
  const image = [...document.querySelectorAll('a')].find(a => a.textContent === '图片');
  await act(async () => image.click());
  assert.ok(document.querySelector('.cp-image-dialog img[alt="preview.png"]'));
  assert.equal(document.querySelector('.cp-file-preview'), null);
  assert.equal(requests.length, 1);
  await act(async () => document.querySelector('.cp-dialog-shade').dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true })));
  assert.equal(document.querySelector('.cp-image-dialog'), null);
  assert.equal(document.activeElement, image);
  assert.equal([...document.querySelectorAll('a')].find(a => a.textContent === '网站').target, '_blank');
});

test('file drawer cancels old loads, scopes nested Markdown links and closes with Escape', async t => {
  const root = dom(t); Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
  const pending = [];
  const api = { ...client, fileUrl: params => `/mock-files?${new URLSearchParams(params)}`,
    turns: async () => ({ turns: [{ id: 't', status: 'completed', items: [{ id: 'a', type: 'agentMessage', text: '[说明](docs/readme.md) [旧文件](old.txt)' }] }] }),
    filePreview: (params, signal) => new Promise(resolve => pending.push({ params, signal, resolve })),
  };
  await act(async () => root.render(h(Conversation, { client: api, threadId: 't1', connected: true })));
  const open = async text => act(async () => [...document.querySelectorAll('.cp-message-agent a')].find(a => a.textContent === text).click());
  await open('旧文件'); await open('说明');
  assert.equal(pending[0].signal.aborted, true);
  await act(async () => pending[1].resolve({ kind: 'markdown', name: 'readme.md', path: '/example/project/docs/readme.md', text: '# 文档\n\n![插图](figure.png)\n\n[嵌套文件](../app.js)', startLine: 1 }));
  await act(async () => pending[0].resolve({ kind: 'text', name: 'old.txt', path: '/example/project/old.txt', text: 'Outdated response', startLine: 1 }));
  assert.equal(document.querySelector('.cp-file-preview').getAttribute('aria-modal'), 'true');
  assert.equal(document.querySelector('.cp-file-header strong').textContent, 'readme.md');
  assert.equal(document.body.textContent.includes('Outdated response'), false);
  const image = document.querySelector('.cp-file-markdown img');
  await act(async () => image.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
  const enlarged = document.querySelector('.cp-image-dialog img');
  assert.equal(new URL(enlarged.src).searchParams.get('baseDirectory'), '/example/project/docs');
  await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(document.querySelector('.cp-image-dialog'), null);
  assert.equal(document.activeElement, image);
  assert.ok(document.querySelector('.cp-file-preview'));
  await act(async () => document.querySelector('.cp-file-markdown a').click());
  assert.equal(pending[2].params.baseDirectory, '/example/project/docs');
  await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(document.querySelector('.cp-file-preview'), null); assert.equal(pending[2].signal.aborted, true);
});

test('snapshot polling is serial, resumes on focus and ignores responses after changing chats', async t => {
  const root = dom(t); let current, setThread; const requests = []; const applied = [];
  const api = { sync: (params, signal) => new Promise(resolve => requests.push({ params, signal, resolve })) };
  function Harness() {
    const [threadId, change] = React.useState('a'); setThread = change;
    current = useConversationSync({ client: api, threadId, enabled: true, owned: false, intervalMs: 10, onSnapshot: result => applied.push(result.revision) });
    return null;
  }
  await act(async () => root.render(h(Harness)));
  await act(async () => { window.dispatchEvent(new window.Event('focus')); window.dispatchEvent(new window.Event('focus')); });
  assert.equal(requests.length, 1);
  await act(async () => requests[0].resolve({ revision: 'one', observation: { verified: true, state: 'running' } }));
  await act(async () => new Promise(resolve => setTimeout(resolve, 25)));
  assert.equal(requests.length, 2); assert.equal(requests[1].params.revision, 'one');
  await act(async () => setThread('b'));
  assert.equal(requests[1].signal.aborted, true); assert.equal(requests.length, 3);
  await act(async () => requests[1].resolve({ revision: 'late', observation: { state: 'idle' } }));
  await act(async () => requests[2].resolve({ revision: 'two', observation: { verified: false, state: 'unknown' } }));
  assert.deepEqual(applied, ['one', 'two']); assert.equal(current.observation.state, 'unknown');
  await act(async () => root.render(null));
  const count = requests.length;
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(requests.length, count);
  assert.deepEqual(mergeRecentTurns([{ id: 'older', items: [] }, { id: 'current', items: [] }], [{ id: 'next', items: [] }, { id: 'current', items: [{ id: 'new' }] }]).map(turn => turn.id), ['older', 'current', 'next']);
});
test('approval buttons carry complete structured decisions', async t => {
  const root = dom(t); let actual;
  const decision = { acceptWithExecpolicyAmendment: { execpolicy_amendment: ['git', 'status'] } };
  await act(async () => root.render(h(ApprovalCard, { request: { requestId: 'a', available: [decision, 'cancel'] }, onDecide: (id, value) => { actual = value; } })));
  await click('批准并记住规则');
  assert.deepEqual(actual, decision);
});
test('permission approvals show the requested access and grant scopes', async t => {
  const root = dom(t); let actual;
  await act(async () => root.render(h(ApprovalCard, {
    request: {
      requestId: 'permission', method: 'item/permissions/requestApproval', cwd: '/work',
      permissions: { fileSystem: { write: ['/work'] }, network: { enabled: true } },
      available: ['grant_turn', 'grant_session', 'decline'],
    },
    onDecide: (id, value) => { actual = [id, value]; },
  })));
  assert.match(document.body.textContent, /写入：\/work/);
  assert.match(document.body.textContent, /网络访问/);
  await click('允许本会话');
  assert.deepEqual(actual, ['permission', 'grant_session']);
});
test('two running threads retain independent streamed text and pending approvals recover', async t => {
  const root = dom(t); let state;
  let count = 0;
  const eventsClient = { events: async (...args) => {
    if (count++) return client.events(...args);
    return { events: [
      { method: 'turn/started', params: { threadId: 'a', turn: { id: 'ta' } } },
      { method: 'turn/started', params: { threadId: 'b', turn: { id: 'tb' } } },
      { method: 'item/agentMessage/delta', params: { threadId: 'a', itemId: 'ia', delta: 'AAA' } },
      { method: 'item/agentMessage/delta', params: { threadId: 'b', itemId: 'ib', delta: 'BBB' } },
    ], lastSeq: 4, pendingApprovals: [{ requestId: 'pending' }], presence: { a: { owned: true }, b: { owned: true } } };
  } };
  const noop = React.useCallback; // Keep setters stable through actual state hooks.
  function Harness() {
    const [live, setLiveByThread] = React.useState({});
    const [presence, setPresence] = React.useState({});
    const [runtime, setRuntimeMap] = React.useState({});
    const [approvals, setApprovals] = React.useState([]);
    const pushNotice = noop(() => {}, []);
    useEvents({ client: eventsClient, connected: true, pushNotice, setLiveByThread, setPresence, setRuntimeMap, setApprovals });
    state = { live, presence, runtime, approvals };
    return null;
  }
  await act(async () => root.render(h(Harness)));
  assert.equal(state.live.a.deltas.ia, 'AAA');
  assert.equal(state.live.b.deltas.ib, 'BBB');
  assert.equal(state.approvals[0].requestId, 'pending');
});

test('turn and item event replay cannot grant control of an external thread', async t => {
  const root = dom(t); let current; let count = 0;
  const api = { events: async (...args) => count++ ? client.events(...args) : { events: [
    { method: 'turn/started', params: { threadId: 'foreign', turn: { id: 'turn' } } },
    { method: 'item/started', params: { threadId: 'foreign', item: { id: 'i', type: 'agentMessage', text: '' } } },
    { method: 'item/agentMessage/delta', params: { threadId: 'foreign', itemId: 'i', delta: 'Observed' } },
    { method: 'turn/completed', params: { threadId: 'foreign', turn: { id: 'turn', status: 'completed' } } },
  ], pendingApprovals: [], presence: { foreign: { owned: false, running: false } } } };
  function Harness() {
    const [live, setLiveByThread] = React.useState({}); const [presence, setPresence] = React.useState({});
    const [, setRuntimeMap] = React.useState({}); const [, setApprovals] = React.useState([]); const pushNotice = React.useCallback(() => {}, []);
    useEvents({ client: api, connected: true, pushNotice, setLiveByThread, setPresence, setRuntimeMap, setApprovals });
    current = { live, presence }; return null;
  }
  await act(async () => root.render(h(Harness)));
  assert.equal(current.presence.foreign.owned, false);
  assert.equal(current.presence.foreign.running, false);
  assert.equal(current.live.foreign.deltas.i, 'Observed');
});

test('operations group by action between visible messages without splitting at historical reasoning', async t => {
  const root = dom(t);
  await act(async () => root.render(h(TurnBlock, { turn: { status: 'completed', items: [
    { id: 'empty', type: 'reasoning', summary: [], content: [] },
    { id: 'blank', type: 'reasoning', summary: [null, '  ', { text: '' }], content: [] },
    { id: 'command-1', type: 'commandExecution', command: 'first command', status: 'completed' },
    { id: 'progress', type: 'agentMessage', text: 'Progress update' },
    { id: 'summary', type: 'reasoning', summary: ['**First section**', { text: 'Second section' }], content: ['raw text'] },
    { id: 'raw', type: 'reasoning', summary: [], content: ['Available raw content'] },
    { id: 'command-2', type: 'commandExecution', command: 'cat /work/report.py', status: 'completed',
      commandActions: [{ type: 'read', name: 'report.py', path: '/work/report.py' }] },
    { id: 'between', type: 'reasoning', summary: ['Another thought'] },
    { id: 'sleep', type: 'sleep', durationMs: 1000 },
    { id: 'blank-reply', type: 'agentMessage', text: ' ' },
    { id: 'files', type: 'fileChange', status: 'completed', changes: [{ path: '/work/new.py', kind: { type: 'add' } }] },
    { id: 'failed', type: 'commandExecution', command: 'try again', status: 'failed',
      commandActions: [{ type: 'read', name: 'input.txt' }, { type: 'unknown' }] },
    { id: 'orphan', type: 'reasoning', summary: ['No subsequent tools'] },
    { id: 'reply', type: 'agentMessage', text: 'Final answer' },
  ] } })));
  assert.equal(document.querySelector('.cp-reasoning'), null);
  const groups = [...document.querySelectorAll('.cp-execution-group')];
  assert.equal(groups.length, 1);
  assert.equal(groups[0].querySelector('summary').textContent, '读取文件 · 编辑文件 · 运行命令');
  assert.equal(document.querySelector('.cp-tool-standalone summary').textContent, '运行了命令');
  assert.deepEqual([...document.querySelectorAll('.cp-operation-label')].map(node => node.textContent),
    ['运行了命令', '已读取 report.py', '已创建 new.py', '运行命令失败']);
  assert.equal(groups[0].querySelector('pre').textContent, 'cat /work/report.py');
  assert.deepEqual([...document.querySelectorAll('.cp-message-agent')].map(node => node.textContent), ['Progress update', 'Final answer']);
  assert.equal(document.body.textContent.includes('No subsequent tools'), false);
  assert.equal(document.body.textContent.includes('Another thought'), false);
  assert.equal(document.body.textContent.includes('First section'), false);
  assert.equal(document.body.textContent.includes('Available raw content'), false);
});

test('interleaved sub-agent waits do not split the collapsed activity between progress messages', async t => {
  const root = dom(t);
  const command = id => ({ id, type: 'commandExecution', command: `command ${id}`, status: 'completed' });
  const wait = (id, status) => ({ id, type: 'collabAgentToolCall', tool: 'wait', status: 'completed',
    receiverThreadIds: ['agent-alpha'], agentsStates: { 'agent-alpha': { status } } });
  const render = async items => act(async () => root.render(h(TurnBlock, { turn: { status: 'inProgress', items } })));
  const items = [{ id: 'a', type: 'agentMessage', text: 'First progress report' }, command('1')];
  await render(items);
  const activity = document.querySelector('.cp-turn > details');
  activity.open = true;
  await render([...items, wait('w', 'running'), command('2')]);
  assert.equal(document.querySelector('.cp-turn > details'), activity);
  assert.equal(activity.open, true);
  assert.equal(activity.querySelector(':scope > summary').textContent, '运行了 2 条命令');
  assert.equal(activity.querySelector('.cp-collaboration-activity'), null);

  await render([...items, wait('w', 'running'), command('2'), wait('done', 'completed'), command('3'),
    { id: 'b', type: 'agentMessage', text: 'Next progress report' }]);
  const blocks = [...document.querySelector('.cp-turn').children];
  assert.deepEqual(blocks.map(block => block.tagName), ['ARTICLE', 'DETAILS', 'ARTICLE']);
  assert.equal(activity.querySelector(':scope > summary').textContent, '运行了 3 条命令 · 子代理活动');
  assert.deepEqual([...activity.querySelectorAll('pre')].map(node => node.textContent), ['command 1', 'command 2', 'command 3']);
  assert.match(activity.querySelector('.cp-collaboration-event').textContent, /已完成/);
});

test('reasoning displays only while streaming and disappears on completion, next work and reload', async t => {
  const root = dom(t); let deliver, state;
  const api = { events: (_params, signal) => new Promise((resolve, reject) => {
    deliver = resolve;
    signal.addEventListener('abort', () => reject(Object.assign(new Error('abort'), { name: 'AbortError' })), { once: true });
  }) };
  function Harness() {
    const [live, setLiveByThread] = React.useState({});
    const [, setPresence] = React.useState({}); const [, setRuntimeMap] = React.useState({}); const [, setApprovals] = React.useState([]);
    const pushNotice = React.useCallback(() => {}, []);
    useEvents({ client: api, connected: true, pushNotice, setLiveByThread, setPresence, setRuntimeMap, setApprovals });
    state = live.a;
    return h(TurnBlock, { live: true, turn: { status: state?.status === 'running' ? 'inProgress' : state?.status, items: mergeLiveItems(state) } });
  }
  const emit = async events => act(async () => deliver({ events, pendingApprovals: [] }));
  const event = (method, params) => ({ method, params: { threadId: 'a', ...params } });
  await act(async () => root.render(h(Harness)));
  await emit([
    event('turn/started', { turn: { id: 'turn' } }),
    event('item/started', { item: { id: 'r', type: 'reasoning', summary: [], content: [] } }),
  ]);
  assert.equal(document.querySelector('.cp-reasoning'), null);
  assert.equal(document.querySelector('.cp-thinking-state').textContent, '正在思考');
  await emit([
    event('item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 0, delta: 'First ' }),
    event('item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 0, delta: 'part' }),
    event('item/reasoning/summaryPartAdded', { itemId: 'r', summaryIndex: 1 }),
    event('item/reasoning/summaryTextDelta', { itemId: 'r', summaryIndex: 1, delta: 'Second part' }),
    event('item/reasoning/textDelta', { itemId: 'r', contentIndex: 0, delta: 'Raw content' }),
  ]);
  assert.deepEqual(mergeLiveItems(state)[0].summary, ['First part', 'Second part']);
  assert.deepEqual(mergeLiveItems(state)[0].content, ['Raw content']);
  assert.equal(document.querySelector('.cp-reasoning').open, false);
  assert.equal(document.querySelector('.cp-thinking-state'), null);
  assert.match(document.querySelector('.cp-reasoning').textContent, /First part\s+Second part/);
  assert.equal(document.querySelector('.cp-reasoning').textContent.includes('Raw content'), false);
  await emit([event('item/completed', { item: { id: 'r', type: 'reasoning', summary: ['Final summary'], content: [] } })]);
  assert.equal(state.reasoning.r, undefined);
  assert.deepEqual(state.items[0].summary, ['Final summary']);
  assert.equal(document.querySelector('.cp-reasoning'), null);
  await emit([event('item/reasoning/summaryTextDelta', { itemId: 'r', delta: 'Late delta' })]);
  assert.equal(document.querySelector('.cp-reasoning'), null);
  // A stream can arrive without its item/started notification.
  await emit([event('item/reasoning/summaryTextDelta', { itemId: 'next', delta: 'Next thought' })]);
  assert.equal(document.querySelector('.cp-reasoning .cp-markdown').textContent, 'Next thought');
  await emit([event('item/started', { item: { id: 'command', type: 'commandExecution', command: 'git status' } })]);
  assert.equal(document.querySelector('.cp-reasoning'), null);
  await emit([event('item/reasoning/summaryTextDelta', { itemId: 'next', delta: 'Late orphan delta' })]);
  assert.equal(document.querySelector('.cp-reasoning'), null);
  await emit([
    event('item/started', { item: { id: 'raw', type: 'reasoning', summary: [], content: [] } }),
    event('item/reasoning/textDelta', { itemId: 'raw', contentIndex: 0, delta: 'Available raw content' }),
  ]);
  assert.equal(document.querySelector('.cp-reasoning'), null);
  assert.equal(document.querySelector('.cp-thinking-state').textContent, '正在思考');
  assert.equal(document.body.textContent.includes('Available raw content'), false);
  await emit([event('turn/completed', { turn: { id: 'turn', status: 'completed', items: [] } })]);
  assert.equal(document.querySelector('.cp-reasoning'), null);
  // Reload the persisted item without any streaming state.
  await act(async () => root.render(h(TurnBlock, { turn: { items: state.items, status: 'completed' } })));
  assert.equal(document.querySelector('.cp-reasoning'), null);
});

const change = async (element, value) => {
  const proto = element.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value); element.dispatchEvent(new window.Event('input', { bubbles: true })); });
};
test('project groups fold and progressively reveal older chats', async t => {
  const { SessionRows } = await import('../client/components/sessions.js');
  const { buildSessionRows } = await import('../client/helpers.js');
  const root = dom(t);
  const rows = buildSessionRows(Array.from({ length: 8 }, (_, i) => ({ id: `chat-${i}`, title: `Chat ${i}`, projectId: 'project-a', cwd: '/example/project', updatedAt: 10 - i })), { navigation });
  await act(async () => root.render(h(SessionRows, { rows, resetKey: '|||0', presenceOf: () => null, occupiedOf: () => false, onSelect: () => {} })));
  assert.equal(document.querySelectorAll('.cp-thread').length, 5);
  await click('展开显示 · 3');
  assert.equal(document.querySelectorAll('.cp-thread').length, 8);
  await act(async () => document.querySelector('.cp-group').click());
  assert.equal(document.querySelectorAll('.cp-thread').length, 0);
  await act(async () => document.querySelector('.cp-group').click());
  assert.equal(document.querySelectorAll('.cp-thread').length, 8);
});
test('pinned, custom, project and recent sidebar sections fold independently', async t => {
  const { SessionRows } = await import('../client/components/sessions.js');
  const { buildSessionRows } = await import('../client/helpers.js');
  const root = dom(t);
  const nav = {
    projects: [
      { id: 'p', name: 'Project', sectionId: 'work', expanded: false },
      { id: 'ordinary', name: 'Ordinary project', expanded: true },
    ],
    sections: [{ id: 'work', name: '工作', collapsed: true, items: ['project:p', 'thread:custom'] }],
  };
  const rows = buildSessionRows([
    { id: 'pin', title: 'Pinned chat', pinned: true },
    { id: 'inside', title: 'Project chat', projectId: 'p' },
    { id: 'custom', title: 'Section chat', section: { id: 'work' } },
    { id: 'ordinary-chat', title: 'Ordinary chat', projectId: 'ordinary' },
    { id: 'recent', title: 'Recent chat' },
  ], { navigation: nav });
  await act(async () => root.render(h(SessionRows, { rows, resetKey: '|||0', presenceOf: () => null, occupiedOf: () => false, onSelect: () => {} })));
  const titles = () => [...document.querySelectorAll('.cp-thread')].map(row => row.textContent);
  const section = [...document.querySelectorAll('.cp-nav-section-toggle')].find(element => element.textContent === '工作');
  assert.equal(section.getAttribute('aria-expanded'), 'false');
  assert.deepEqual(titles(), ['Pinned chat', 'Ordinary chat', 'Recent chat']);
  await act(async () => section.click());
  assert.equal(section.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(titles(), ['Pinned chat', 'Section chat', 'Ordinary chat', 'Recent chat']);
  await act(async () => document.querySelector('.cp-group').click());
  assert.deepEqual(titles(), ['Pinned chat', 'Project chat', 'Section chat', 'Ordinary chat', 'Recent chat']);
  await click('项目');
  assert.deepEqual(titles(), ['Pinned chat', 'Project chat', 'Section chat', 'Recent chat']);
  assert.ok(![...document.querySelectorAll('.cp-group')].some(row => row.textContent === 'Ordinary project'));
  await click('最近');
  assert.deepEqual(titles(), ['Pinned chat', 'Project chat', 'Section chat']);
  await click('项目');
  assert.deepEqual(titles(), ['Pinned chat', 'Project chat', 'Section chat', 'Ordinary chat']);
  await click('最近');
  assert.deepEqual(titles(), ['Pinned chat', 'Project chat', 'Section chat', 'Ordinary chat', 'Recent chat']);
  await click('置顶');
  assert.deepEqual(titles(), ['Project chat', 'Section chat', 'Ordinary chat', 'Recent chat']);
  await click('置顶');
  assert.deepEqual(titles(), ['Pinned chat', 'Project chat', 'Section chat', 'Ordinary chat', 'Recent chat']);
});

test('recent pagination is hidden and paused while the Recent section is collapsed', async t => {
  const { SessionRows } = await import('../client/components/sessions.js');
  const { buildSessionRows } = await import('../client/helpers.js');
  const root = dom(t);
  let pageRequests = 0;
  const rows = buildSessionRows([{ id: 'p', title: 'Pinned', pinned: true }], { hasMore: true, matchesOnly: true });
  const props = { rows, resetKey: 'query||0', hasMore: true, occupiedOf: () => false, onSelect: () => {}, onLoadMore: () => { pageRequests++; } };
  await act(async () => root.render(h(SessionRows, { ...props, loadingMore: true })));
  assert.equal(document.querySelector('.cp-recent-pagination button').textContent, '正在加载…');
  await click('最近');
  assert.equal(document.querySelector('.cp-recent-pagination'), null);
  await act(async () => root.render(h(SessionRows, { ...props, loadingMore: false })));
  const list = document.querySelector('.cp-list-scroll');
  await act(async () => list.dispatchEvent(new window.Event('scroll')));
  assert.equal(pageRequests, 0);
  await click('最近');
  assert.equal(pageRequests, 1);
  assert.equal(document.querySelector('.cp-recent-pagination button').textContent, '加载更多历史聊天');
  await act(async () => root.render(h(SessionRows, { ...props, paginationError: true })));
  await act(async () => list.dispatchEvent(new window.Event('scroll')));
  assert.equal(pageRequests, 1);
  await click('加载更多历史聊天');
  assert.equal(pageRequests, 2);
});
test('draft text survives switching chats', async t => {
  const root = dom(t);
  const own = { owned: true, resumeSafe: true };
  const api = { ...client, list: async () => ({ navigation, data: ['t1', 't2'].map(id => ({ ...meta, id, title: id, presence: own })) }), read: async ({ threadId }) => ({ ...meta, id: threadId, presence: own }) };
  await act(async () => root.render(h(Panel, { client: api })));
  await act(async () => document.querySelectorAll('.cp-thread')[0].click());
  await change(document.querySelector('textarea'), 'unsent draft');
  assert.equal(document.querySelector('textarea').value, 'unsent draft');
  await act(async () => document.querySelectorAll('.cp-thread')[1].click());
  assert.equal(document.querySelector('textarea').value, '');
  await act(async () => document.querySelectorAll('.cp-thread')[0].click());
  assert.equal(document.querySelector('textarea').value, 'unsent draft');
});
test('new chat uses a directory dialog and preserves the newly selected thread', async t => {
  const root = dom(t); let started;
  const api = { ...client, start: async value => { started = value; return { thread: { ...meta, id: 'new' }, presence: { owned: true, resumeSafe: true } }; } };
  await act(async () => root.render(h(Panel, { client: api })));
  await click('在 Example project 中新建聊天');
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog);
  await change(dialog.querySelector('input'), '/example/new-project');
  await act(async () => dialog.querySelector('form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })));
  assert.deepEqual(started, { cwd: '/example/new-project', projectId: 'project-a' });
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.ok(document.querySelector('textarea'));
});
test('the project row sets the project and directory and opens an empty chat for sending', async t => {
  const root = dom(t);
  let startParams, sent;
  const api = {
    ...client,
    start: async params => {
      startParams = params;
      return { thread: { ...meta, id: 'new' }, presence: { owned: true, running: false, resumeSafe: true } };
    },
    read: async () => ({ ...meta, id: 'new', turnCount: 0 }),
    turns: async () => ({ turns: [] }),
    send: async params => { sent = params; return { turnId: 'first' }; },
  };
  await act(async () => root.render(h(Panel, { client: api })));
  await click('在 Example project 中新建聊天');
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(dialog.querySelector('[aria-label="选择项目"]').value, 'project-a');
  assert.equal(dialog.querySelector('input').value, '/example/project');
  await act(async () => dialog.querySelector('form').requestSubmit());
  assert.deepEqual(startParams, { projectId: 'project-a', cwd: '/example/project' });
  const input = document.querySelector('textarea');
  await change(input, '第一条消息');
  await act(async () => input.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  assert.deepEqual(sent, { threadId: 'new', text: '第一条消息', images: [] });
  assert.equal(input.value, '');
});

test('new chat titles update over shared events while the chat is running and a list refresh is pending', async t => {
  const root = dom(t);
  Object.defineProperty(document, 'hidden', { value: false });
  const untitled = { ...meta, title: '(无标题)', turnCount: 0 };
  let publish, resolveList, lists = 0;
  const sharedEvents = { subscribe(_topic, listener) { publish = listener; return () => {}; } };
  const snapshot = { navigation, data: [untitled] };
  const api = {
    ...client,
    events: async () => ({ lastSeq: 0, streamId: 'fixture', health: { status: 'connected' } }),
    list: async () => ++lists === 1 ? snapshot : new Promise(resolve => { resolveList = resolve; }),
    read: async () => untitled,
  };
  const event = (seq, method, params) => ({ seq, method, at: Date.now(), params: { threadId: untitled.id, ...params } });
  const batch = (lastSeq, events) => publish('batch', { streamId: 'fixture', lastSeq, events, presence: { t1: { owned: true, running: true } } });
  const checkTitle = title => {
    assert.equal(document.querySelector('.cp-thread-title').textContent, title);
    assert.equal(document.querySelector('.cp-chat-heading h2').textContent, title);
  };

  await act(async () => root.render(h(Panel, { client: api, sharedEvents })));
  await act(async () => publish('ready', {}));
  await click(untitled.title);
  checkTitle(untitled.title);
  await act(async () => batch(2, [event(1, 'turn/started', { turn: { id: 'first' } }), event(2, 'thread/preview/updated', { title: '第一条消息' })]));
  checkTitle('第一条消息');
  assert.equal(lists, 1);
  await click('刷新');
  await act(async () => batch(4, [event(3, 'thread/name/updated', { threadName: '自动生成的标题' }), event(4, 'thread/preview/updated', { title: '第一条消息' })]));
  checkTitle('自动生成的标题');
  await act(async () => resolveList(snapshot));
  checkTitle('自动生成的标题');
  assert.ok(document.querySelector('.cp-thread [aria-label="运行中"]'));
  assert.equal(lists, 2);
});

test('project actions require a second confirmation for archive and removal and report partial archive', async t => {
  const root = dom(t);
  const calls = [];
  const api = {
    ...client,
    editProject: async payload => { calls.push(['edit', payload]); },
    archiveProjectChats: async payload => {
      calls.push(['archive', payload]);
      return { archived: 2, skippedRunning: 1, failed: [{ message: '暂不可归档' }] };
    },
    removeProject: async payload => { calls.push(['remove', payload]); },
  };
  await act(async () => root.render(h(Panel, { client: api })));
  const menuLabel = '项目操作 · Example project';
  const trigger = document.querySelector(`button[aria-label="${menuLabel}"]`);
  await click(menuLabel);
  assert.equal(document.querySelector('[role="dialog"]'), null);
  assert.ok(document.querySelector('.cp-project-popover'));
  await act(async () => document.body.click());
  assert.equal(document.querySelector('.cp-project-popover'), null);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  await click(menuLabel);
  await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(document.activeElement, trigger);
  await click(menuLabel);
  await click('编辑项目');
  await change(document.querySelector('[role="dialog"] input'), 'Renamed');
  await act(async () => document.querySelector('[role="dialog"] form').requestSubmit());
  assert.deepEqual(calls, [['edit', { projectId: 'project-a', name: 'Renamed', roots: ['/example/project'] }]]);
  await click('项目操作 · Example project');
  await click('归档聊天');
  assert.equal(calls.length, 1);
  await click('归档聊天');
  assert.deepEqual(calls[1], ['archive', { projectId: 'project-a' }]);
  assert.match(document.querySelector('[role="dialog"] [role="status"]').textContent, /跳过 1 个运行中的聊天/);
  await click('取消');
  await click('项目操作 · Example project');
  await click('移除项目');
  assert.equal(calls.length, 2);
  await click('移除项目');
  assert.deepEqual(calls[2], ['remove', { projectId: 'project-a' }]);
});

test('sidebar chat shortcuts pin and archive the chosen chat without changing an unrelated selection', async t => {
  const root = dom(t);
  const calls = [];
  let pinned = false, archived = false;
  const api = {
    ...client,
    list: async () => ({ navigation, data: [
      { ...meta, id: 'other', title: 'Other conversation' },
      ...(!archived ? [{ ...meta, pinned }] : []),
    ] }),
    pin: async payload => { calls.push(['pin', payload]); pinned = payload.pinned; },
    archive: async payload => { calls.push(['archive', payload]); archived = true; },
  };
  await act(async () => root.render(h(Panel, { client: api })));
  await click('Other conversation');
  await click('置顶聊天 · Example conversation');
  assert.deepEqual(calls[0], ['pin', { threadId: 't1', pinned: true }]);
  assert.ok(document.querySelector('[aria-label="取消置顶 · Example conversation"]').closest('.cp-thread-row').querySelector('.cp-thread-standalone'));
  await click('取消置顶 · Example conversation');
  assert.deepEqual(calls[1], ['pin', { threadId: 't1', pinned: false }]);
  await click('归档聊天 · Example conversation');
  assert.deepEqual(calls[2], ['archive', { threadId: 't1' }]);
  assert.equal(document.querySelector('.cp-thread.selected').textContent, 'Other conversation');
  assert.equal(document.querySelector('[aria-label="归档聊天 · Example conversation"]'), null);
});

test('project menu updates the exact project and selects an existing section', async t => {
  const root = dom(t);
  const calls = [];
  const api = {
    ...client,
    list: async () => ({ navigation: { ...navigation, sections: [{ id: 'work', name: '工作' }] }, data: [meta] }),
    updateProjectSidebar: async payload => { calls.push(payload); },
  };
  await act(async () => root.render(h(Panel, { client: api })));
  await click('项目操作 · Example project');
  await click('取消置顶');
  assert.deepEqual(calls[0], { projectId: 'project-a', pinned: false });
  await click('项目操作 · Example project');
  await click('分区');
  const menu = document.querySelector('.cp-project-popover');
  const work = [...menu.querySelectorAll('button')].find(button => button.textContent === '工作');
  await act(async () => work.click());
  assert.deepEqual(calls[1], { projectId: 'project-a', pinned: false, sectionId: 'work' });
});

test('sidebar disclosures close on outside interaction and Escape while inner inputs stay open', async t => {
  const root = dom(t);
  await act(async () => root.render(h(Panel, { client })));
  const filter = document.querySelector('summary[aria-label="筛选聊天"]');
  assert.ok(filter.closest('.cp-sidebar-top'));
  assert.equal(document.querySelector('summary[aria-label="连接与运行时"]'), null);
  assert.doesNotMatch(document.querySelector('.cp-side').textContent, /Codex · 已连接/);
  assert.doesNotMatch(document.querySelector('.cp-side').textContent, /聊天导航/);
  await act(async () => filter.click());
  await act(async () => filter.parentElement.querySelector('select').click());
  assert.equal(filter.parentElement.open, true);
  assert.equal(filter.parentElement.open, true);
  await act(async () => document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(filter.parentElement.open, false);
  assert.equal(document.activeElement, filter);
});
test('execution output is collapsed and Markdown renders code and tables safely', async t => {
  const { TurnBlock } = await import('../client/components/turns.js');
  const root = dom(t);
  await act(async () => root.render(h(TurnBlock, { turn: { status: 'completed', items: [
    { id: 'tool', type: 'commandExecution', command: 'git status', aggregatedOutput: 'private command output' },
    { id: 'agent', type: 'agentMessage', text: '**Ready**\n\n|A|B|\n|-|-|\n|1|2|\n\n```js\nconst result = 1;\n```\n\n<script>alert(1)</script>\n\n[unsafe](javascript:alert(1))' },
  ] } })));
  assert.equal(document.querySelector('.cp-execution-group'), null);
  assert.equal(document.querySelector('.cp-tool-standalone').open, false);
  assert.ok(document.querySelector('strong'));
  assert.ok(document.querySelector('table'));
  assert.ok(document.querySelector('pre code'));
  assert.equal(document.querySelector('script'), null);
  assert.ok(!document.querySelector('a').href.startsWith('javascript:'));
});
test('composer maps Enter to send or steer, preserves IME and exposes stop while running', async t => {
  const { Composer } = await import('../client/components/composer.js');
  const root = dom(t); const calls = [];
  const props = { draft: 'continue', setDraft: () => {}, attachments: [], setAttachments: () => {}, onSend: () => calls.push('send'), onSteer: () => calls.push('steer'), onInterrupt: () => calls.push('stop') };
  await act(async () => root.render(h(Composer, props)));
  const enter = async options => {
    const event = new window.KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true, ...options });
    await act(async () => document.querySelector('textarea').dispatchEvent(event));
    return event.defaultPrevented;
  };
  const safariImeEnter = { isComposing: false, keyCode: 229 };
  assert.equal(await enter({ shiftKey: true }), false);
  assert.equal(await enter({ isComposing: true }), false);
  assert.equal(await enter(safariImeEnter), false);
  assert.deepEqual(calls, []);
  assert.equal(await enter({}), true);
  assert.deepEqual(calls, ['send']);
  await act(async () => root.render(h(Composer, { ...props, running: true })));
  assert.equal(await enter(safariImeEnter), false);
  assert.deepEqual(calls, ['send']);
  assert.equal(await enter({}), true);
  await click('中断');
  assert.deepEqual(calls, ['send', 'steer', 'stop']);
});
test('browsing history does not jump for new output and exposes return to latest', async t => {
  const { TurnList } = await import('../client/components/turns.js');
  const root = dom(t);
  const props = { turns: Array.from({ length: 10 }, (_, index) => ({ id: `turn-${index}`, items: [{ id: index, type: 'agentMessage', text: `Message ${index}` }], status: 'completed' })), threadId: 't1' };
  await act(async () => root.render(h(TurnList, props)));
  const el = document.querySelector('.cp-turn-scroll');
  Object.defineProperties(el, { clientHeight: { value: 400 }, scrollHeight: { value: 2200 } });
  await act(async () => { el.scrollTop = 200; el.dispatchEvent(new window.Event('scroll', { bubbles: true })); });
  // Consume the programmatic initial scroll marker before simulating the user's next scroll.
  await act(async () => { el.scrollTop = 150; el.dispatchEvent(new window.Event('scroll', { bubbles: true })); });
  assert.ok(document.querySelector('.cp-jump-bottom'));
  await act(async () => root.render(h(TurnList, { ...props, liveTurn: { id: 'new', status: 'inProgress', items: [{ id: 'new-item', type: 'agentMessage', text: 'New output' }] } })));
  assert.equal(el.scrollTop, 150);
  await click('回到最新消息'); assert.equal(el.scrollTop, 1800);
});

test('built DSH module opens Markdown chats using the host React 18 renderer', async t => {
  const root = dom(t);
  assert.equal(React.version,'18.3.1');
  const { readFile } = await import('node:fs/promises');
  const { runInThisContext } = await import('node:vm');
  let plugin, Main; const crashes = [];
  window.__ModuleLoader__ = { load(config) { plugin = config.factory(id => { assert.equal(id,'react'); return React; }); } };
  const bundle = await readFile(new URL('../lib/client.js',import.meta.url),'utf8');
  assert.equal(bundle.includes('react.transitional.element'),false);
  runInThisContext(bundle,{filename:'dsh-installed-client.js'});
  const api = { ...client, turns: async () => ({turns:[{id:'t',status:'completed',items:[{id:'i',type:'agentMessage',text:'**Compatible**\n\n|A|B|\n|-|-|\n|1|2|\n\n```js\nconst value = 1;\n```'}]}]}) };
  const cleanup = [];
  plugin.apply({
    connection:{rpc:{call:async (_path,_endpoint,{method,payload},signal)=>({result:{ok:true,value:await api[method](payload,signal)}})}},
    slots:{inject:(_name,fn)=>fn(),register(options,component){if(options.name==='main')Main=component;return()=>{};}},
    effect:fn=>cleanup.push(fn()),
  });
  t.after(()=>cleanup.forEach(dispose=>dispose?.()));
  class Boundary extends React.Component {
    state={error:null};
    static getDerivedStateFromError(error){return {error};}
    componentDidCatch(error){crashes.push(error);}
    render(){return this.state.error?h('div',null,'crashed'):this.props.children;}
  }
  await act(async()=>root.render(h(Boundary,null,h(Main))));
  await act(async()=>document.querySelector('.cp-thread').click());
  assert.deepEqual(crashes,[]);
  assert.equal(document.querySelector('.cp-message-agent .cp-markdown strong').textContent,'Compatible');
  assert.ok(document.querySelector('.cp-markdown table'));
  assert.match(document.querySelector('.cp-markdown code').textContent,/const value = 1/);
});

test('turn measurement disconnects ResizeObservers under React 18', async t => {
  const root=dom(t); const {TurnList}=await import('../client/components/turns.js');let created=0,disconnected=0;
  globalThis.ResizeObserver=class {constructor(){created++;}observe(){}disconnect(){disconnected++;}};
  t.after(()=>{delete globalThis.ResizeObserver;});
  await act(async()=>root.render(h(TurnList,{turns,threadId:'t1'})));
  assert.ok(created>0);
  await act(async()=>root.render(null));
  assert.equal(disconnected,created);
});

test('desk status views reveal folded projects and closing a tab keeps its draft', async t => {
  const root = dom(t);
  const own = { owned:true, resumeSafe:true };
  const api = {
    ...client,
    list: async () => ({ navigation, data: [
      { ...meta, title:'active', presence:{ ...own, running:true } },
      { ...meta, id:'t2', title:'review', presence:own, readState:{firstUnread:'msg'} },
      { ...meta, id:'t3', title:'idle', presence:own },
    ] }),
    read: async ({threadId}) => ({...meta,id:threadId,presence:own}),
  };
  await act(async () => root.render(h(Panel, { client:api })));
  const titles = () => [...document.querySelectorAll('.cp-thread-title')].map(el => el.textContent);
  assert.equal(document.querySelectorAll('.cp-task').length,3);
  await click('Example project');
  assert.deepEqual(titles(),[]);
  await click('运行中');
  assert.deepEqual(titles(),['active']);
  await click('待处理');
  assert.deepEqual(titles(),['review']);
  await click('全部');
  await act(async () => document.querySelector('.cp-task:last-child').click());
  await change(document.querySelector('textarea'),'keep me');
  const title = document.querySelector('.cp-thread.selected .cp-thread-title').textContent;
  await act(async () => document.querySelectorAll('.cp-thread')[2].click());
  assert.equal(document.querySelectorAll('.cp-tab').length,2);
  await act(async () => document.querySelector('.cp-tab button').click());
  assert.equal(document.querySelector('textarea').value,'keep me');
  await click('关闭标签 · '+title);
  assert.equal(document.querySelector('.cp-tabs'),null);
  await act(async () => document.querySelectorAll('.cp-thread')[1].click());
  assert.equal(document.querySelector('textarea').value,'keep me');
});

test('Cmd or Ctrl W closes the active session before the browser', async t => {
  const root = dom(t);
  const own = { owned:true, resumeSafe:true };
  const api = {
    ...client,
    list: async () => ({ navigation, data: [
      { ...meta, id:'t1', title:'first', presence:own },
      { ...meta, id:'t2', title:'second', presence:own },
    ] }),
    read: async ({threadId}) => ({...meta,id:threadId,presence:own}),
  };
  await act(async () => root.render(h(Panel, { client:api })));
  await act(async () => document.querySelectorAll('.cp-thread')[0].click());
  await act(async () => document.querySelectorAll('.cp-thread')[1].click());
  const event = new window.KeyboardEvent('keydown', { key:'w', ctrlKey:true, bubbles:true, cancelable:true });
  await act(async () => window.dispatchEvent(event));
  assert.equal(event.defaultPrevented, true);
  assert.equal(document.querySelectorAll('.cp-thread.selected').length, 1);
});

test('handoff keeps the latest task with its answer when progress messages intervene', async () => {
  const { handoffContent } = await import('../client/components/desk.js');
  const content = handoffContent([...turns, { items:[
    { type:'userMessage', content:[{type:'text',text:'检查插件'}] },
    { type:'agentMessage', text:'正在检查' },
    { type:'agentMessage', text:'检查通过' },
  ] }]);
  assert.equal(content.recent, '任务：检查插件\n\n回复：检查通过');
  assert.equal(content.text,content.recent);
  assert.ok(content.parts.includes('回复：正在检查'));
});

test('project row creation, inline balances and all-directory native history work from an empty workspace', async t=>{
  const root=dom(t);
  const calls=[];
  const imported={id:'imported',cwd:'/old',title:'Old task',agentId:'agy'};
  const api={...client, list:async()=>({data:[]}),rateLimits:async()=>({status:'ready',buckets:[{id:'codex',primary:{usedPercent:24}}],resetCredits:null}),
    call:async(method,params)=>{
      calls.push([method,params]);
      if(method==='project.list')return {projects:[],sections:[],revision:0};
      if(method==='agents.catalog')return [{id:'codex',available:true,enabled:true,name:'Codex'},{id:'agy',available:true,enabled:true,name:'Antigravity'}];
      if(method==='agents.usage')return {rows:[{name:'Pro',remaining:43}]};
      if(method==='agents.list')return calls.some(([name])=>name==='agents.import')?[imported]:[];
      if(method==='agents.discover')return {rows:[{title:'Old task',key:'short-lived',cwd:'/old'}]};
      if(method==='agents.import')return {threadId:imported.id};
      if(method==='agents.read')return {...imported,turns:[]};
      throw Error(method);
    }};
  await act(async()=>root.render(h(Panel,{client:api})));
  assert.equal(document.querySelector('.cp-new-chat,.cp-connection-label,.cp-launch'),null);
  assert.match(document.querySelector('.cp-usage-strip').textContent,/76%.*Antigravity.*43%/);
  await click('新建项目');
  assert.ok(document.querySelector('.cp-project-dialog'));
  await click('关闭');
  await click('原生会话');
  assert.ok(calls.find(([method,p])=>method==='agents.discover' && p.allDirectories && !p.cwd));
  await act(async()=>document.querySelector('.cp-history-row').click());
  assert.equal(document.querySelector('.cp-chat-heading h2').textContent,imported.title);
  assert.equal(document.querySelector('.cp-history'),null);
});

test('new chat and handoff only offer enabled available agents and skip a disabled default', async t => {
  const root = dom(t);
  const catalog = [
    { id: 'codex', name: 'Codex', available: true, enabled: true },
    { id: 'grok', name: 'Grok', available: true, enabled: true },
    { id: 'claude', name: 'Claude Code', available: true, enabled: false },
    { id: 'opencode', name: 'OpenCode', available: true, enabled: false },
    { id: 'gemini', name: 'Gemini CLI', available: true, enabled: false },
    { id: 'pi', name: 'Pi', available: true, enabled: false },
    { id: 'agy', name: 'Antigravity', available: true, enabled: true },
  ];
  window.localStorage.setItem('mek.default.*', 'claude');
  assert.equal(preferredAgent('*', catalog), 'codex');
  const api = {
    ...client,
    call: async method => method === 'agents.catalog' ? catalog : method === 'agents.list' ? [] : method === 'project.list' ? navigation : [],
  };
  await act(async () => root.render(h(Panel, { client: api })));
  await click('在 Example project 中新建聊天');
  const dialog = document.querySelector('[role="dialog"]');
  const agentChoices = dialog.querySelector('.cp-choices');
  assert.deepEqual([...agentChoices.querySelectorAll('button')].map(button => button.textContent), ['Codex', 'Grok', 'Antigravity']);
  assert.equal(agentChoices.querySelector('button[aria-pressed="true"]').textContent, 'Codex');
});

test('AgentSettings only allows setting default on enabled agents, expands path/login on demand, and persists preferences', async t => {
  const root = dom(t);
  let catalog = [
    { id: 'codex', name: 'Codex', available: true, enabled: true, path: '/usr/bin/codex', login: '/usr/bin/codex login' },
    { id: 'grok', name: 'Grok', available: true, enabled: true, path: '/usr/bin/grok', login: '/usr/bin/grok login' },
    { id: 'claude', name: 'Claude Code', available: true, enabled: false, managed: true, path: '/mek/claude', login: '/mek/claude' },
    { id: 'opencode', name: 'OpenCode', available: false, enabled: false, installable: true },
  ];
  const calls = [];
  let openedWorkspace = false;
  const api = {
    call: async (method, params) => {
      calls.push([method, params]);
      if (method === 'agents.enabled.set') {
        catalog = catalog.map(a => a.id === params.agentId ? { ...a, enabled: params.enabled } : a);
        return { agentId: params.agentId, enabled: params.enabled };
      }
      if (method === 'agents.install.prepare') return { key: 'k1', source: 'npm · opencode-ai' };
      return null;
    },
  };
  function Harness() {
    const [rows, setRows] = React.useState(catalog);
    return h(AgentSettings, {
      client: api,
      agents: { catalog: rows, detect: async () => { setRows(catalog); } },
      close: () => {},
      workspace: () => { openedWorkspace = true; },
    });
  }
  await act(async () => root.render(h(Harness)));

  const cards = [...document.querySelectorAll('.cp-as-card')];
  assert.equal(cards.length, 4);
  // Codex is default (has badge, no "设为默认" button)
  assert.equal(cards[0].getAttribute('data-default'), 'true');
  assert.equal(cards[0].querySelector('.cp-as-default-badge')?.textContent, '默认');
  assert.equal(cards[0].querySelector('.cp-as-default-btn'), null);
  // Grok is enabled non-default (shows "设为默认")
  assert.equal(cards[1].querySelector('.cp-as-default-btn')?.textContent, '设为默认');
  // Claude Code is disabled (must NOT show "设为默认")
  assert.equal(cards[2].getAttribute('data-state'), 'disabled');
  assert.equal(cards[2].querySelector('.cp-as-default-btn'), null);
  // OpenCode is installable (shows "安装" and no switch)
  assert.equal(cards[3].querySelector('.cp-as-install-btn')?.textContent, '安装');
  assert.equal(cards[3].querySelector('[role="switch"]'), null);
  // Path and login drawer are collapsed by default
  assert.equal(document.querySelector('.cp-as-drawer'), null);

  // Expand Codex drawer to view path and login command
  await act(async () => cards[0].querySelector('.cp-as-expand-btn').click());
  const drawer = document.querySelector('.cp-as-drawer');
  assert.ok(drawer);
  assert.match(drawer.textContent, /\/usr\/bin\/codex login/);

  // Set Grok as default
  await act(async () => cards[1].querySelector('.cp-as-default-btn').click());
  assert.equal(window.localStorage.getItem('mek.default.*'), 'grok');
  assert.equal(document.querySelectorAll('.cp-as-card')[1].getAttribute('data-default'), 'true');

  // Enable Claude Code via switch -> now shows "设为默认"
  await act(async () => document.querySelectorAll('.cp-as-card')[2].querySelector('[role="switch"]').click());
  assert.deepEqual(calls[0], ['agents.enabled.set', { agentId: 'claude', enabled: true }]);
  assert.equal(document.querySelectorAll('.cp-as-card')[2].querySelector('.cp-as-default-btn')?.textContent, '设为默认');

  // Prepare install on OpenCode -> renders inline confirmation
  await act(async () => document.querySelectorAll('.cp-as-card')[3].querySelector('.cp-as-install-btn').click());
  assert.match(document.querySelector('.cp-as-confirm').textContent, /npm · opencode-ai/);

  // Switch to Preferences tab and toggle a preference switch
  await click('偏好设置');
  const prefSwitches = [...document.querySelectorAll('.cp-as-pref-row [role="switch"]')];
  assert.equal(prefSwitches.length, 2);
  assert.equal(prefSwitches[1].getAttribute('aria-checked'), 'false');
  await act(async () => prefSwitches[1].click());
  assert.equal(preference('isolate'), true);
  await click('管理工作空间');
  assert.equal(openedWorkspace, true);
});
