import { badRequest } from './helpers.js';

const terminal = new Set(['completed', 'failed', 'interrupted']);
const progressLength = 240;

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

    let snapshot, previous, work, precedingTurnId, stopped = false, snapshotAvailable = true;
    const initial = runtime.isOwned(threadId) ? hub.threadState(threadId) : null;
    let live = initial?.running && initial.turnId ? { turnId: initial.turnId, state: 'running' } : null;

    function publish(turnId, state, progress, reason) {
      const tracksWork = turnId && state !== 'idle' && state !== 'unknown';
      const last = tracksWork ? work : previous;
      if (last?.turnId === turnId) {
        if (tracksWork && terminal.has(last.state)) return;
        // A partial history page or a lost observer may temporarily omit the last message.
        if (tracksWork && !terminal.has(state)) progress ??= last.progress;
        if (last.state === state && last.reason === reason && (state !== 'running' || last.progress === progress)) {
          if (tracksWork && last.progress !== progress) work = { ...last, progress };
          return;
        }
      }
      const value = { threadId, turnId, state, ...(progress ? { progress } : {}), ...(reason ? { reason } : {}) };
      if (tracksWork) work = value;
      previous = value;
      // A consumer can release before the notification microtask runs.
      void Promise.resolve().then(() => { if (!stopped) return listener({ ...value }); }).catch(() => {});
    }

    function panelApproval(turnId) {
      return approvals.snapshot().some(request => request.threadId === threadId && (!request.turnId || request.turnId === turnId));
    }

    function publishActive(turnId, progress, owned, current) {
      const observation = current?.observation;
      const activeFlags = observation?.verified ? observation.activeFlags : undefined;
      if (owned ? panelApproval(turnId) : activeFlags?.includes('waitingOnApproval')) {
        publish(turnId, 'waiting-approval', progress);
      } else if (observation?.verified && (observation.state === 'error' || current.thread?.status === 'systemError')) {
        publish(turnId, 'blocked', progress, 'system-error');
      } else if (activeFlags?.includes('waitingOnUserInput')) {
        publish(turnId, 'blocked', progress, 'waiting-input');
      } else {
        // A rollout writer proves activity but cannot confirm a remote wait ended.
        if (observation?.source === 'local' && work?.turnId === turnId && ['blocked', 'waiting-approval'].includes(work.state)) return;
        publish(turnId, 'running', progress);
      }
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
        if (live.state === 'running') {
          const matchingSnapshot = observation?.source === 'panel' && current.turnIds?.[0] === live.turnId ? current : undefined;
          publishActive(live.turnId, live.progress ?? turnProgress(turn), owned, matchingSnapshot);
        } else {
          publish(live.turnId, live.state, live.progress ?? (turn?.status === live.state ? turnProgress(turn) : undefined));
        }
        return;
      }

      if (observation?.source === 'panel' && !owned) return publish(null, 'unknown');
      const turn = current?.['turn:' + current.turnIds?.[0]];
      const active = turn?.status === 'inProgress' ? turn : null;
      if (observation?.verified && (observation.state === 'running' || observation.state === 'error' && active)) {
        // A fresh running observation can arrive before the corresponding turn has
        // reached history. Do not attach the preceding turn's text or identity.
        const turnId = active?.id ?? null;
        if (!active && terminal.has(turn?.status)) precedingTurnId = turn.id;
        publishActive(turnId, turnProgress(active), owned, current);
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
