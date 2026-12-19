export function installAgentWeb(ctx, handlers, registry, sessions) {
  handlers['agents.list'] = sessions.list;
  handlers['agents.read'] = sessions.read;
  handlers['agents.update'] = sessions.update;
  const catalog = handlers['agents.catalog'];
  if (catalog) handlers['agents.catalog'] = () => catalog().map((row) => ({ ...row, enabled: sessions.agentEnabled(row.id) }));
  handlers['agents.enabled.set'] = ({ agentId, enabled }) => sessions.setAgentEnabled(agentId, enabled === true);
  for (const method of ['discover', 'import', 'create', 'send', 'configure', 'enqueue', 'resumeQueue', 'interrupt', 'attach']) {
    handlers['agents.' + method] = (args) => {
      if (args.agentId === 'codex') throw new Error('请使用原生 Codex 面板操作');
      return registry.get(args.agentId).service[method](args);
    };
  }
  ctx.inject?.(['mekEvents'], (scope) => {
    const events = scope.get('mekEvents');
    if (events?.version !== 1) return;
    scope.effect(
      () =>
        events.register('agents.sessions', (out, { signal }) => {
          if (signal.aborted) return;
          // Key the baseline by id so the shared SSE client can replay a current
          // snapshot to a tab joining after the original subscription.
          out.snapshot('sessions', Object.fromEntries(sessions.list().map((row) => [row.id, row])));
          return sessions.subscribe((id) => {
            const row = sessions.summary(id);
            if (row) out.patch('sessions', 'session', { [id]: row });
          });
        }),
      'MEK Agents: session metadata',
    );
  });
}
