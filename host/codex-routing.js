import { CODEX_EVENTS_TOPIC } from '../shared/identity.js';
import { ACCOUNT_ID, CODEX_ACCOUNTS_CHANGED, CODEX_LOGIN_TOPIC, LOCAL_CODEX_ACCOUNT, codexThreadId, splitCodexThreadId } from '../shared/codex-accounts.js';
import { THREAD_TOPIC, THREAD_WINDOW_TOPIC, topicThreadId } from '../shared/thread-events.js';
import { EventHub } from './events.js';
import { createEventStream, subscribeEventBatches } from './event-stream.js';
import { badRequest } from './helpers.js';
import { listOperations, subscribeOperationChanges } from './operation-service.js';
import { transcriptEvent } from './turn-items.js';
import { RATE_LIMITS_TOPIC, RATE_LIMITS_SNAPSHOT, accountRateLimitsTopic } from '../shared/rate-limits.js';

const accountOptions = new Set(['start', 'models', 'rate-limits.read', 'rate-limits.reset-cards', 'rate-limits.reset']);
const threadOperations = new Set([
  'turns', 'item.detail', 'thread.handoffSource', 'read', 'read.mark', 'sync', 'thread.catchup', 'thread.window', 'settings', 'resume', 'release', 'send', 'steer',
  'interrupt', 'queue.add', 'queue.list', 'queue.delete', 'reconcile', 'upload.image', 'thread.pin', 'rename',
  'archive', 'unarchive', 'remove', 'file.preview',
]);

function projectThread(id, thread) {
  return thread?.id ? { ...thread, id: codexThreadId(id, thread.id), accountId: id } : thread;
}

function projectIdentifiers(id, payload) {
  if (!payload || id === LOCAL_CODEX_ACCOUNT) return payload;
  return {
    ...payload,
    ...(payload.threadId ? { threadId: codexThreadId(id, payload.threadId) } : {}),
    ...(payload.requestId ? { requestId: codexThreadId(id, payload.requestId) } : {}),
    ...(payload.thread ? { thread: projectThread(id, payload.thread) } : {}),
  };
}

function accountMap(id, object) {
  return Object.fromEntries(Object.entries(object ?? {}).map(([key, value]) => [codexThreadId(id, key), value]));
}

function operationThread(key) {
  const route = splitCodexThreadId(key);
  if (typeof key === 'string' && key.startsWith('cx:') && route.accountId === LOCAL_CODEX_ACCOUNT) {
    throw badRequest('请使用完整的 Codex 会话 ID');
  }
  return route;
}

export function installCodexRouting(ctx, local, accounts, handlers) {
  const hub = new EventHub();
  accounts.onLinked(accountId => hub.push(CODEX_ACCOUNTS_CHANGED, { accountId, refreshThreads: true }));
  const engines = new Map();
  const observers = new Map();
  let subscriptions = 0;

  function watch(id, engine) {
    if (engines.has(id)) return;
    const unsubscribe = engine.hub.subscribe(({ method, params }) => {
      const preview = transcriptEvent(method, params, false);
      if (preview) hub.push(method, { ...projectIdentifiers(id, preview), accountId: id });
    });
    engines.set(id, { engine, unsubscribe });
    if (subscriptions) observers.set(id, engine.openActivity());
  }
  watch(LOCAL_CODEX_ACCOUNT, local);

  function openActivity() {
    if (++subscriptions === 1) for (const [id, { engine }] of engines) observers.set(id, engine.openActivity());
    return () => {
      if (--subscriptions !== 0) return;
      for (const stop of observers.values()) stop();
      observers.clear();
    };
  }

  function eventBatch(events, full, baseline) {
    const changed = new Map();
    for (const event of events) {
      const id = event.params.accountId ?? LOCAL_CODEX_ACCOUNT;
      const list = changed.get(id) ?? [];
      list.push({ ...event, params: { ...event.params, threadId: splitCodexThreadId(event.params.threadId).threadId } });
      changed.set(id, list);
    }
    const runtimeChanged = events.some(event => event.method === 'runtime/changed');
    const approvalsChanged = events.some(event => event.method.startsWith('approval/'));
    const activityChanged = events.some(event => event.method === 'observer/localActivity');
    const result = { events, streamId: hub.streamId, lastSeq: hub.lastSeq, presence: {}, fullPresence: Boolean(full || runtimeChanged) };
    if (baseline) result.activeTurns = {};
    if (full || runtimeChanged || approvalsChanged) result.pendingApprovals = [];
    if (full || activityChanged) result.localActivity = {};
    if (full || runtimeChanged) result.health = local.runtime.snapshot();
    for (const [id, { engine }] of engines) {
      if (!full && !runtimeChanged && !approvalsChanged && !activityChanged && !changed.has(id)) continue;
      const batch = engine.eventBatch(changed.get(id) ?? [], full || runtimeChanged || approvalsChanged || activityChanged, baseline);
      if (result.fullPresence || changed.has(id)) Object.assign(result.presence, accountMap(id, batch.presence));
      if (result.activeTurns) Object.assign(result.activeTurns, accountMap(id, batch.activeTurns));
      if (result.localActivity) Object.assign(result.localActivity, accountMap(id, batch.localActivity));
      if (result.pendingApprovals) result.pendingApprovals.push(...(batch.pendingApprovals ?? []).map(item => projectIdentifiers(id, item)));
    }
    return result;
  }

  const eventStream = createEventStream(hub, eventBatch, openActivity);
  handlers.events = async ({ since = 0, streamId, threadId, timeoutMs = 15_000 } = {}) => {
    let recovery = hub.recover(Number(since), streamId, threadId);
    const timeout = Math.max(0, Math.min(Number(timeoutMs) || 0, 30_000));
    if (!recovery.events.length && !recovery.baseline && timeout) {
      const stop = openActivity();
      try { await hub.waitForEvent(timeout); }
      finally { stop(); }
      recovery = hub.recover(Number(since), streamId, threadId);
    }
    return { ...eventBatch(recovery.events, true, recovery.baseline), reset: recovery.reset };
  };

  async function run(id, fn) {
    const engine = accounts.adapter(id);
    if (id !== LOCAL_CODEX_ACCOUNT && !accounts.availableIds().includes(id)) {
      throw badRequest('此 Codex 账号已退出，请重新登录', 'codex-account-signed-out');
    }
    watch(id, engine);
    engine.inflight = (engine.inflight ?? 0) + 1;
    try {
      if (id !== LOCAL_CODEX_ACCOUNT) {
        if (engine.runtime.state.status !== 'connected') {
          const status = await engine.start();
          if (status.status !== 'connected') throw badRequest(status.detail || 'Codex 账号无法启动', 'not-connected');
        }
        await accounts.verify(id, engine);
      }
      return await fn(engine);
    } finally { engine.inflight--; }
  }

  function listedAccounts() {
    return [LOCAL_CODEX_ACCOUNT, ...accounts.availableIds()];
  }

  function listCursor(cursor, ids) {
    if (!cursor) return ids.map(id => [id, undefined]);
    if (!cursor.startsWith('cx1:')) return [[LOCAL_CODEX_ACCOUNT, cursor]];
    try {
      if (cursor.length > 65_536) throw new Error();
      const values = JSON.parse(Buffer.from(cursor.slice(4), 'base64url').toString('utf8'));
      return ids.filter(id => Object.hasOwn(values, id) && typeof values[id] === 'string').map(id => [id, values[id]]);
    } catch { throw badRequest('无效的 Codex 聊天分页游标'); }
  }

  const localList = handlers.list;
  handlers.list = async payload => {
    const ids = listedAccounts();
    if (ids.length === 1 && !payload.cursor?.startsWith('cx1:')) return localList(payload);
    const pages = await Promise.all(listCursor(payload.cursor, ids).map(async ([id, cursor]) => {
      try {
        return [id, await run(id, engine => engine.handlers.list({ ...payload, cursor }))];
      } catch (error) { return [id, null, error]; }
    }));
    if (pages.length && pages.every(([, page]) => !page)) throw pages[0][2];
    const next = Object.fromEntries(pages.filter(([, page]) => page?.nextCursor).map(([id, page]) => [id, page.nextCursor]));
    return {
      data: pages.flatMap(([id, page]) => (page?.data ?? []).map(thread => projectThread(id, thread))),
      navigation: pages.find(([id]) => id === LOCAL_CODEX_ACCOUNT)?.[1]?.navigation,
      nextCursor: Object.keys(next).length ? 'cx1:' + Buffer.from(JSON.stringify(next)).toString('base64url') : null,
      accountErrors: pages.filter(([, , error]) => error).map(([id]) => id),
    };
  };

  const service = {
    ...local.service,
    list: args => listOperations(handlers.list, args),
    subscribe: listener => subscribeOperationChanges(hub, listener),
    follow(args = {}, listener) {
      const { accountId, threadId } = operationThread(args.threadId);
      if (accountId === LOCAL_CODEX_ACCOUNT) return local.service.follow(args, listener);
      if (typeof listener !== 'function') throw badRequest('缺少会话进度接收函数');
      return run(accountId, engine => engine.service.follow({ ...args, threadId }, update => {
        return listener({ ...update, threadId: args.threadId });
      }));
    },
  };
  for (const method of ['attach', 'status', 'send', 'queue', 'steer', 'interrupt', 'readTurn', 'history']) {
    service[method] = async (args = {}) => {
      const { accountId, threadId } = operationThread(args.threadId);
      if (accountId === LOCAL_CODEX_ACCOUNT) return local.service[method](args);
      const result = await run(accountId, engine => engine.service[method]({ ...args, threadId }));
      return { ...result, threadId: args.threadId };
    };
  }

  handlers.presence = async ({ threadIds } = {}) => {
    const groups = new Map();
    if (Array.isArray(threadIds)) {
      for (const key of threadIds) {
        const { accountId, threadId } = splitCodexThreadId(key);
        if (!groups.has(accountId)) groups.set(accountId, []);
        groups.get(accountId).push(threadId);
      }
    } else for (const id of engines.keys()) groups.set(id, undefined);
    const result = { owned: [], presence: {} };
    await Promise.all([...groups].map(async ([id, ids]) => {
      const engine = accounts.adapter(id);
      const value = await engine.handlers.presence({ threadIds: ids });
      Object.assign(result.presence, accountMap(id, value.presence));
      result.owned.push(...value.owned.map(threadId => codexThreadId(id, threadId)));
    }));
    return result;
  };

  const archiveLocal = handlers['project.archiveChats'];
  handlers['project.archiveChats'] = async payload => {
    const result = await archiveLocal(payload);
    for (const id of accounts.availableIds()) {
      try {
        const other = await run(id, engine => engine.handlers['project.archiveChats'](payload));
        result.archived += other.archived;
        result.skippedRunning += other.skippedRunning;
        result.failed.push(...other.failed.map(error => projectIdentifiers(id, error)));
      } catch (error) { result.failed.push({ accountId: id, message: error.message }); }
    }
    return result;
  };

  handlers['codex.accounts'] = () => accounts.accounts();
  handlers['codex.login.start'] = accounts.login;
  handlers['codex.login.status'] = accounts.status;
  handlers['codex.login.cancel'] = accounts.cancel;
  handlers['codex.accounts.color'] = payload => {
    const result = accounts.saveColor(payload);
    hub.push(CODEX_ACCOUNTS_CHANGED, { accountId: result.id });
    return result;
  };
  handlers['codex.accounts.logout'] = async payload => {
    const result = await accounts.logout(payload);
    hub.push(CODEX_ACCOUNTS_CHANGED, { accountId: result.id, refreshThreads: true });
    return result;
  };

  ctx.inject?.(['mekEvents'], scope => {
    const events = scope.get('mekEvents');
    if (events?.version !== 1) return;
    scope.effect(() => events.register(CODEX_EVENTS_TOPIC, (out, { signal }) => {
      if (signal.aborted) return;
      const close = openActivity();
      const unsubscribe = subscribeEventBatches(hub, eventBatch, batch => out.emit('batch', batch));
      out.snapshot('ready', {});
      return () => { unsubscribe(); close(); };
    }), 'codex-panel: shared MEK event topic');
    if (typeof events.registerFamily !== 'function') return;
    scope.effect(() => events.registerFamily(RATE_LIMITS_TOPIC, async (out, { topic, signal }) => {
      const id = topic.slice(RATE_LIMITS_TOPIC.length + 2);
      if (signal.aborted || topic !== accountRateLimitsTopic(id) || !ACCOUNT_ID.test(id)) return;
      try {
        return await run(id, engine => engine.rateLimits.follow(out, signal));
      } catch {
        if (!signal.aborted) out.snapshot(RATE_LIMITS_SNAPSHOT, { status: 'unavailable', buckets: [], resetCredits: null });
      }
    }), 'codex-panel: additional account quotas');
    for (const [family, view] of [[THREAD_TOPIC, 'full'], [THREAD_WINDOW_TOPIC, 'window']]) {
      scope.effect(() => events.registerFamily(family, async (out, { topic, signal }) => {
        const key = topicThreadId(topic, family);
        if (!key || signal.aborted) return;
        const { accountId, threadId } = splitCodexThreadId(key);
        return run(accountId, engine => {
          if (!signal.aborted) return engine.threadFeed.follow(threadId, out, view);
        });
      }), `codex-panel: ${family}`);
    }
    scope.effect(() => events.registerFamily(CODEX_LOGIN_TOPIC, (out, { topic, peer, signal }) => {
      if (!topic.startsWith(CODEX_LOGIN_TOPIC + '.l')) return;
      const id = topic.slice(CODEX_LOGIN_TOPIC.length + 2);
      if (ACCOUNT_ID.test(id) && !signal.aborted) return accounts.follow(id, peer, out);
    }), 'codex-panel: account login progress');
  });

  return {
    service,
    eventStream,
    async dispatch(method, payload, peer) {
      if (!Object.hasOwn(handlers, method)) throw badRequest(`未知方法：${method}`, 'unknown-method');
      if (method === 'approval.decide') {
        const { accountId, threadId: requestId } = splitCodexThreadId(payload.requestId);
        return run(accountId, engine => engine.handlers[method]({ ...payload, requestId }));
      }
      if (threadOperations.has(method)) {
        const { accountId, threadId } = splitCodexThreadId(payload.threadId);
        const result = await run(accountId, engine => engine.handlers[method]({ ...payload, threadId }));
        if (accountId === LOCAL_CODEX_ACCOUNT) return result;
        return method === 'read' ? projectThread(accountId, result) : projectIdentifiers(accountId, result);
      }
      if (accountOptions.has(method)) {
        const id = payload.accountId ?? LOCAL_CODEX_ACCOUNT;
        return projectIdentifiers(id, await run(id, engine => engine.handlers[method](payload)));
      }
      return handlers[method](payload, peer);
    },
    fetchFile(request) {
      const url = new URL(request.url);
      const { accountId, threadId } = splitCodexThreadId(url.searchParams.get('threadId'));
      if (accountId === LOCAL_CODEX_ACCOUNT) return local.files.fetch(request);
      url.searchParams.set('threadId', threadId);
      return run(accountId, engine => engine.files.fetch(new Request(url, request)))
        .catch(() => new Response('文件暂不可读取', { status: 400, headers: { 'cache-control': 'no-store' } }));
    },
    async close() {
      eventStream.close();
      for (const { unsubscribe } of engines.values()) unsubscribe();
      await accounts.close();
    },
  };
}
