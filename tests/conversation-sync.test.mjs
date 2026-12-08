import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { useConversationSync } from '../client/hooks/use-conversation-sync.js';
import { useEvents } from '../client/hooks/use-events.js';
import { useSharedThread } from '../client/hooks/use-shared-thread.js';
import { mergeLiveItems } from '../client/helpers.js';

async function mount(t) {
  const env = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  globalThis.window = env.window;
  globalThis.document = env.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  t.after(async () => {
    await act(async () => root.unmount());
    env.window.close();
  });
  return root;
}

test('queued turns coalesce their history refresh without aborting the current snapshot', async t => {
  const root = await mount(t);
  const requests = [], snapshots = [];
  const threadId = 'queued-chat';
  let publish, latest, seq = 0;
  const client = {
    sync: (params, signal) => new Promise(resolve => requests.push({ params, signal, resolve })),
    eventsStream: (_cursor, callback, signal) => {
      publish = callback;
      return new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    },
  };
  function Harness() {
    const [live, setLiveByThread] = React.useState({});
    const [, setPresence] = React.useState({});
    const [, setApprovals] = React.useState([]);
    const pushNotice = React.useCallback(() => {}, []);
    useEvents({ client, connected: true, pushNotice, setLiveByThread, setPresence, setApprovals });
    latest = live[threadId];
    useConversationSync({ client, threadId, enabled: true, owned: true, eventDriven: true, completedTurnId: latest?.completedTurnId,
      onSnapshot: result => snapshots.push(result.revision) });
    return null;
  }
  const start = id => ({ method: 'turn/started', params: { threadId, turn: { id } } });
  const complete = id => ({ method: 'turn/completed', params: { threadId, turn: { id, status: 'completed' } } });
  const emit = (...events) => act(async () => {
    const numbered = events.map(event => ({ ...event, seq: ++seq }));
    publish({ events: numbered, lastSeq: seq, streamId: 'fixture' });
  });
  await act(async () => root.render(React.createElement(Harness)));
  await emit(start('first-turn'));
  await emit(complete('first-turn'), start('second-turn'));
  await emit(complete('second-turn'), start('third-turn'));
  assert.equal(latest.completedTurnId, 'second-turn');
  assert.equal(latest.turnId, 'third-turn');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, false);

  await act(async () => requests[0].resolve({ revision: 'first' }));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].params.revision, 'first');
  await act(async () => requests[1].resolve({ revision: 'second' }));
  assert.deepEqual(snapshots, ['first', 'second']);
  assert.equal(requests.length, 2);
});

test('a lightweight baseline resumes an active turn and a cursor reset refreshes the open chat', async t => {
  const root = await mount(t);
  const requests = [];
  let publish, live, approvals;
  const client = {
    sync: async params => { requests.push(params); return { revision: 'saved-turns' }; },
    eventsStream: (_cursor, callback, signal) => {
      publish = callback;
      return new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    },
  };
  function Harness() {
    const [liveByThread, setLiveByThread] = React.useState({});
    const [, setPresence] = React.useState({});
    const [pending, setApprovals] = React.useState([]);
    const [recoveryRevision, setRecoveryRevision] = React.useState(0);
    const pushNotice = React.useCallback(() => {}, []);
    useEvents({ client, connected: true, pushNotice, setLiveByThread, setPresence, setApprovals,
      onReset: () => setRecoveryRevision(n => n + 1) });
    live = liveByThread.chat;
    approvals = pending;
    useConversationSync({ client, threadId: 'chat', enabled: true, owned: true, eventDriven: true, recoveryRevision,
      onSnapshot() {} });
    return null;
  }
  const emit = batch => act(async () => publish({ streamId: 'fixture', ...batch }));
  await act(async () => root.render(React.createElement(Harness)));
  await emit({ events: [], lastSeq: 100, activeTurns: { chat: 'active' }, pendingApprovals: [{ requestId: 'ask' }] });
  assert.equal(live.turnId, 'active');
  assert.deepEqual(approvals, [{ requestId: 'ask' }]);
  const delta = { seq: 101, method: 'item/agentMessage/delta', params: { threadId: 'chat', itemId: 'new', delta: 'streamed' } };
  await emit({ events: [delta], lastSeq: 101 });
  await emit({ events: [delta], lastSeq: 101 });
  assert.deepEqual(mergeLiveItems(live, [{ id: 'old', type: 'agentMessage', text: 'saved' }]).map(item => item.text), ['saved', 'streamed']);
  await emit({ events: [], lastSeq: 600, reset: true, activeTurns: { chat: 'current' }, pendingApprovals: [] });
  assert.equal(live.turnId, 'current');
  assert.deepEqual(live.deltas, {});
  assert.deepEqual(approvals, []);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].revision, undefined);
});

test('readonly thread ignores stale snapshots during catch-up and accepts its baseline again after loss', async t => {
  const root = await mount(t);
  const requests = [], snapshots = [];
  let publish, state;
  const service = { subscribe(_topic, listener) { publish = listener; return () => {}; } };
  const client = { catchupThread: (params, signal) => new Promise(resolve => requests.push({ params, signal, resolve })) };
  const snapshot = { streamId: 'fixture', seq: 1, thread: { id: 'chat' }, turnIds: [],
    observation: { state: 'running' } };
  function Harness() {
    state = useSharedThread({ client, service, topic: 'codex.thread.chat', threadId: 'chat',
      onSnapshot: result => snapshots.push(result.thread.id) });
    return null;
  }
  const emit = (event, data) => act(async () => publish(event, data));
  await act(async () => root.render(React.createElement(Harness)));
  await emit('thread', snapshot);
  const patch = { streamId: 'fixture', seq: 3, observation: { state: 'idle' } };
  await emit('thread-update', patch);
  assert.deepEqual(requests[0].params, { threadId: 'chat', streamId: 'fixture', since: 1 });
  await emit('thread', snapshot);
  await emit('thread-update', patch);
  assert.equal(requests[0].signal.aborted, false);
  assert.equal(requests.length, 1);
  await act(async () => requests[0].resolve({ patches: [{ streamId: 'fixture', seq: 2 }] }));
  assert.equal(state.observation.state, 'idle');
  await emit('thread', snapshot);
  assert.equal(state.observation.state, 'idle');
  await emit('lost', {});
  assert.equal(state.observation, null);
  await emit('thread', { ...snapshot, ...patch });
  assert.equal(state.observation.state, 'idle');
  assert.deepEqual(snapshots, ['chat', 'chat', 'chat']);
  assert.equal(requests.length, 1);
});
