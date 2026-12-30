import { useEffect, useRef, useState } from 'react';

export function useSharedThread({ client, service, topic, threadId, windowed, onSnapshot }) {
  const callback = useRef(onSnapshot);
  callback.current = onSnapshot;
  const [state, setState] = useState({ observation: null, error: '', requestedAt: 0 });
  useEffect(() => {
    setState({ observation: null, error: '', requestedAt: 0 });
    if (!topic) return;
    let current, stop, recovery, queued = [];

    const sample = data => {
      callback.current({
        thread: data.thread,
        turns: data.turnIds.map(id => {
          const turn = data['turn:' + id];
          return windowed ? { ...turn, items: turn.itemKeys.map(key => data[key]) } : turn;
        }),
        nextCursor: data.nextCursor,
        source: data.observation?.source,
      });
      setState({ observation: data.observation, error: '', requestedAt: Date.now() });
    };
    const apply = patch => {
      if (current?.streamId !== patch.streamId) return false;
      if (patch.seq <= current.seq) return true;
      if (patch.seq !== current.seq + 1) return false;
      current = { ...current, ...patch };
      return true;
    };
    const clear = () => {
      recovery?.abort();
      recovery = undefined;
      queued = [];
    };
    const lost = () => {
      clear();
      current = undefined;
      setState({ observation: null, error: '', requestedAt: 0 });
    };
    async function catchup() {
      const request = new AbortController();
      recovery = request;
      try {
        const result = await client.catchupThread({ threadId, streamId: current?.streamId, since: current?.seq,
          ...(windowed ? { view: 'window' } : {}) }, request.signal);
        if (request.signal.aborted) return;
        if (result.snapshot) current = result.snapshot;
        const missed = [...(result.patches ?? []), ...queued];
        queued = [];
        if (!missed.every(apply) || !current) throw new Error('等待会话快照');
        sample(current);
      } catch (error) {
        if (!request.signal.aborted) setState({ observation: null, error: error.message, requestedAt: 0 });
      } finally {
        if (recovery === request) recovery = undefined;
      }
    }
    const receive = (event, data) => {
      if ((event === 'thread' || event === 'thread-update') && current && current.streamId === data.streamId && current.seq >= data.seq) return;
      if (event === 'thread') {
        clear();
        current = data;
        sample(current);
      } else if (event === 'thread-update') {
        if (!recovery && apply(data)) sample(current);
        else {
          if (queued.length < 8) queued.push(data);
          if (!recovery) void catchup();
        }
      } else if (event === 'thread-error') {
        setState({ observation: null, error: data.message, requestedAt: 0 });
      } else if (event === 'lost') lost();
    };
    const visibility = () => {
      if (document.hidden) {
        stop?.();
        stop = undefined;
        lost();
      } else stop ??= service.subscribe(topic, receive);
    };
    document.addEventListener('visibilitychange', visibility);
    visibility();
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      stop?.();
      clear();
    };
  }, [client, service, topic, threadId, windowed]);
  return state;
}
