import test from 'node:test';
import assert from 'node:assert/strict';
import { EventHub } from '../host/events.js';
import { EVENT_BUFFER_MAX_THREADS, EVENT_BUFFER_TERMINAL } from '../host/constants.js';
import { createEventStream } from '../host/event-stream.js';
import { followSharedEvents, readEventStream } from '../client/event-stream.js';

test('shared events recover after the cursor, merge simultaneous batches and cancel stale recovery', async () => {
  let publish, removed = false;
  const service = { subscribe(topic, listener) {
    assert.equal(topic, 'codex.events');
    publish = listener;
    return () => { removed = true; };
  } };
  let cursor = { since: 1, streamId: 'current' };
  const requests = [], delivered = [];
  const stop = followSharedEvents(service, (payload, signal) => new Promise(resolve => {
    requests.push({ payload, signal, resolve });
  }), () => cursor, batch => {
    delivered.push(batch.lastSeq);
    cursor = { since: batch.lastSeq, streamId: batch.streamId };
  });
  const batch = lastSeq => ({ streamId: 'current', lastSeq });
  publish('ready', {});
  assert.deepEqual(requests[0].payload, { since: 1, streamId: 'current', timeoutMs: 0 });
  publish('ready', {});
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, false);
  publish('batch', batch(2));
  publish('batch', batch(3));
  requests[0].resolve(batch(2));
  await Promise.resolve();
  assert.deepEqual(delivered, [2, 3]);
  publish('ready', {});
  assert.equal(requests.length, 1);
  publish('batch', batch(4));
  publish('lost', {});
  publish('batch', batch(5));
  publish('ready', {});
  assert.deepEqual(requests[1].payload, { since: 4, streamId: 'current', timeoutMs: 0 });
  publish('lost', {});
  assert.equal(requests[1].signal.aborted, true);
  requests[1].resolve(batch(5));
  await Promise.resolve();
  assert.deepEqual(delivered, [2, 3, 4]);
  publish('ready', {});
  requests[2].resolve(batch(6));
  await Promise.resolve();
  assert.deepEqual(delivered, [2, 3, 4, 6]);
  stop();
  assert.equal(removed, true);
});

function setup(t) {
  const hub = new EventHub();
  const stream = createEventStream(hub, (events, fullPresence) => ({
    events, fullPresence, lastSeq: hub.lastSeq, streamId: hub.streamId,
  }));
  t.after(() => stream.close());
  return { hub, stream };
}

async function readBatch(reader) {
  const { value, done } = await reader.read();
  assert.equal(done, false);
  return JSON.parse(new TextDecoder().decode(value).split('\n').find(line => line.startsWith('data: ')).slice(6));
}

test('SSE sends a snapshot, coalesces live events, replays the missed suffix and removes closed clients', async t => {
  const { hub, stream } = setup(t);
  const old = hub.push('item/completed', { threadId: 'other', item: { aggregatedOutput: 'previous output' } });
  const abort = new AbortController();
  const response = stream.fetch(new Request('http://local/events', { signal: abort.signal }));
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);
  const reader = response.body.getReader();
  const initial = await readBatch(reader);
  assert.equal(initial.fullPresence, true);
  assert.equal(initial.lastSeq, old.seq);
  assert.deepEqual(initial.events, []);
  const started = hub.push('turn/started', { threadId: 'thread' });
  const delta = hub.push('item/agentMessage/delta', { threadId: 'thread', delta: '你好' });
  assert.deepEqual((await readBatch(reader)).events, [started, delta]);
  abort.abort();
  assert.equal((await reader.read()).done, true);
  assert.equal(hub.listeners.size, 0);

  const completed = hub.push('turn/completed', { threadId: 'thread' });
  const reconnect = stream.fetch(new Request(`http://local/events?since=${delta.seq}&streamId=${initial.streamId}`)).body.getReader();
  const replay = await readBatch(reconnect);
  assert.equal(replay.reset, false);
  assert.deepEqual(replay.events, [completed]);

  const restarted = stream.fetch(new Request('http://local/events?since=1&streamId=previous-host')).body.getReader();
  const reset = await readBatch(restarted);
  assert.equal(reset.reset, true);
  assert.deepEqual(reset.events, []);
  await restarted.cancel();
  stream.close();
  assert.equal((await reconnect.read()).done, true);
  assert.equal(hub.listeners.size, 0);
});

test('event recovery keeps a bounded ordered suffix and replaces unavailable replay with a baseline', () => {
  const hub = new EventHub();
  const a = hub.push('item/started', { threadId: 'a' });
  const b = hub.push('item/started', { threadId: 'b' });
  const delta = hub.push('item/agentMessage/delta', { threadId: 'a' });
  const global = hub.push('runtime/changed');
  assert.deepEqual(hub.recover(0, hub.streamId).events, [a, b, delta, global]);
  assert.deepEqual(hub.recover(a.seq, hub.streamId, 'a').events, [delta, global]);
  assert.deepEqual(hub.recover(hub.lastSeq, hub.streamId), { events: [], reset: false, baseline: false });
  const baseline = { events: [], reset: true, baseline: true };
  const large = hub.push('item/completed', { threadId: 'a', item: { aggregatedOutput: '汉'.repeat(100_000) } });
  assert.deepEqual(hub.recover(global.seq, hub.streamId), baseline);
  for (let index = 0; index < 513; index++) hub.push('small', { threadId: 'b' });
  assert.deepEqual(hub.recover(large.seq, hub.streamId), baseline);
  for (let index = 0; index < 4_000; index++) hub.push('small', { threadId: 'b' });
  assert.deepEqual(hub.recover(a.seq, hub.streamId), baseline);
});

test('completed threads keep a short tail and stale thread buffers are evicted', () => {
  const hub = new EventHub();
  for (let index = 0; index < EVENT_BUFFER_MAX_THREADS + 20; index++) {
    const threadId = `thread-${index}`;
    for (let event = 0; event < 4; event++) hub.push('item/agentMessage/delta', { threadId, delta: String(event) });
    hub.push('turn/completed', { threadId, turn: { id: `turn-${index}`, status: 'completed' } });
  }
  assert.ok(hub.buffers.size <= EVENT_BUFFER_MAX_THREADS + 1);
  for (const [key, buffer] of hub.buffers) {
    if (key !== '(global)') assert.ok(buffer.length <= EVENT_BUFFER_TERMINAL);
  }
});

test('the client decodes split UTF-8 SSE frames, ignores keepalives and resumes with its cursor', async t => {
  const batch = { lastSeq: 8, events: [{ params: { delta: '流式回复' } }] };
  const bytes = new globalThis.TextEncoder().encode(`: keepalive\r\n\r\nid: 8\r\ndata: ${JSON.stringify(batch)}\r\n\r\n`);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'api/dsh-mek-codex/events?since=7&streamId=session');
    assert.equal(options.headers.accept, 'text/event-stream');
    return new Response(new globalThis.ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  });
  const received = [];
  await readEventStream({ since: 7, streamId: 'session' }, value => received.push(value), new AbortController().signal);
  assert.deepEqual(received, [batch]);
});
