import { useState, useEffect, useRef, useCallback } from 'react';
import { PAGE_SIZE } from '../constants.js';
import { createListCache } from '../list-cache.js';

function withTitle(thread, change) {
  if (!change || change.title === thread.title || change.preview && thread.title && thread.title !== '(无标题)') return thread;
  return { ...thread, title: change.title };
}

export function useSessionList({ client, connected, query, cwd, archived, setPresence }) {
  const key = JSON.stringify([query, cwd, archived]);
  const isDefault = !query && !cwd && !archived;
  const [cache] = useState(() => createListCache());
  const [initial] = useState(() => cache.read());
  const [state, setState] = useState(() => ({
    key, items: isDefault ? initial?.items ?? [] : [], navigation: initial?.navigation ?? null,
    cursor: null, pageCount: 0, loading: !(isDefault && initial), updating: false, loadingMore: false,
    error: '', stale: Boolean(isDefault && initial), ready: false,
  }));
  const stateRef = useRef(state);
  stateRef.current = state;
  const generation = useRef(0);
  const pending = useRef(null);
  const [knownCwds, setKnownCwds] = useState(() => [...new Set((initial?.items ?? []).map(item => item.cwd).filter(Boolean))].sort());
  const [knownSources, setKnownSources] = useState(() => [...new Set((initial?.items ?? []).map(item => item.sourceKind).filter(Boolean))].sort());

  const fetchPage = useCallback((nextCursor, { reset, force = false, afterPending = false, minimumPages = 1 }) => {
    if (!connected) return Promise.resolve();
    const active = pending.current;
    // Scroll and explicit refresh can fire before React commits state.
    if (!force && active?.key === key) {
      if (!reset || active.reset && !afterPending) return active.promise;
      active.refresh ??= active.promise.then(pageCount => {
        if (pending.current !== active) return;
        pending.current = null;
        return fetchPage(null, { reset: true, minimumPages: pageCount });
      });
      return active.refresh;
    }
    active?.controller.abort();
    const gen = ++generation.current;
    const controller = new AbortController();
    const previous = stateRef.current;
    const pagesToFetch = reset && previous.key === key ? Math.max(minimumPages, previous.pageCount) : 1;
    setState(previous => ({ ...previous, key,
      items: previous.key === key ? previous.items : [],
      cursor: previous.key === key ? previous.cursor : null,
      pageCount: previous.key === key ? previous.pageCount : 0,
      loading: reset && (previous.key !== key || !previous.items.length && !previous.navigation),
      updating: reset, loadingMore: !reset, error: '',
    }));
    const request = { key, reset, controller, changedReadStates: new Map(), changedTitles: new Map() };
    request.promise = (async () => {
      try {
        const data = [];
        let firstPage, pageCount = 0, cursor = nextCursor;
        // Refresh the loaded extent with fresh cursors, then replace it in one update.
        do {
          const result = await Promise.resolve().then(() => controller.signal.aborted ? null : client.list({ cursor: cursor ?? undefined, limit: PAGE_SIZE, searchTerm: query || undefined, cwd: cwd || undefined, archived }, controller.signal));
          if (gen !== generation.current || controller.signal.aborted) return;
          firstPage ??= result;
          if (Array.isArray(result.data)) data.push(...result.data);
          cursor = result.nextCursor;
          pageCount++;
        } while (cursor && pageCount < pagesToFetch);
        setState(previous => {
          const map = new Map((reset ? [] : previous.items).map(thread => [thread.id, thread]));
          for (const thread of data) {
            if (!thread?.id) continue;
            const existing = map.get(thread.id);
            const sameSection = existing?.section?.id === thread.section?.id && existing?.pinned === thread.pinned;
            const row = thread.sectionPosition == null && sameSection && existing?.sectionPosition != null
              ? { ...thread, sectionPosition: existing.sectionPosition }
              : thread;
            const titled = withTitle(row, request.changedTitles.get(thread.id));
            map.set(thread.id, request.changedReadStates.has(thread.id)
              ? { ...titled, readState: request.changedReadStates.get(thread.id) } : titled);
          }
          return { ...previous, key, items: [...map.values()], navigation: firstPage.navigation ?? previous.navigation,
            cursor: cursor ?? null, pageCount: reset ? pageCount : previous.pageCount + pageCount,
            loading: false, updating: false, loadingMore: false, error: '', stale: false, ready: true };
        });
        if (reset && isDefault) cache.write(Array.isArray(firstPage.data) ? firstPage.data.map(thread => withTitle(thread, request.changedTitles.get(thread?.id))) : [],
          firstPage.navigation ?? stateRef.current.navigation);
        setKnownCwds(previous => [...new Set([...previous, ...data.map(thread => thread.cwd).filter(Boolean)])].sort());
        setKnownSources(previous => [...new Set([...previous, ...data.map(thread => thread.sourceKind).filter(Boolean)])].sort());
        setPresence(previous => {
          const next = { ...previous };
          for (const thread of data) if (thread.presence) next[thread.id] = thread.presence;
          return next;
        });
        return reset ? pageCount : previous.pageCount + pageCount;
      } catch (cause) {
        if (gen === generation.current && !controller.signal.aborted) setState(previous => ({ ...previous, loading: false, updating: false, loadingMore: false, error: cause?.message || String(cause) }));
      } finally {
        // Keep auto-pagination from taking the pending slot before the queued refresh starts.
        if (pending.current === request && !request.refresh) pending.current = null;
      }
    })();
    pending.current = request;
    return request.promise;
  }, [client, connected, key, query, cwd, archived, isDefault, cache, setPresence]);

  useEffect(() => {
    if (connected) void fetchPage(null, { reset: true });
    else setState(previous => ({ ...previous, loading: false, updating: false, loadingMore: false }));
    return () => { generation.current++; pending.current?.controller.abort(); pending.current = null; };
  }, [fetchPage, connected]);

  const refreshList = useCallback(options => fetchPage(null, { reset: true, force: options?.force === true,
    afterPending: options?.afterPending === true }), [fetchPage]);
  const updateTitle = useCallback((id, title, preview = false) => {
    const change = { title, preview };
    const changes = pending.current?.changedTitles;
    if (changes && (!preview || !changes.has(id))) changes.set(id, change);
    setState(previous => {
      const row = previous.items.find(thread => thread.id === id);
      if (!row) return previous;
      const updated = withTitle(row, change);
      return updated === row ? previous : { ...previous, items: previous.items.map(thread => thread === row ? updated : thread) };
    });
  }, []);
  const updateReadState = useCallback((id, readState, expectedRevision) => {
    const changes = pending.current?.changedReadStates;
    const canReplace = previous => !expectedRevision || !previous || previous.revision === expectedRevision;
    if (changes && canReplace(changes.get(id))) changes.set(id, readState);
    setState(previous => {
      const row = previous.items.find(thread => thread.id === id);
      if (!row || row.readState?.revision === readState.revision || !canReplace(row.readState)) return previous;
      return { ...previous, items: previous.items.map(thread => thread === row ? { ...thread, readState } : thread) };
    });
  }, []);
  const loadMore = useCallback(() => {
    const current = stateRef.current;
    if (!connected || current.key !== key || !current.ready || !current.cursor || pending.current) return;
    return fetchPage(current.cursor, { reset: false });
  }, [connected, key, fetchPage]);

  // Do not paint old unfiltered results while a different query is pending.
  const view = state.key === key ? state : { ...state, items: [], cursor: null, loading: connected, updating: false, error: '', stale: false, ready: false };
  return { ...view, navigation: state.navigation, knownCwds, knownSources, refreshList, loadMore, updateReadState, updateTitle };
}
