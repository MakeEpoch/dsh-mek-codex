import { randomUUID } from 'node:crypto';
import { watch } from 'node:fs';
import { basename, dirname, isAbsolute } from 'node:path';
import { THREAD_PAGE_SIZE } from '../shared/thread-events.js';

function project(result) {
  const { thread, page, observation } = result;
  const turns = result.turns.filter(turn => turn?.id);
  const { checkedAt: _checkedAt, ...status } = observation;
  return {
    thread: { ...thread, turnCount: turns.length, turnCountTruncated: Boolean(page.nextCursor) },
    observation: status,
    nextCursor: page.nextCursor ?? null,
    turnIds: turns.map(turn => turn.id),
    ...Object.fromEntries(turns.map(turn => ['turn:' + turn.id, turn])),
  };
}

export function createThreadFeed(read, hub, observer) {
  const active = new Map();

  function observe(threadId) {
    const id = randomUUID(), subscribers = new Set();
    let snapshot, watcher, watched, timer, due, running = false, again = false, stopped = false;
    let patches = [], removed = 0;

    function schedule(ms) {
      if (stopped) return;
      if (running) { again = true; return; }
      const at = Date.now() + ms;
      if (timer && due <= at) return;
      clearTimeout(timer);
      due = at;
      timer = setTimeout(() => { timer = undefined; void update(); }, ms);
      timer.unref?.();
    }

    function watchFile(path) {
      if (path === watched) return;
      watcher?.close();
      watcher = undefined;
      watched = path;
      if (typeof path !== 'string' || !isAbsolute(path)) return;
      try {
        const current = watch(dirname(path), { persistent: false }, (_event, name) => {
          if (!name || name === basename(path)) schedule(120);
        });
        watcher = current;
        current.on('error', () => {
          current.close();
          if (watcher === current) { watcher = undefined; watched = undefined; schedule(500); }
        });
      } catch { watched = undefined; }
    }

    function publish(value) {
      const seq = (snapshot?.seq ?? 0) + 1;
      const changed = Object.fromEntries(Object.entries(value)
        .filter(([key, data]) => JSON.stringify(data) !== JSON.stringify(snapshot?.[key])));
      for (const turnId of snapshot?.turnIds ?? []) if (!Object.hasOwn(value, 'turn:' + turnId)) {
        changed['turn:' + turnId] = null;
        removed++;
      }
      if (snapshot && !Object.keys(changed).length) return;
      const replace = !snapshot || removed >= THREAD_PAGE_SIZE;
      snapshot = { ...value, streamId: id, seq };
      if (replace) {
        removed = 0;
        patches = [];
        for (const send of subscribers) send.snapshot('thread', snapshot);
      } else {
        const patch = { ...changed, streamId: id, seq };
        if (Buffer.byteLength(JSON.stringify(patch)) > 1024 * 1024) patches = [];
        else patches = [...patches.slice(-7), patch];
        for (const send of subscribers) send.patch('thread', 'thread-update', patch);
      }
    }

    async function update() {
      running = true;
      let interval = 3000;
      try {
        const result = await read(threadId, THREAD_PAGE_SIZE);
        if (stopped) return;
        watchFile(result.path);
        publish(project(result));
        interval = result.observation.source === 'history' && watcher ? 15_000 : 3000;
      } catch (error) {
        for (const send of subscribers) send.emit('thread-error', { message: String(error?.message ?? error) });
      } finally {
        running = false;
        const delay = again ? 120 : interval;
        again = false;
        schedule(delay);
      }
    }

    const wake = (method, params) => {
      if (method === 'runtime/changed' || params?.threadId === threadId) schedule(120);
    };
    const stopHost = hub.subscribe(event => wake(event.method, event.params));
    const stopObserver = observer?.subscribe(wake);
    schedule(0);
    return {
      subscribers,
      add(output) {
        subscribers.add(output);
        if (snapshot) output.snapshot('thread', snapshot);
      },
      recover({ streamId, since }) {
        if (!snapshot) return {};
        const missed = patches.filter(patch => patch.seq > since);
        if (streamId === id && (since === snapshot.seq || missed[0]?.seq === since + 1)) return { patches: missed };
        return { snapshot };
      },
      close() {
        stopped = true;
        subscribers.clear();
        clearTimeout(timer);
        watcher?.close();
        stopHost();
        stopObserver?.();
      },
    };
  }

  return {
    follow(threadId, output) {
      if (!active.has(threadId)) active.set(threadId, observe(threadId));
      const entry = active.get(threadId);
      entry.add(output);
      return () => {
        if (entry.subscribers.delete(output) && !entry.subscribers.size) {
          entry.close();
          active.delete(threadId);
        }
      };
    },
    recover: payload => active.get(payload.threadId)?.recover(payload) ?? {},
    close() {
      for (const entry of active.values()) entry.close();
      active.clear();
    },
  };
}
