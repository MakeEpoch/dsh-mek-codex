import { CODEX_EVENTS_TOPIC } from '../shared/identity.js';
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
export function createCodexAdapter(ctx, config, stateDir, projects) {
  const hub = new EventHub();
  const store = new StateStore(stateDir);
  const runtime = new CodexRuntime(ctx, { ...config, store, stateDir }, hub);

  const approvals = createApprovals(runtime, hub);
  runtime.approvals = approvals;

  const observer = new ReadOnlyObserver(config);
  const localActivity = createLocalActivity(hub);
  const imports = createNavigation(runtime, config);
  const navigation = createNavigation(runtime, config, undefined, projects);
  const { eventBatch, operations, ...handlers } = createHandlers(
    runtime,
    hub,
    store,
    approvals,
    stateDir,
    navigation,
    observer,
    localActivity,
    projects,
  );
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
  const service = createOperationService({
    runtime,
    store,
    hub,
    approvals,
    sync: handlers.sync,
    operations,
    handlers,
    follow,
    threadFeed,
  });
  handlers['thread.catchup'] = threadFeed.recover;
  ctx.inject?.(['mekEvents'], (scope) => {
    const events = scope.get('mekEvents');
    if (events?.version !== 1) return;
    scope.effect(
      () => events.register(RATE_LIMITS_TOPIC, (output, { signal }) => rateLimits.follow(output, signal)),
      'codex-panel: account quota',
    );
    scope.effect(
      () =>
        events.register(CODEX_EVENTS_TOPIC, (output, { signal }) => {
          if (signal.aborted) return;
          void observer.connect().catch(() => {});
          output.snapshot('ready', {});
          const stopBatch = subscribeEventBatches(hub, eventBatch, (batch) => output.emit('batch', batch));
          const stopLocal = localActivity.subscribe();
          return () => {
            stopBatch();
            stopLocal();
          };
        }),
      'codex-panel: shared MEK event topic',
    );
    if (typeof events.registerFamily === 'function')
      scope.effect(
        () =>
          events.registerFamily(THREAD_TOPIC, (output, { topic, signal }) => {
            const threadId = topicThreadId(topic);
            if (threadId && !signal.aborted) return threadFeed.follow(threadId, output);
          }),
        'codex-panel: shared thread topics',
      );
  });
  const files = createFiles(runtime, stateDir, config, (id) => projects?.sessions?.summary(id));
  handlers['file.preview'] = files.preview;
  return {
    id: 'codex',
    name: 'Codex',
    runtime,
    service,
    async projectCandidates() {
      const { value } = await imports.snapshot({ fresh:true });
      if (!value.available) throw new Error('无法读取 Codex 项目');
      return value.projects.map(({name,roots}) => ({name,roots}));
    },
    handlers,
    files,
    eventStream,
    capabilities: {
      history: true,
      resume: true,
      steer: true,
      queue: true,
      interrupt: true,
      approvals: true,
      images: true,
      models: true,
    },
    health: () => ({ available: runtime.state.status === 'connected', detail: runtime.state.detail }),
    start: () => runtime.start(),
    occupied: (paths) =>
      [...runtime.owns].some(
        ([id, row]) =>
          paths.some((p) => row.cwd === p || row.cwd?.startsWith(p + '/')) &&
          (hub.threadState(id).running || store.get(id).resumeSafe === false),
      ),
    async close() {
      eventStream.close();
      threadFeed.close();
      rateLimits.close();
      observer.close();
      stopActivity();
      await runtime.stop();
    },
  };
}
