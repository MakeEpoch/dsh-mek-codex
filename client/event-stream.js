import { CODEX_EVENTS_TOPIC, ENDPOINT } from '../shared/identity.js';

const CONNECT_TIMEOUT_MS = 5000;
const IDLE_TIMEOUT_MS = 45_000;
const MAX_PENDING_BATCHES = 128;

export function followSharedEvents(service, load, getCursor, onBatch) {
  let recovery, retry, delay = 500, queued = [], overflow = false, ready = false;

  function clear() {
    ready = false;
    recovery?.abort();
    recovery = undefined;
    clearTimeout(retry);
    queued = [];
    overflow = false;
  }

  function deliver(batch) {
    const cursor = getCursor();
    if (batch.streamId !== cursor.streamId || batch.lastSeq > cursor.since) onBatch(batch);
  }

  async function recover() {
    const request = new AbortController();
    recovery = request;
    try {
      const baseline = await load({ ...getCursor(), timeoutMs: 0 }, request.signal);
      if (request.signal.aborted) return;
      onBatch(baseline);
      delay = 500;
      if (overflow) {
        overflow = false;
        queued = [];
        void recover();
        return;
      }
      const batches = queued;
      queued = [];
      recovery = undefined;
      for (const batch of batches) deliver(batch);
    } catch {
      if (request.signal.aborted) return;
      retry = setTimeout(recover, delay);
      delay = Math.min(5000, delay * 2);
    }
  }

  const unsubscribe = service.subscribe(CODEX_EVENTS_TOPIC, (event, batch) => {
    if (event === 'ready') {
      // The shared client can replay readiness locally and from its leader.
      // Only a lost subscription requires a new recovery.
      if (ready) return;
      ready = true;
      delay = 500;
      // A late tab receives the cached readiness marker. Its own cursor still
      // needs the events the existing shared connection has already delivered.
      void recover();
    } else if (event === 'lost') {
      clear();
    } else if (event === 'batch' && ready) {
      if (!recovery) deliver(batch);
      else if (queued.length < MAX_PENDING_BATCHES && !overflow) queued.push(batch);
      else {
        queued = [];
        overflow = true;
      }
    }
  });
  return () => { clear(); unsubscribe(); };
}

// This endpoint emits one JSON data line per frame, with periodic SSE comments.
export async function readEventStream(cursor, onBatch, signal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) return;
  signal.addEventListener('abort', abort, { once: true });
  let timer = setTimeout(abort, CONNECT_TIMEOUT_MS), reader;
  const armTimeout = () => {
    clearTimeout(timer);
    timer = setTimeout(abort, IDLE_TIMEOUT_MS);
  };
  try {
    const query = new URLSearchParams({ since: String(cursor.since) });
    if (cursor.streamId) query.set('streamId', cursor.streamId);
    const response = await globalThis.fetch(`api/${ENDPOINT}/events?${query}`, {
      cache: 'no-store', signal: controller.signal, headers: { accept: 'text/event-stream' },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(new Error(`事件流 HTTP ${response.status}`), { code: [404, 405, 501].includes(response.status) ? 'no-event-stream' : 'event-stream-http' });
    }
    if (!response.body || !/^text\/event-stream\b/i.test(response.headers.get('content-type') ?? '')) {
      await response.body?.cancel();
      throw Object.assign(new Error('服务器未返回 SSE 事件流'), { code: 'no-event-stream' });
    }
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', data;
    for (;;) {
      const { value, done } = await reader.read();
      if (done || controller.signal.aborted) break;
      armTimeout();
      buffer += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trimEnd();
        buffer = buffer.slice(newline + 1);
        if (line.startsWith('data: ')) data = line.slice(6);
        if (!line && data !== undefined) {
          onBatch(JSON.parse(data));
          data = undefined;
        }
      }
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    if (reader) {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}
