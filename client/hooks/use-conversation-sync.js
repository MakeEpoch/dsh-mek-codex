import { useState, useEffect, useRef } from 'react';

export function mergeRecentTurns(previous, incoming) {
  const map = new Map(previous.map(turn => [turn.id, turn]));
  for (const turn of [...incoming].reverse()) if (turn?.id) map.set(turn.id, turn);
  return [...map.values()];
}

export function useConversationSync({ client, threadId, enabled, owned, windowed, onSnapshot, intervalMs = 3000, eventDriven, completedTurnId, recoveryRevision }) {
  const callback = useRef(onSnapshot);
  callback.current = onSnapshot;
  const completion = useRef(completedTurnId);
  completion.current = completedTurnId;
  const refreshAfterTurn = useRef(null);
  const [state, setState] = useState({ observation: null, error: '', requestedAt: 0 });
  useEffect(() => {
    setState({ observation: null, error: '', requestedAt: 0 });
    if (!threadId || !enabled || typeof (windowed ? client.threadWindow : client.sync) !== 'function') return;
    let stopped = false, pending = false, revision, timer, failures = 0;
    let requestedCompletion, refreshQueued = false;
    const controller = new AbortController();
    const poll = async () => {
      if (stopped || pending || document.visibilityState === 'hidden') return;
      clearTimeout(timer);
      refreshQueued = false;
      requestedCompletion = completion.current;
      pending = true;
      const requestedAt = Date.now();
      try {
        const result = windowed
          ? await client.threadWindow({ threadId, revision }, controller.signal)
          : await client.sync({ threadId, revision, view: 'transcript' }, controller.signal);
        if (stopped) return;
        failures = 0; revision = result.revision;
        callback.current(result);
        setState({ observation: result.observation, error: '', requestedAt });
      } catch (error) {
        if (!stopped) { failures++; setState(previous => ({ ...previous, observation: null, error: error.message || String(error) })); }
      } finally {
        pending = false;
        if (!stopped) {
          if (refreshQueued) void poll();
          else if (!eventDriven || failures) timer = setTimeout(poll, Math.min(15000, intervalMs * (failures + 1)));
        }
      }
    };
    refreshAfterTurn.current = id => {
      if (requestedCompletion === id) return;
      refreshQueued = true;
      void poll();
    };
    const focus = () => { if (document.visibilityState !== 'hidden') void poll(); };
    void poll();
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', focus);
    return () => {
      stopped = true;
      refreshAfterTurn.current = null;
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', focus);
    };
  }, [client, threadId, enabled, owned, windowed, intervalMs, eventDriven, recoveryRevision]);
  useEffect(() => {
    if (completedTurnId) refreshAfterTurn.current?.(completedTurnId);
  }, [completedTurnId]);
  return state;
}
