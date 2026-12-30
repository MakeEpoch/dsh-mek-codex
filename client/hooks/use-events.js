import { useEffect, useCallback, useRef, useState } from 'react';
import { EVENT_TIMEOUT_MS } from '../constants.js';
import { decisionLabel } from '../helpers.js';
import { appendReasoningDelta } from '../reasoning.js';
import { followSharedEvents } from '../event-stream.js';
import { CODEX_ACCOUNTS_CHANGED } from '../../shared/codex-accounts.js';

export function useEvents({ client, sharedEvents, connected, pushNotice, setLiveByThread, setPresence, setApprovals, onListChanged, onHealth, onExternalActivity, setLocalActivity, onReadState, onTitleChanged, onReset, onAccountsChanged }) {
  const callbacks = useRef(null);
  callbacks.current = { onListChanged, onHealth, onExternalActivity, onReadState, onTitleChanged, onReset, onAccountsChanged };
  const cursor = useRef({ since: 0 });
  const localActivity = useRef({});
  const [source, setSource] = useState(null);
  const applyEvent = useCallback(
    (event, recovered = false) => {
      const { method, params } = event;
      const threadId = params?.threadId ?? null;
      if (method === 'observer/activity' || method === 'observer/disconnected') {
        callbacks.current.onExternalActivity?.(threadId, params?.running, params?.accountId);
        return;
      }
      const setLive = (update) => setLiveByThread(previous => ({ ...previous, [threadId]: { ...(typeof update === 'function' ? update(previous[threadId] ?? {}) : update), updatedAt: Date.now() } }));
      if (method === 'turn/started') {
        setLive(previous => ({
          threadId,
          turnId: params.turn?.id ?? null,
          completedTurnId: previous.completedTurnId,
          status: 'running',
          recovered,
          items: [],
          deltas: {},
          reasoning: {},
          activeReasoningId: null,
          closedReasoningIds: [],
          outputs: {},
          plan: null,
          diff: null,
          diffCount: 0,
          startedAt: Date.now(),
        }));
        setPresence((previous) => ({ ...previous, [threadId]: { ...(previous[threadId] ?? {}), running: previous[threadId]?.owned === true } }));
        return;
      }
      if (method === 'item/agentMessage/delta') {
        setLive((previous) =>
          previous.threadId === threadId
            ? { ...previous, deltas: { ...previous.deltas, [params.itemId]: (previous.deltas[params.itemId] ?? '') + (params.delta ?? '') } }
            : previous,
        );
        return;
      }
      if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
        const field = method === 'item/reasoning/summaryTextDelta' ? 'summary' : 'content';
        setLive((previous) => {
          if (previous.threadId !== threadId || previous.status !== 'running' || previous.closedReasoningIds?.includes(params.itemId)) return previous;
          const closedReasoningIds = [...(previous.closedReasoningIds ?? [])];
          if (previous.activeReasoningId && previous.activeReasoningId !== params.itemId) closedReasoningIds.push(previous.activeReasoningId);
          return { ...previous, activeReasoningId: params.itemId, closedReasoningIds,
            reasoning: { ...previous.reasoning, [params.itemId]: appendReasoningDelta(previous.reasoning[params.itemId], params, field) } };
        });
        return;
      }
      if (method === 'item/commandExecution/outputDelta') {
        setLive((previous) =>
          previous.threadId === threadId
            ? { ...previous, outputs: { ...previous.outputs, [params.itemId]: (previous.outputs[params.itemId] ?? '') + (params.delta ?? '') } }
            : previous,
        );
        return;
      }
      if (method === 'item/started' || method === 'item/completed') {
        const item = params.item;
        if (!item?.id) return;
        setLive((previous) => {
          if (previous.threadId !== threadId) return previous;
          const items = [...(previous.items ?? [])];
          const index = items.findIndex((entry) => entry.id === item.id);
          const closedReasoningIds = new Set(previous.closedReasoningIds ?? []);
          if (method === 'item/started' && item.type === 'reasoning' && closedReasoningIds.has(item.id)) return previous;
          if (index >= 0) items[index] = item;
          else items.push(item);
          // Lifecycle metadata belongs to the live view, never the saved record.
          const activeReasoningId = method === 'item/started' ? (item.type === 'reasoning' ? item.id : null)
            : previous.activeReasoningId === item.id ? null : previous.activeReasoningId;
          if (previous.activeReasoningId && previous.activeReasoningId !== activeReasoningId) closedReasoningIds.add(previous.activeReasoningId);
          if (method === 'item/completed' && item.type === 'reasoning') closedReasoningIds.add(item.id);
          const next = { ...previous, items, activeReasoningId, closedReasoningIds: [...closedReasoningIds] };
          if (method === 'item/completed') {
            // The completed item is authoritative; drop the streaming buffers.
            const deltas = { ...next.deltas };
            const reasoning = { ...next.reasoning };
            const outputs = { ...next.outputs };
            delete deltas[item.id];
            delete reasoning[item.id];
            delete outputs[item.id];
            next.deltas = deltas;
            next.reasoning = reasoning;
            next.outputs = outputs;
          }
          return next;
        });
        return;
      }
      if (method === 'turn/plan/updated') {
        setLive((previous) => (previous.threadId === threadId ? { ...previous, plan: { plan: params.plan ?? [], explanation: params.explanation ?? null } } : previous));
        return;
      }
      if (method === 'turn/diff/updated') {
        setLive((previous) =>
          previous.threadId === threadId ? { ...previous, diff: params.diff ?? null, diffCount: (previous.diffCount ?? 0) + 1 } : previous,
        );
        return;
      }
      if (method === 'turn/completed') {
        setLive(previous => {
          const completedTurnId = params.turn?.id ?? previous.turnId;
          if (!completedTurnId) return previous;
          if (previous.turnId !== completedTurnId) return { ...previous, completedTurnId };
          return { ...previous, completedTurnId, status: params.turn?.status ?? 'completed',
            items: params.turn?.items?.length ? params.turn.items : previous.items };
        });
        setPresence((previous) => ({ ...previous, [threadId]: { ...(previous[threadId] ?? {}), running: false } }));
        return;
      }
      if (method === 'thread/status/changed') {
        setPresence((previous) => ({ ...previous, [threadId]: { ...(previous[threadId] ?? {}), threadStatus: params.status?.type ?? null } }));
        return;
      }
      if (method === 'approval/requested') {
        setApprovals((previous) => [...previous.filter((request) => request.requestId !== params.requestId), params]);
        return;
      }
      if (method === 'approval/resolved') {
        setApprovals((previous) => previous.filter((request) => request.requestId !== params.requestId));
        if (params.reason) pushNotice(`审批未及时处理，已按「${decisionLabel(params.decision)}」处理（${params.reason}）`);
        return;
      }
      if (method === 'approval/refused') {
        pushNotice(`已拒绝非本面板会话的请求：${params.method ?? ''}`);
        return;
      }
      if (method === 'presence/changed' && params.threadId) {
        setPresence((previous) => ({ ...previous, [params.threadId]: params.presence }));
        return;
      }
      if (method === 'error') {
        pushNotice(`Codex 错误：${JSON.stringify(params).slice(0, 200)}`);
      }
    },
    [pushNotice],
  );

  const applyBatch = useCallback((result, subscribedAt, streaming) => {
    let localTurnFinished = false;
    let titleCleared = false;
    const recovering = Boolean(cursor.current.streamId);
    const reset = result.reset || result.lastSeq < cursor.current.since;
    if (reset) {
      setLiveByThread({});
      callbacks.current.onExternalActivity?.(null);
      cursor.current = { since: 0 };
      localActivity.current = {};
      callbacks.current.onReset?.();
    }
    for (const [threadId, turnId] of Object.entries(result.activeTurns ?? {})) {
      applyEvent({ method: 'turn/started', params: { threadId, turn: { id: turnId } } }, true);
    }
    const events = (result.events ?? []).filter(event => event.seq === undefined || event.seq > cursor.current.since);
    cursor.current = { since: result.lastSeq ?? cursor.current.since, streamId: result.streamId ?? cursor.current.streamId };
    for (const event of events) {
      if (event.method === CODEX_ACCOUNTS_CHANGED && (recovering || event.at >= subscribedAt)) {
        callbacks.current.onAccountsChanged?.(event.params);
      } else if (event.method === 'thread/readState/changed') {
        if ((recovering && !result.reset || event.at >= subscribedAt) && event.params?.readState?.revision) {
          callbacks.current.onReadState?.(event.params.threadId, event.params.readState);
        }
      } else if (event.method === 'thread/name/updated' || event.method === 'thread/preview/updated') {
        if (!event.params?.threadId || !(recovering || event.at >= subscribedAt)) continue;
        const preview = event.method === 'thread/preview/updated';
        const title = preview ? event.params.title : event.params.threadName;
        if (typeof title === 'string' && title.trim()) callbacks.current.onTitleChanged?.(event.params.threadId, title.trim(), preview);
        else if (!preview) titleCleared = true;
      } else applyEvent(event);
    }
    if (result.pendingApprovals) setApprovals(result.pendingApprovals);
    if (result.localActivity) {
      localTurnFinished = Object.keys(localActivity.current).some(id => !Object.hasOwn(result.localActivity, id));
      localActivity.current = result.localActivity;
      setLocalActivity?.(result.localActivity);
    }
    if (result.presence) setPresence(previous => result.fullPresence ? result.presence : { ...previous, ...result.presence });
    if (streaming && result.health) {
      if (result.health.status !== 'connected') setLiveByThread({});
      callbacks.current.onHealth?.(result.health);
    }
    const created = events.some(event => event.method === 'thread/created' && (recovering || event.at >= subscribedAt));
    if (created || titleCleared || localTurnFinished || recovering && reset || events.some(event => event.at >= subscribedAt &&
      (event.method === 'turn/completed' || event.method === 'observer/activity' && event.params?.completed))) {
      void callbacks.current.onListChanged?.({ afterPending: created || titleCleared });
    }
  }, [applyEvent, setApprovals, setLiveByThread, setPresence, setLocalActivity]);

  useEffect(() => {
    cursor.current = { since: 0 };
    localActivity.current = {};
    setLocalActivity?.({});
  }, [client, setLocalActivity]);

  useEffect(() => {
    setSource(null);
    const subscribedAt = Date.now();
    if (sharedEvents) {
      let stop;
      const sync = () => {
        if (document.hidden) {
          stop?.();
          stop = undefined;
        } else stop ??= followSharedEvents(sharedEvents, client.events.bind(client), () => cursor.current,
          batch => applyBatch(batch, subscribedAt, true));
      };
      document.addEventListener('visibilitychange', sync);
      sync();
      return () => {
        document.removeEventListener('visibilitychange', sync);
        stop?.();
      };
    }
    if (typeof client.eventsStream !== 'function') return;
    const controller = new AbortController();
    let received = false, retry, delay = 500;
    async function connect() {
      try {
        await client.eventsStream(cursor.current, result => {
          if (controller.signal.aborted) return;
          applyBatch(result, subscribedAt, true);
          received = true;
          delay = 500;
          setSource('sse');
        }, controller.signal);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (!received || error?.code === 'no-event-stream') {
          setSource('poll');
          return;
        }
      }
      if (controller.signal.aborted) return;
      if (!received) { setSource('poll'); return; }
      setSource(null);
      retry = setTimeout(connect, delay);
      delay = Math.min(5000, delay * 2);
    }
    void connect();
    return () => { controller.abort(); clearTimeout(retry); };
  }, [client, sharedEvents, applyBatch]);

  useEffect(() => {
    if (sharedEvents || !connected || typeof client.eventsStream === 'function' && source !== 'poll') return;
    let cancelled = false;
    const subscribedAt = Date.now();
    const controller = new AbortController();
    (async () => {
      while (!cancelled) {
        try {
          const result = await client.events({ ...cursor.current, timeoutMs: EVENT_TIMEOUT_MS }, controller.signal);
          if (!cancelled) applyBatch(result, subscribedAt, false);
        } catch (cause) {
          if (cancelled || cause?.name === 'AbortError') break;
          await new Promise((resolve) => setTimeout(resolve, 1200));
        }
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [client, connected, sharedEvents, source, applyBatch]);
  return Boolean(sharedEvents) || source === 'sse';
}
