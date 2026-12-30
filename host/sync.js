import { stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { badRequest, mapThread } from './helpers.js';
import { readTurnPage } from './turn-history.js';
import { transcriptTurn } from './turn-items.js';

const TARGET_PAGE_BYTES = 6 * 1024 * 1024;

function fittingTurnCount(turns) {
  let bytes = 0;
  for (const [index, turn] of turns.entries()) {
    bytes += Buffer.byteLength(JSON.stringify(turn)) + 1;
    if (bytes > TARGET_PAGE_BYTES) return Math.max(2, index);
  }
  return turns.length;
}

export function createThreadSync(runtime, hub, observer, localActivity) {
  const pending = new Map();
  const snapshots = new Map();

  async function load(threadId, limit, view, key) {
    let reader = runtime;
    let { thread, readState } = await runtime.request('thread/read', { threadId, includeTurns: false });
    if (!thread) throw badRequest('线程不存在');
    let source = runtime.isOwned(threadId) ? 'panel' : 'history';
    if (source === 'history' && observer) {
      try {
        const shared = await observer.request('thread/read', { threadId, includeTurns: false });
        if (['active', 'idle', 'systemError'].includes(shared.thread?.status?.type)) {
          thread = shared.thread; readState = shared.readState ?? readState; reader = observer; source = 'shared';
        }
      } catch { /* Keep the history projection; it is not a runtime verdict. */ }
    }
    const state = hub.threadState(threadId);
    const verified = source !== 'history';
    const running = verified && (thread.status?.type === 'active' || source === 'panel' && state.running === true);
    // A changed rollout invalidates the stored-history projection. Loaded shared
    // threads can change in memory before disk flush, so always read their tail.
    const file = thread.path ? await stat(thread.path).catch(() => null) : null;
    const stamp = file ? `${file.dev}:${file.ino}:${file.size}:${file.mtimeMs}` : null;
    const old = snapshots.get(key);
    let page;
    if (source === 'history' && stamp && old?.stamp === stamp && old.history) page = old.page;
    else {
      const project = view === 'transcript' ? transcriptTurn : undefined;
      const params = { threadId, limit, itemsView: 'full', sortDirection: 'desc' };
      page = await readTurnPage(reader, params, 30_000, project);
      if (page.data?.length > 2) {
        const count = fittingTurnCount(page.data);
        // Ask for the cursor at the adjusted page boundary without rereading a series of smaller pages.
        if (count < page.data.length) page = await readTurnPage(reader, { ...params, limit: count }, 30_000, project);
      }
    }
    const activeTurn = !verified && await localActivity?.inspect(thread);
    const latest = page.data?.[0];
    const uncertain = ['interrupted', 'inProgress', 'unknown'].includes(latest?.status);
    const onDisk = Boolean(activeTurn);
    const matchingTurn = onDisk && activeTurn.turnId === latest?.id;
    const observation = { source: onDisk ? 'local' : source, verified: verified || onDisk,
      state: running || onDisk ? 'running' : !verified ? 'unknown' : thread.status?.type === 'systemError' ? 'error' : 'idle',
      activeFlags: thread.status?.activeFlags ?? [], checkedAt: Date.now() };
    const turns = (page.data ?? []).map((turn, index) => !verified && index === 0 && (matchingTurn || uncertain)
      ? { ...turn, recordedStatus: turn.status, status: matchingTurn ? 'inProgress' : 'unknown', statusAuthoritative: false }
      : { ...turn, statusAuthoritative: verified || turn.status !== 'interrupted' });
    const revision = createHash('sha256').update(JSON.stringify({ turns, state: observation.state, source: observation.source, activeFlags: observation.activeFlags })).digest('hex');
    const result = { thread: { ...mapThread(thread), readState: readState ?? null }, turns, observation, revision, stamp, history: source === 'history', page, path: thread.path };
    snapshots.delete(key); snapshots.set(key, result);
    while (snapshots.size > 8) snapshots.delete(snapshots.keys().next().value);
    return result;
  }

  function read(threadId, limit, view = 'full') {
    const key = JSON.stringify([threadId, limit, view]);
    if (!pending.has(key)) pending.set(key, load(threadId, limit, view, key).finally(() => pending.delete(key)));
    return pending.get(key);
  }
  async function sync(payload) {
    const threadId = String(payload.threadId ?? '');
    if (!threadId) throw badRequest('缺少 threadId');
    const { thread, turns, observation, revision } = await read(threadId, 2, payload.view === 'transcript' ? 'transcript' : 'full');
    const unchanged = payload.revision === revision;
    return { thread, turns: unchanged ? undefined : turns, observation, revision, unchanged };
  }
  sync.read = read;
  return sync;
}
