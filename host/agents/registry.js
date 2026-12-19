import { badRequest } from '../helpers.js';

export function createRegistry() {
  const engines = new Map();
  function register(engine) {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(engine.id) || engines.has(engine.id))
      throw new Error('Invalid or duplicate agent: ' + engine.id);
    engines.set(engine.id, engine);
  }
  function get(id) {
    if (!engines.has(id)) throw badRequest('未知 Agent', 'unknown-agent');
    return engines.get(id);
  }
  function catalog() {
    return Array.from(engines.values(), (engine) => ({
      id: engine.id,
      name: engine.name,
      capabilities: engine.capabilities,
      ...engine.health(),
    }));
  }
  const bridge = {
    version: 1,
    catalog,
    follow({ agentId, ...args }, listener) {
      return get(agentId).service.follow(args, listener);
    },
  };
  for (const method of [
    'list',
    'attach',
    'create',
    'status',
    'send',
    'readTurn',
    'history',
    'interrupt',
    'queue',
    'steer',
  ]) {
    bridge[method] = async ({ agentId, ...args }) => {
      const engine = get(agentId);
      if (typeof engine.service[method] !== 'function') throw badRequest('此 Agent 不支持该操作', 'unsupported');
      return { ...(await engine.service[method](args)), agentId };
    };
  }
  return {
    register,
    catalog,
    get,
    bridge,
    async close() {
      await Promise.all([...engines.values()].map((engine) => engine.close?.()));
    },
  };
}
