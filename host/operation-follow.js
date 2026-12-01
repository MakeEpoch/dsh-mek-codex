import { badRequest } from './helpers.js';

const terminal = new Set(['completed', 'failed', 'interrupted']);
const progressLength = 240;
const progressInterval = 5_000;

function itemProgress(item) {
  if (item?.type !== 'agentMessage' || typeof item.text !== 'string') return undefined;
  const text = item.text.trim();
  const tail = Array.from(text.slice(-progressLength * 4).replace(/^[\udc00-\udfff]/, '').replace(/\s+/g, ' ').trim());
  if (!tail.length) return undefined;
  return tail.length > progressLength || text.length > progressLength * 4
    ? '…' + tail.slice(1 - progressLength).join('')
    : tail.join('');
}

function turnProgress(turn) {
  if (!Array.isArray(turn?.items)) return undefined;
  return itemProgress(turn.items.findLast(item => item?.type === 'agentMessage' && typeof item.text === 'string' && item.text.trim()));
}

export function createOperationFollow({ threadFeed, hub, approvals, runtime }) {
  return function follow({ threadId } = {}, listener) {
    if (typeof threadId !== 'string' || !threadId.trim() || threadId.length > 160) throw badRequest('缺少有效的会话 ID');
    if (typeof listener !== 'function') throw badRequest('缺少会话进度接收函数');

    let snapshot, previous, precedingTurnId, publishedAt = 0, stopped = false, snapshotAvailable = true;
    const initial = runtime.isOwned(threadId) ? hub.threadState(threadId) : null;
    let live = initial?.running && initial.turnId ? { turnId: initial.turnId, state: 'running' } : null;

    function publish(turnId, state, progress) {
      const sameState = previous && previous.turnId === turnId && previous.state === state;
      const now = Date.now();
      if (sameState && (previous.progress === progress || (previous.progress && now - publishedAt < progressInterval))) return;
      const value = { threadId, turnId, state, ...(progress ? { progress } : {}) };
      previous = value;
      publishedAt = now;
      // A consumer can release before the notification microtask runs.
      void Promise.resolve().then(() => { if (!stopped) return listener({ ...value }); }).catch(() => {});
    }

    function panelApproval(turnId) {
      return approvals.snapshot().some(request => request.threadId === threadId && (!request.turnId || request.turnId === turnId));
    }

    function project() {
      const current = snapshotAvailable ? snapshot : undefined;
      const observation = current?.observation;
      const owned = runtime.isOwned(threadId);
      if (live && owned) {
        const turn = current?.['turn:' + live.turnId];
        if (live.state === 'running' && observation?.source === 'panel' && terminal.has(turn?.status) && turn.statusAuthoritative !== false) {
          live = { turnId: turn.id, state: turn.status, progress: turnProgress(turn) };
        }
        if (live.state === 'running' && panelApproval(live.turnId)) {
          publish(live.turnId, 'waiting-approval', live.progress ?? turnProgress(turn));
        } else {
          const progress = live.progress ?? (!terminal.has(live.state) || turn?.status === live.state ? turnProgress(turn) : undefined);
          publish(live.turnId, live.state, progress);
        }
        return;
      }

      if (observation?.source === 'panel' && !owned) return publish(null, 'unknown');
      const turn = current?.['turn:' + current.turnIds?.[0]];
      if (observation?.verified && observation.state === 'running') {
        // A fresh running observation can arrive before the corresponding turn has
        // reached history. Do not attach the preceding turn's text or identity.
        const active = turn?.status === 'inProgress' ? turn : null;
        const turnId = active?.id ?? null;
        if (!active && terminal.has(turn?.status)) precedingTurnId = turn.id;
        const waiting = owned ? panelApproval(turnId) : observation.activeFlags?.includes('waitingOnApproval');
        publish(turnId, waiting ? 'waiting-approval' : 'running', turnProgress(active));
      } else if (terminal.has(turn?.status) && turn.statusAuthoritative !== false && turn.id !== precedingTurnId) {
        publish(turn.id, turn.status, turnProgress(turn));
      } else {
        publish(null, observation?.verified && observation.state === 'idle' ? 'idle' : 'unknown');
      }
    }

    const stopEvents = hub.subscribe(({ method, params }) => {
      if (method === 'observer/disconnected' && snapshot?.observation?.source === 'shared' && !runtime.isOwned(threadId)) {
        snapshotAvailable = false;
        publish(null, 'unknown');
        return;
      }
      if (method === 'runtime/changed' || (method === 'presence/changed' && params.threadId === threadId)) {
        if (!runtime.isOwned(threadId) && (live || snapshot?.observation?.source === 'panel')) {
          live = null;
          snapshotAvailable = false;
          publish(null, 'unknown');
        }
        return;
      }
      if (params.threadId !== threadId || !runtime.isOwned(threadId)) return;
      if (method === 'turn/started' && params.turn?.id) {
        live = { turnId: params.turn.id, state: 'running' };
      } else if (method === 'turn/completed' && params.turn?.id && terminal.has(params.turn.status)) {
        if (live?.turnId && live.turnId !== params.turn.id) return;
        live = { turnId: params.turn.id, state: params.turn.status, progress: turnProgress(params.turn) };
      } else if (method === 'item/completed' && live?.state === 'running' && live.turnId === params.turnId) {
        const progress = itemProgress(params.item);
        if (!progress) return;
        live.progress = progress;
      } else if (method !== 'approval/requested' && method !== 'approval/resolved') {
        return;
      }
      project();
    });

    if (live) project();
    let stopFeed;
    try {
      stopFeed = threadFeed.follow(threadId, {
        snapshot(event, value) {
          if (event !== 'thread') return;
          snapshot = value;
          snapshotAvailable = true;
          project();
        },
        patch(base, event, value) {
          if (base !== 'thread' || event !== 'thread-update' || !snapshot) return;
          snapshot = { ...snapshot, ...value };
          snapshotAvailable = true;
          project();
        },
        emit(event) {
          if (event === 'thread-error' && !previous) publish(null, 'unknown');
        },
      });
    } catch (error) {
      stopped = true;
      stopEvents();
      throw error;
    }

    return () => {
      if (stopped) return;
      stopped = true;
      stopEvents();
      stopFeed();
    };
  };
}
