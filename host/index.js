import { setupInstaller } from './agents/install.js';
import { createUsage } from './agents/usage.js';
import { createProjects, installProjects } from './agents/projects.js';
import { createWorkspaces } from './agents/workspaces.js';
import { installAgentWeb } from './agents/web.js';
import { createSessions } from './agents/sessions.js';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { PLUGIN_NAME, ENDPOINT, LEGACY_ENDPOINT, STATE_DIRECTORY } from '../shared/identity.js';
import { MAX_BODY_BYTES } from './constants.js';
import { createCodexAdapter } from './codex-adapter.js';
import { createRegistry } from './agents/registry.js';
import { createResources } from './resources.js';
import { createCodexAccounts } from './codex-accounts.js';
import { installCodexRouting } from './codex-routing.js';
import { codexThreadId } from '../shared/codex-accounts.js';
import { RESOURCES_TOPIC } from '../shared/resources.js';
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
  const stateDir =
    config.stateDir || join(process.env.DSH_HOME ? process.env.DSH_HOME : join(homedir(), '.dsh'), STATE_DIRECTORY);
  const registry = createRegistry();
  const projects = createProjects(stateDir);
  const codexAccountsDir = config.codexAccountsDir || resolve(stateDir, 'codex-accounts');
  const agentAccountsDir = join(stateDir, 'agent-accounts');
  const codex = createCodexAdapter(ctx, { ...config, codexAccountsDir, agentAccountsDir }, stateDir, projects);
  const accounts = createCodexAccounts({ ...config, codexAccountsDir }, stateDir, codex, row => {
    const qualify = id => codexThreadId(row.id, id);
    const scopedProjects = {
      ...projects,
      resolve: thread => projects.resolve({ ...thread, id: qualify(thread.id) }),
      assign: payload => projects.assign({ ...payload, threadId: qualify(payload.threadId) }),
      sessions: { list: () => [] },
    };
    return createCodexAdapter(ctx, {
      ...config, codexHome: row.home, codexAccountsDir, agentAccountsDir, installDir: stateDir,
      observerSocket: config.observerSocket === false ? false : undefined, globalStateFile: undefined,
    }, join(stateDir, 'account-state', row.id), scopedProjects, thread => ({ ...thread, id: qualify(thread.id), accountId: row.id }));
  });
  const handlers = { ...codex.handlers };
  const routing = installCodexRouting(ctx, codex, accounts, handlers);
  registry.register({ ...codex, service: routing.service });
  const sessions = createSessions(registry, stateDir, config, projects);
  projects.sessions = sessions;
  ctx.provide?.('mekCodexBridge', routing.service);
  ctx.provide?.('mekAgentBridge', registry.bridge);
  const resources = createResources({ resourcePids: () => [
    ...codex.runtime.resourcePids(), ...accounts.entries().flatMap(row => row.adapter?.runtime.resourcePids() ?? []),
  ] }, sessions);
  handlers['system.resources'] = resources.read;
  ctx.inject?.(['mekEvents'], scope => {
    const events = scope.get('mekEvents');
    if (events?.version !== 1) return;
    scope.effect(() => events.register(RESOURCES_TOPIC, resources.follow), 'codex-panel: shared resource usage');
  });
  setupInstaller(handlers,stateDir,registry,config);
  handlers['agents.usage']=createUsage(stateDir,config,registry,handlers['rate-limits.read']);
  installAgentWeb(ctx, handlers, registry, sessions);
  installProjects(ctx, handlers, projects, registry, sessions, codex);
  const spaces = createWorkspaces(
    stateDir,
    (paths) =>
      codex.occupied(paths) || accounts.entries().some(row => row.adapter?.occupied(paths)) ||
      sessions
        .list()
        .some(
          (s) =>
            paths.some((p) => s.cwd === p || s.cwd.startsWith(p + '/')) &&
            (s.running || s.status === 'unknown' || (s.owned && s.cwd === paths[1])),
        ),
  );
  handlers['workspace.list'] = spaces.list;
  handlers['workspace.inspect'] = spaces.inspect;
  handlers['workspace.mutate'] = spaces.mutate;

  function registerRpc(endpoint) {
    return ctx.connection.fetch.register({
      path: `/api/${endpoint}`,
      methods: ['POST'],
      requestBody: 'streaming',
      async fetch(request, peer) {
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
          result = {
            ok: false,
            error: { code: 'unknown-method', message: `未知方法：${message.payload.method}`, details: {} },
          };
        } else {
          try {
            result = { ok: true, value: await routing.dispatch(message.payload.method, message.payload.payload ?? {}, peer) };
          } catch (error) {
            result = {
              ok: false,
              error: {
                code: String(error?.code ?? 'execution-failed'),
                message: String(error?.message ?? error),
                details: {},
              },
            };
          }
        }
        return Response.json({ type: 'server-response', rpcId: message.rpcId, result });
      },
    });
  }

  ctx.effect(() => {
    void codex.start();
    const disposeRpcs = [ENDPOINT, LEGACY_ENDPOINT].map(registerRpc);
    disposeRpcs.push(
      ctx.connection.fetch.register({
        path: `/api/${ENDPOINT}/file`,
        methods: ['GET', 'HEAD'],
        requestBody: 'buffered',
        fetch: routing.fetchFile,
      }),
    );
    disposeRpcs.push(
      ctx.connection.fetch.register({
        path: `/api/${ENDPOINT}/events`,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: routing.eventStream.fetch,
      }),
    );
    return async () => {
      try {
        for (const dispose of disposeRpcs) await dispose?.();
      } catch {
        /* route already gone */
      }
      sessions.close();
      await routing.close();
      projects.close();
      await registry.close();
    };
  }, 'codex-panel: host');
}
