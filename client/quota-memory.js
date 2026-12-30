const clients = new WeakMap();
const empty = new Map();

export function quotaMemory(client) {
  if (!client) return empty;
  if (!clients.has(client)) clients.set(client, new Map());
  return clients.get(client);
}
