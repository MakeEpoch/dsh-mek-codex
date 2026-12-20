import { setupInstaller } from './agents/install.js';
import { createUsage } from './agents/usage.js';
import { createProjects, installProjects } from './agents/projects.js';
import { createWorkspaces } from './agents/workspaces.js';
import { installAgentWeb } from './agents/web.js';
import { createSessions } from './agents/sessions.js';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { PLUGIN_NAME, ENDPOINT, LEGACY_ENDPOINT, STATE_DIRECTORY } from '../shared/identity.js';
import { MAX_BODY_BYTES } from './constants.js';
import { createCodexAdapter } from './codex-adapter.js';
import { createRegistry } from './agents/registry.js';
import { createResources } from './resources.js';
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
  const codex = createCodexAdapter(ctx, config, stateDir, projects);
  registry.register(codex);
  const sessions = createSessions(registry, stateDir, config, projects);
  projects.sessions = sessions;
  ctx.provide?.('mekCodexBridge', codex.service);
  ctx.provide?.('mekAgentBridge', registry.bridge);
  const { handlers, files, eventStream } = codex;
  handlers['system.resources'] = createResources(codex.runtime, sessions);
  setupInstaller(handlers,stateDir,registry,config);
  handlers['agents.usage']=createUsage(stateDir,config,registry,handlers['rate-limits.read']);
  installAgentWeb(ctx, handlers, registry, sessions);
  installProjects(ctx, handlers, projects, registry, sessions, codex);
  const spaces = createWorkspaces(
    stateDir,
    (paths) =>
      codex.occupied(paths) ||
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
          result = {
            ok: false,
            error: { code: 'unknown-method', message: `未知方法：${message.payload.method}`, details: {} },
          };
        } else {
          try {
            result = { ok: true, value: await handler(message.payload.payload ?? {}) };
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
        fetch: files.fetch,
      }),
    );
    disposeRpcs.push(
      ctx.connection.fetch.register({
        path: `/api/${ENDPOINT}/events`,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: eventStream.fetch,
      }),
    );
    return async () => {
      try {
        for (const dispose of disposeRpcs) await dispose?.();
      } catch {
        /* route already gone */
      }
      sessions.close();
      projects.close();
      await registry.close();
    };
  }, 'codex-panel: host');
}
