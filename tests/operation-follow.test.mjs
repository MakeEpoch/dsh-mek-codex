import assert from 'node:assert/strict';
import test from 'node:test';
import { EventHub } from '../host/events.js';
import { createOperationFollow } from '../host/operation-follow.js';

const message = text => ({ type: 'agentMessage', text });
const turn = (id, status, ...items) => ({ id, status, statusAuthoritative: true, items });
const frame = (source, state, item, activeFlags = []) => ({
  observation: { source, state, activeFlags, verified: source !== 'history' },
  turnIds: item ? [item.id] : [],
  ...(item ? { ['turn:' + item.id]: item } : {}),
});

function fixture() {
  const hub = new EventHub();
  const events = [];
  let owned = false, output, stops = 0, pending = [];
  const threadFeed = { follow(id, sink) {
    assert.equal(id, 'thread');
    output = sink;
    return () => { stops += 1; };
  } };
  const follow = createOperationFollow({ threadFeed, hub, approvals: { snapshot: () => pending }, runtime: { isOwned: () => owned } });
  return {
    hub, events, subscribe: () => follow({ threadId: 'thread' }, event => events.push(event)), stops: () => stops,
    own: value => { owned = value; }, approvals: values => { pending = values; },
    snapshot: value => output.snapshot('thread', value),
    patch: value => output.patch('thread', 'thread-update', value),
    emit: name => output.emit(name, { message: 'private transport error' }),
  };
}

test('follows a shared thread with an old terminal baseline and normalized subsequent progress', async () => {
  const f = fixture();
  const stop = f.subscribe();
  f.snapshot(frame('history', 'unknown', turn('old', 'completed', message('Earlier result'))));
  f.snapshot(frame('shared', 'running', turn('live', 'inProgress',
    { type: 'reasoning', text: 'private reasoning' }, message('正在核对\n 字段'), { type: 'commandExecution', command: 'private command' })));
  f.patch({ observation: { source: 'shared', state: 'running', verified: true, activeFlags: ['waitingOnApproval'] } });
  f.patch(frame('shared', 'idle', turn('live', 'completed', message('已完成'))));
  await Promise.resolve();
  assert.deepEqual(f.events, [
    { threadId: 'thread', turnId: 'old', state: 'completed', progress: 'Earlier result' },
    { threadId: 'thread', turnId: 'live', state: 'running', progress: '正在核对 字段' },
    { threadId: 'thread', turnId: 'live', state: 'waiting-approval', progress: '正在核对 字段' },
    { threadId: 'thread', turnId: 'live', state: 'completed', progress: '已完成' },
  ]);
  stop();
});

test('uses exact owned turn events and pending approvals while stale history catches up', async () => {
  const f = fixture();
  f.own(true);
  f.hub.push('turn/started', { threadId: 'thread', turn: { id: 'live' } });
  const stop = f.subscribe();
  f.snapshot(frame('panel', 'running', turn('old', 'completed', message('stale'))));
  f.hub.push('item/completed', { threadId: 'other', turnId: 'live', item: message('wrong thread') });
  f.hub.push('item/completed', { threadId: 'thread', turnId: 'old', item: message('wrong turn') });
  f.hub.push('item/completed', { threadId: 'thread', turnId: 'live', item: { type: 'reasoning', text: 'private reasoning' } });
  f.hub.push('item/completed', { threadId: 'thread', turnId: 'live', item: message('🚀'.repeat(350)) });
  f.hub.push('item/completed', { threadId: 'thread', turnId: 'live', item: message('rapid intermediate message') });
  f.approvals([{ threadId: 'thread', turnId: 'live', command: 'private command' }]);
  f.hub.push('approval/requested', { threadId: 'thread', turnId: 'live' });
  f.approvals([]);
  f.hub.push('approval/resolved', { threadId: 'thread' });
  f.hub.push('turn/completed', { threadId: 'thread', turn: turn('old', 'completed', message('wrong completion')) });
  f.hub.push('turn/completed', { threadId: 'thread', turn: turn('live', 'failed', message('操作失败')) });
  f.patch(frame('panel', 'running', turn('live', 'inProgress', message('older snapshot'))));
  await Promise.resolve();
  assert.deepEqual(f.events.map(event => event.state), ['running', 'running', 'running', 'waiting-approval', 'running', 'failed']);
  assert.equal(Array.from(f.events[1].progress).length, 240);
  assert.equal(f.events[2].progress, 'rapid intermediate message');
  assert.equal(f.events[3].progress, 'rapid intermediate message');
  assert.deepEqual(f.events.at(-1), { threadId: 'thread', turnId: 'live', state: 'failed', progress: '操作失败' });
  stop();
});

test('heartbeat patches, partial pages and observation gaps do not replay an unchanged running notice', async () => {
  const f = fixture();
  const stop = f.subscribe();
  const first = turn('live', 'inProgress', message('First phase complete'));
  f.snapshot(frame('shared', 'running', first));
  f.patch({ 'turn:live': { ...first, items: [message('First phase\n complete'), { type: 'commandExecution', command: 'different' }] } });
  f.patch({ 'turn:live': { ...first, itemsView: 'summary', items: [] } });
  f.hub.push('observer/disconnected');
  f.snapshot(frame('shared', 'running', first));
  const second = turn('live', 'inProgress', message('Second phase complete'));
  f.patch({ 'turn:live': second });
  f.patch({ 'turn:live': second });
  f.patch({ 'turn:live': { ...second, items: [] } });
  f.patch({ 'turn:live': second });
  await Promise.resolve();
  assert.deepEqual(f.events, [
    { threadId: 'thread', turnId: 'live', state: 'running', progress: 'First phase complete' },
    { threadId: 'thread', turnId: null, state: 'unknown' },
    { threadId: 'thread', turnId: 'live', state: 'running', progress: 'Second phase complete' },
  ]);
  stop();
});

test('shared approval, input and system blockage each notify once, with real recovery and completion', async () => {
  const f = fixture();
  const stop = f.subscribe();
  const active = turn('live', 'inProgress', message('Checked first stage'));
  f.snapshot(frame('shared', 'running', active));
  f.patch(frame('shared', 'running', active, ['waitingOnApproval']));
  f.patch(frame('local', 'running', active));
  for (const flags of [['waitingOnApproval'], [], ['waitingOnUserInput'], []]) {
    const sample = frame('shared', 'running', active, flags);
    f.patch(sample);
    f.patch(sample);
  }
  f.patch(frame('shared', 'error', active));
  f.patch(frame('shared', 'error', active));
  f.patch(frame('shared', 'running', active));
  const done = frame('shared', 'idle', turn('live', 'completed', message('Work completed')));
  f.patch(done);
  f.patch(done);
  f.patch(frame('shared', 'running', active));
  f.patch(frame('shared', 'running', turn('next', 'inProgress')));
  f.patch(frame('shared', 'running', turn('next', 'inProgress', message('Next turn’s first phase'))));
  await Promise.resolve();
  assert.deepEqual(f.events.map(({ state, reason }) => [state, reason ?? null]), [
    ['running', null], ['waiting-approval', null], ['running', null], ['blocked', 'waiting-input'], ['running', null],
    ['blocked', 'system-error'], ['running', null], ['completed', null], ['running', null], ['running', null],
  ]);
  assert.equal(f.events[7].progress, 'Work completed');
  assert.equal(f.events[8].turnId, 'next');
  f.patch(frame('shared', 'idle', turn('next', 'completed')));
  stop();
  await Promise.resolve();
  assert.equal(f.events.length, 10);
});

test('recovers shared observations from patches and avoids treating stale history as the running turn', async () => {
  const f = fixture();
  const stop = f.subscribe();
  const old = turn('old', 'completed', message('old text'));
  f.snapshot(frame('shared', 'running', old));
  f.hub.push('observer/disconnected');
  f.patch(frame('history', 'unknown', old));
  f.patch(frame('shared', 'running', turn('new', 'inProgress', message('new text'))));
  f.patch(frame('history', 'unknown', { ...turn('new', 'interrupted'), statusAuthoritative: false }));
  await Promise.resolve();
  assert.deepEqual(f.events, [
    { threadId: 'thread', turnId: null, state: 'running' },
    { threadId: 'thread', turnId: null, state: 'unknown' },
    { threadId: 'thread', turnId: 'new', state: 'running', progress: 'new text' },
    { threadId: 'thread', turnId: null, state: 'unknown' },
  ]);
  stop();
});

test('release drops the thread subscription and pending callbacks', async () => {
  const f = fixture();
  const stop = f.subscribe();
  f.emit('thread-error');
  stop();
  stop();
  await Promise.resolve();
  assert.deepEqual(f.events, []);
  assert.equal(f.stops(), 1);
  assert.equal(f.hub.listeners.size, 0);
});
