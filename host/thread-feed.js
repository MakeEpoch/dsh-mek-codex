import { randomUUID } from 'node:crypto';
import { watch } from 'node:fs';
import { basename, dirname, isAbsolute } from 'node:path';
import { THREAD_INITIAL_PAGE_SIZE, THREAD_WINDOW_TURN_BATCH } from '../shared/thread-events.js';
import { windowSnapshot } from './thread-window.js';

function project(result, projectThread) {
  const { thread, page, observation } = result;
  const turns = result.turns.filter(turn => turn?.id);
  const { checkedAt: _checkedAt, ...status } = observation;
  return {
    thread: { ...projectThread(thread), turnCount: turns.length, turnCountTruncated: Boolean(page.nextCursor) },
    observation: status,
    nextCursor: page.nextCursor ?? null,
    turnIds: turns.map(turn => turn.id),
    ...Object.fromEntries(turns.map(turn => ['turn:' + turn.id, turn])),
  };
}

function createPublication(makeSnapshot, removalLimit) {
  const id = randomUUID();
  const subscribers = new Set();
  let snapshot, seq = 0;
  let patches = [], removed = 0;

  function publish(result) {
    if (!subscribers.size) return;
    const value = makeSnapshot(result);
    const changed = Object.fromEntries(Object.entries(value)
      .filter(([key, data]) => JSON.stringify(data) !== JSON.stringify(snapshot?.[key])));
    for (const key of Object.keys(snapshot ?? {})) {
      if ((key.startsWith('turn:') || key.startsWith('item:')) && !Object.hasOwn(value, key)) {
        changed[key] = null;
        removed++;
      }
    }
    if (snapshot && !Object.keys(changed).length) return;
    seq++;
    const replace = !snapshot || removed >= removalLimit;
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

  return {
    subscribers,
    publish,
    add(output, result) {
      subscribers.add(output);
      if (snapshot && subscribers.size > 1) output.snapshot('thread', snapshot);
      else if (result) {
        // This projection may have had no listeners while another projection kept reading.
        snapshot = undefined;
        publish(result);
      }
    },
    recover({ streamId, since }) {
      if (!snapshot) return {};
      const missed = patches.filter(patch => patch.seq > since);
      if (streamId === id && (since === snapshot.seq || missed[0]?.seq === since + 1)) return { patches: missed };
      return { snapshot };
    },
  };
}

export function createThreadFeed(read, hub, observer, projectThread = thread => thread) {
  const active = new Map();

  function observe(threadId) {
    const publications = {
      full: createPublication(result => project(result, projectThread), THREAD_INITIAL_PAGE_SIZE),
      window: createPublication(result => windowSnapshot(result, projectThread), 120),
    };
    let latest, limit, watcher, watched, timer, due, running = false, again = false, stopped = false;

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

    async function update() {
      running = true;
      let interval = 3000;
      try {
        const requested = publications.full.subscribers.size ? THREAD_INITIAL_PAGE_SIZE : THREAD_WINDOW_TURN_BATCH;
        const result = await read(threadId, requested, 'transcript');
        if (stopped) return;
        watchFile(result.path);
        latest = result;
        limit = requested;
        for (const publication of Object.values(publications)) publication.publish(result);
        interval = result.observation.source === 'history' && watcher ? 15_000 : 3000;
      } catch (error) {
        for (const publication of Object.values(publications)) {
          for (const send of publication.subscribers) send.emit('thread-error', { message: String(error?.message ?? error) });
        }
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
      publications,
      latest: () => latest,
      add(view, output) {
        publications[view].add(output, latest);
        if (view === 'full' && limit === THREAD_WINDOW_TURN_BATCH) schedule(0);
      },
      close() {
        stopped = true;
        for (const publication of Object.values(publications)) publication.subscribers.clear();
        clearTimeout(timer);
        watcher?.close();
        stopHost();
        stopObserver?.();
      },
    };
  }

  return {
    follow(threadId, output, view = 'full') {
      if (!active.has(threadId)) active.set(threadId, observe(threadId));
      const entry = active.get(threadId);
      const publication = entry.publications[view];
      entry.add(view, output);
      return () => {
        if (publication.subscribers.delete(output) && !Object.values(entry.publications).some(value => value.subscribers.size)) {
          entry.close();
          active.delete(threadId);
        }
      };
    },
    latest: threadId => active.get(threadId)?.latest(),
    recover: payload => active.get(payload.threadId)?.publications[payload.view === 'window' ? 'window' : 'full'].recover(payload) ?? {},
    close() {
      for (const entry of active.values()) entry.close();
      active.clear();
    },
  };
}
