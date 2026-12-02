import { spawn } from 'node:child_process';
import { open, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const THREAD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_TRACKED = 300;
const CHECK_INTERVAL_MS = 3000;
const READ_BLOCK = 64 * 1024;

function turnBoundary(bytes) {
  if (!bytes.includes('"task_started"') && !bytes.includes('"task_complete"') && !bytes.includes('"turn_aborted"')) return undefined;
  try {
    const event = JSON.parse(bytes.toString('utf8'));
    if (event?.type !== 'event_msg') return undefined;
    const { type, turn_id: turnId } = event.payload ?? {};
    if (type === 'task_complete' || type === 'turn_aborted') return null;
    const startedAt = Date.parse(event.timestamp);
    if (type === 'task_started' && THREAD_ID.test(turnId) && Number.isFinite(startedAt)) return { turnId, startedAt };
  } catch { /* Ignore malformed records. */ }
}

async function latestBoundary(file, start, size) {
  const buffer = Buffer.alloc(READ_BLOCK);
  let completeOffset, fragments = [];
  for (let end = size; end > start;) {
    const offset = Math.max(start, end - READ_BLOCK);
    const { bytesRead } = await file.read(buffer, 0, end - offset, offset);
    if (bytesRead !== end - offset) throw new Error('Rollout changed during read');
    const chunk = buffer.subarray(0, bytesRead);
    let lineEnd = chunk.length;
    for (let i = chunk.lastIndexOf(10); i >= 0; i = i ? chunk.lastIndexOf(10, i - 1) : -1) {
      if (completeOffset === undefined) {
        completeOffset = offset + i + 1;
      } else {
        const head = chunk.subarray(i + 1, lineEnd);
        if (fragments.length) fragments.push(head);
        const boundary = turnBoundary(fragments.length ? Buffer.concat(fragments.reverse()) : head);
        if (boundary !== undefined) return { completeOffset, boundary };
      }
      lineEnd = i;
      fragments = [];
    }
    if (completeOffset !== undefined && lineEnd) fragments.push(Buffer.from(chunk.subarray(0, lineEnd)));
    end = offset;
  }
  return { completeOffset: completeOffset ?? start,
    boundary: fragments.length ? turnBoundary(Buffer.concat(fragments.reverse())) : undefined };
}

async function writerHolds(lockPath, startedAt) {
  const file = await open(lockPath, 'r');
  try {
    // A new writer must never make an older, abandoned turn look active.
    if (Math.floor((await file.stat()).mtimeMs) > startedAt) return false;
    return await new Promise(resolve => {
      // Use an existing read-only descriptor. A nonblocking shared probe
      // detects Codex's exclusive flock without creating or changing the file.
      const child = spawn('flock', ['--shared', '--nonblock', '--conflict-exit-code', '73', '3'],
        { stdio: ['ignore', 'ignore', 'ignore', file.fd], timeout: 1000 });
      child.once('error', () => resolve(false));
      child.once('exit', code => resolve(code === 73));
    });
  } finally {
    await file.close();
  }
}

export function createLocalActivity(hub, codexHome = process.env.CODEX_HOME || join(homedir(), '.codex')) {
  const tracked = new Map(), cache = new Map(), pending = new Map();
  let activity = {}, timer, checking = false, dirty = false, subscribers = 0;

  function inspect({ id, path } = {}) {
    if (process.platform !== 'linux' || !THREAD_ID.test(id) || typeof path !== 'string' || !isAbsolute(path)) return Promise.resolve(null);
    if (pending.get(id)?.path === path) return pending.get(id).task;
    const lockPath = join(codexHome, 'thread-writer-locks', id + '.lock');
    const task = (async () => {
      await stat(lockPath);
      const file = await open(path, 'r');
      let next;
      try {
        const info = await file.stat();
        if (!info.isFile()) return null;
        const { dev, ino, size, mtimeMs } = info;
        const previous = cache.get(id);
        const sameFile = previous?.path === path && previous.dev === dev && previous.ino === ino;
        if (sameFile && previous.size === size && previous.mtimeMs === mtimeMs) {
          next = previous;
        } else {
          // Codex appends to the rollout. Keep the last complete line so a split write can be read next time.
          const appended = sameFile && previous.size < size;
          const { completeOffset, boundary } = await latestBoundary(file, appended ? previous.completeOffset : 0, size);
          const turn = boundary === undefined && appended ? previous.turn : boundary;
          next = { path, dev, ino, size, mtimeMs, completeOffset, turn };
        }
      } finally {
        await file.close();
      }
      cache.delete(id);
      cache.set(id, next);
      if (cache.size > MAX_TRACKED) cache.delete(cache.keys().next().value);
      const { turn } = next;
      return turn && await writerHolds(lockPath, turn.startedAt) ? turn : null;
    })().catch(() => null).finally(() => {
      if (pending.get(id)?.task === task) pending.delete(id);
    });
    pending.set(id, { path, task });
    return task;
  }

  function schedule(delay) {
    if (!subscribers || !tracked.size) return;
    if (checking) { if (delay === 0) dirty = true; return; }
    clearTimeout(timer);
    timer = setTimeout(check, delay);
    timer.unref?.();
  }

  async function check() {
    checking = true;
    try {
      const entries = [...tracked.values()], next = {};
      for (let offset = 0; offset < entries.length && subscribers; offset += 16) {
        const batch = entries.slice(offset, offset + 16);
        const results = await Promise.all(batch.map(inspect));
        for (const [index, turn] of results.entries()) {
          if (turn) next[batch[index].id] = Math.floor(turn.startedAt / 1000);
        }
      }
      if (subscribers && JSON.stringify(next) !== JSON.stringify(activity)) {
        activity = next;
        hub.push('observer/localActivity');
      }
    } finally {
      checking = false;
      const delay = dirty ? 0 : CHECK_INTERVAL_MS;
      dirty = false;
      schedule(delay);
    }
  }

  return {
    inspect,
    track(threads) {
      if (process.platform !== 'linux') return;
      let changed = false;
      for (const { id, path } of threads) {
        if (!THREAD_ID.test(id) || !path || tracked.get(id)?.path === path) continue;
        tracked.set(id, { id, path });
        changed = true;
      }
      while (tracked.size > MAX_TRACKED) tracked.delete(tracked.keys().next().value);
      if (changed) schedule(0);
    },
    snapshot: () => activity,
    subscribe() {
      subscribers++;
      if (subscribers === 1) schedule(0);
      return () => {
        if (--subscribers) return;
        clearTimeout(timer);
      };
    },
  };
}
