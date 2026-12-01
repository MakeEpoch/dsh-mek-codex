const HEARTBEAT_MS = 15_000;
const MAX_QUEUED_BYTES = 4 * 1024 * 1024;
const HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-store, no-transform',
  'x-accel-buffering': 'no',
};

export function subscribeEventBatches(hub, eventBatch, send) {
  let pending = [], closed = false;
  const unsubscribe = hub.subscribe(event => {
    if (!pending.length) {
      // App-server notification handling commits send status before publishing.
      globalThis.queueMicrotask(() => {
        if (closed) return;
        const events = pending;
        pending = [];
        send(eventBatch(events));
      });
    }
    pending.push(event);
  });
  return () => {
    closed = true;
    pending = [];
    unsubscribe();
  };
}

export function createEventStream(hub, eventBatch, subscribeActivity) {
  const encoder = new globalThis.TextEncoder();
  const heartbeat = encoder.encode(': keepalive\n\n');
  const connections = new Set();

  function fetch(request) {
    const query = new URL(request.url).searchParams;
    const since = Number(query.get('since'));
    const streamId = query.get('streamId');
    const reset = Boolean(streamId && streamId !== hub.streamId) || since > hub.lastSeq
      || (since > 0 && since < hub.evictedThrough);
    const cursor = !reset && Number.isSafeInteger(since) && since >= 0 ? since : 0;
    let controller, unsubscribe, stopActivity, timer, closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      unsubscribe?.();
      stopActivity?.();
      connections.delete(close);
      request.signal.removeEventListener('abort', close);
      try { controller.close(); } catch { /* already cancelled */ }
    };
    const write = (chunk) => {
      if (closed) return;
      if (controller.desiredSize <= 0) { close(); return; }
      controller.enqueue(chunk);
    };
    const send = batch => write(encoder.encode(`id: ${batch.lastSeq}\ndata: ${JSON.stringify(batch)}\n\n`));
    const stream = new globalThis.ReadableStream({
      start(streamController) {
        controller = streamController;
        if (request.signal.aborted) { close(); return; }
        connections.add(close);
        request.signal.addEventListener('abort', close, { once: true });
        send({ ...eventBatch(hub.eventsSince(cursor), true), reset });
        if (!closed) {
          unsubscribe = subscribeEventBatches(hub, eventBatch, send);
          stopActivity = subscribeActivity?.();
          timer = setInterval(() => write(heartbeat), HEARTBEAT_MS);
          timer.unref?.();
        }
      },
      cancel: close,
    }, { highWaterMark: MAX_QUEUED_BYTES, size: chunk => chunk.byteLength });
    return new Response(stream, { headers: HEADERS });
  }

  return { fetch, close: () => { for (const close of connections) close(); } };
}
