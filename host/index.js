import { homedir } from 'node:os';
import { join } from 'node:path';
import { PLUGIN_NAME, ENDPOINT, LEGACY_ENDPOINT, STATE_DIRECTORY, CODEX_EVENTS_TOPIC } from '../shared/identity.js';
import { MAX_BODY_BYTES } from './constants.js';
import { EventHub } from './events.js';
import { createEventStream, subscribeEventBatches } from './event-stream.js';
import { StateStore } from './state.js';
import { CodexRuntime } from './runtime.js';
import { createApprovals } from './approvals.js';
import { createNavigation } from './navigation.js';
import { createHandlers } from './handlers.js';
import { ReadOnlyObserver } from './observer.js';
import { createThreadSync } from './sync.js';
import { createThreadFeed } from './thread-feed.js';
import { createLocalActivity } from './local-activity.js';
import { createRateLimits } from './rate-limits.js';
import { RATE_LIMITS_TOPIC } from '../shared/rate-limits.js';
import { THREAD_TOPIC, topicThreadId } from '../shared/thread-events.js';
import { createFiles } from './files.js';
import { createOperationService } from './operation-service.js';
import { createOperationFollow } from './operation-follow.js';
import { createProjectSidebar } from './project-sidebar.js';
export const name = PLUGIN_NAME;
export const inject = ['connection'];

function boundedBody(request, max) {
  return (async () => {
    let size = 0;
    const chunks = [];
    for await (const chunk of request.body ?? []) {
      size += chunk.length;
      if (size > max) throw new Error('请求体过大');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  })();
}

export function apply(ctx, config = {}) {
  const stateDir = config.stateDir || join(process.env.DSH_HOME ? process.env.DSH_HOME : join(homedir(), '.dsh'), STATE_DIRECTORY);
  const hub = new EventHub();
  const store = new StateStore(stateDir);
  const runtime = new CodexRuntime(ctx, { ...config, store, stateDir }, hub);

  const approvals = createApprovals(runtime, hub);
  runtime.approvals = approvals;

  const observer = new ReadOnlyObserver(config);
  const localActivity = createLocalActivity(hub);
  const projectSidebar = createProjectSidebar({ stateDir });
  const navigation = createNavigation(runtime, config, projectSidebar);
  const { eventBatch, operations, ...handlers } = createHandlers(runtime, hub, store, approvals, stateDir, navigation, observer, localActivity);
  handlers['project.sidebar.update'] = async payload => {
    const { value } = await navigation.snapshot();
    const result = projectSidebar.update(value, payload);
    navigation.invalidate();
    return result;
  };
  const rateLimits = createRateLimits(runtime, hub);
  handlers['rate-limits.read'] = rateLimits.read;
  handlers['rate-limits.reset-cards'] = rateLimits.listResetCards;
  handlers['rate-limits.reset'] = rateLimits.resetCard;
  const eventStream = createEventStream(hub, eventBatch, localActivity.subscribe);
  const stopActivity = observer.subscribe((method, params) => {
    if (method === 'observer/disconnected') hub.push('observer/disconnected');
    else if (method === 'thread/readState/changed' || method === 'thread/name/updated') hub.push(method, params);
    else if (params?.threadId && ['thread/status/changed', 'turn/started', 'turn/completed'].includes(method)) {
      const running = method === 'thread/status/changed' ? params.status?.type === 'active' : method === 'turn/started';
      hub.push('observer/activity', { threadId: params.threadId, running, completed: method === 'turn/completed' });
    }
  });
  handlers.sync = createThreadSync(runtime, hub, observer, localActivity);
  const threadFeed = createThreadFeed(handlers.sync.read, hub, observer);
  const follow = createOperationFollow({ threadFeed, hub, approvals, runtime });
  ctx.provide?.('mekCodexBridge', createOperationService({ runtime, store, hub, approvals, sync: handlers.sync, operations, handlers, follow, threadFeed }));
  handlers['thread.catchup'] = threadFeed.recover;
  ctx.inject?.(['mekEvents'], scope => {
    const events = scope.get('mekEvents');
    if (events?.version !== 1) return;
    scope.effect(() => events.register(RATE_LIMITS_TOPIC, (output, { signal }) => rateLimits.follow(output, signal)), 'codex-panel: account quota');
    scope.effect(() => events.register(CODEX_EVENTS_TOPIC, (output, { signal }) => {
      if (signal.aborted) return;
      void observer.connect().catch(() => {});
      output.snapshot('ready', {});
      const stopBatch = subscribeEventBatches(hub, eventBatch, batch => output.emit('batch', batch));
      const stopLocal = localActivity.subscribe();
      return () => { stopBatch(); stopLocal(); };
    }), 'codex-panel: shared MEK event topic');
    if (typeof events.registerFamily === 'function') scope.effect(() => events.registerFamily(THREAD_TOPIC, (output, { topic, signal }) => {
      const threadId = topicThreadId(topic);
      if (threadId && !signal.aborted) return threadFeed.follow(threadId, output);
    }), 'codex-panel: shared thread topics');
  });
  const files = createFiles(runtime, stateDir, config);
  handlers['file.preview'] = files.preview;

  function registerRpc(endpoint) {
    return ctx.connection.fetch.register({
      path: `/api/${endpoint}`,
      methods: ['POST'],
      requestBody: 'streaming',
      async fetch(request) {
        const contentType = request.headers.get('content-type')?.split(';')[0];
        if (contentType !== 'application/json') return new Response('JSON required', { status: 415 });
        let message;
        try {
          message = JSON.parse((await boundedBody(request, MAX_BODY_BYTES)).toString('utf8'));
        } catch {
          return new Response('Invalid or oversized JSON', { status: 400 });
        }
        if (
          message?.type !== 'client-request' ||
          message?.method !== endpoint ||
          typeof message?.rpcId !== 'string' ||
          typeof message?.payload?.method !== 'string'
        ) {
          return new Response('Invalid RPC', { status: 400 });
        }
        const handler = Object.hasOwn(handlers, message.payload.method) ? handlers[message.payload.method] : null;
        let result;
        if (!handler) {
          result = { ok: false, error: { code: 'unknown-method', message: `未知方法：${message.payload.method}`, details: {} } };
        } else {
          try {
            result = { ok: true, value: await handler(message.payload.payload ?? {}) };
          } catch (error) {
            result = { ok: false, error: { code: String(error?.code ?? 'execution-failed'), message: String(error?.message ?? error), details: {} } };
          }
        }
        return Response.json({ type: 'server-response', rpcId: message.rpcId, result });
      },
    });
  }

  ctx.effect(() => {
    void runtime.start();
    const disposeRpcs = [ENDPOINT, LEGACY_ENDPOINT].map(registerRpc);
    disposeRpcs.push(ctx.connection.fetch.register({ path: `/api/${ENDPOINT}/file`, methods: ['GET', 'HEAD'], requestBody: 'buffered', fetch: files.fetch }));
    disposeRpcs.push(ctx.connection.fetch.register({ path: `/api/${ENDPOINT}/events`, methods: ['GET'], requestBody: 'buffered', fetch: eventStream.fetch }));
    return async () => {
      eventStream.close();
      threadFeed.close();
      rateLimits.close();
      try {
        for (const dispose of disposeRpcs) await dispose?.();
      } catch {
        /* route already gone */
      }
      observer.close();
      stopActivity();
      await runtime.stop();
    };
  }, 'codex-panel: host');
}
