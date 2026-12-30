// Codex inlines the generated image bytes in result. The chat renders the operation metadata.
export function withoutGeneratedImageResult(item) {
  if (item?.type !== 'imageGeneration' || item.result == null) return item;
  const { result: _result, ...metadata } = item;
  return metadata;
}

export function withoutGeneratedImageResults(turn) {
  if (!Array.isArray(turn?.items) || !turn.items.some(item => item?.type === 'imageGeneration' && item.result != null)) return turn;
  return { ...turn, items: turn.items.map(withoutGeneratedImageResult) };
}

const imageTypes = new Set(['image', 'localImage']);

export function transcriptItem(item) {
  if (!item || typeof item !== 'object' || item.deferred) return item;
  const { id, type, status } = item;
  const preview = { id, type, ...(status ? { status } : {}) };
  switch (type) {
    case 'agentMessage':
      return { ...preview, text: item.text };
    case 'userMessage':
      return { ...preview, content: (item.content ?? []).map(part => part.type === 'text' ? { type: 'text', text: part.text }
        : { type: part.type, ...(imageTypes.has(part.type) ? { deferred: true } : {}) }) };
    case 'reasoning':
      return { ...preview, summary: item.summary };
    case 'sleep':
      return preview;
    case 'commandExecution':
      return { ...preview, deferred: true, commandActions: (item.commandActions ?? []).map(({ type: action, name, path, query }) =>
        ({ type: action, name, path, query: typeof query === 'string' ? query.slice(0, 240) : query })) };
    case 'fileChange':
      return { ...preview, deferred: true, changes: (item.changes ?? []).map(({ path, kind }) =>
        ({ path, kind: kind && { type: kind.type, move_path: kind.move_path } })) };
    case 'subAgentActivity':
      return { ...preview, kind: item.kind, agentThreadId: item.agentThreadId, agentPath: item.agentPath };
    case 'collabAgentToolCall':
      return { ...preview, tool: item.tool, receiverThreadIds: item.receiverThreadIds,
        agentsStates: Object.fromEntries(Object.entries(item.agentsStates ?? {}).map(([threadId, state]) => [threadId, { status: state?.status }])) };
    default:
      return { ...preview, deferred: true, ...(typeof item.tool === 'string' ? { tool: item.tool } : {}) };
  }
}

export function transcriptTurn(turn) {
  if (!turn) return turn;
  const { id, status, itemsView, statusAuthoritative, recordedStatus, startedAt, completedAt, durationMs } = turn;
  return { id, status, itemsView, statusAuthoritative, recordedStatus, startedAt, completedAt, durationMs,
    ...(Array.isArray(turn.items) ? { items: turn.items.map(transcriptItem) } : {}) };
}

// Only events consumed by the panel belong in the browser replay buffer.
const visibleEvents = new Set([
  'runtime/changed', 'observer/activity', 'observer/disconnected', 'observer/localActivity',
  'thread/created', 'thread/status/changed', 'thread/readState/changed', 'thread/name/updated', 'thread/preview/updated',
  'turn/started', 'turn/completed', 'turn/plan/updated', 'item/agentMessage/delta', 'item/reasoning/summaryTextDelta',
  'item/started', 'item/completed', 'approval/requested', 'approval/resolved', 'approval/refused', 'presence/changed', 'error',
]);

export function transcriptEvent(method, params, turnItems = true) {
  if (!visibleEvents.has(method)) return null;
  if (method === 'item/started' || method === 'item/completed') return { ...params, item: transcriptItem(params.item) };
  if (method === 'turn/started' || method === 'turn/completed') {
    const turn = params.turn;
    if (!turn || turnItems) return { ...params, turn: transcriptTurn(turn) };
    const { items: _items, ...metadata } = turn;
    return { ...params, turn: transcriptTurn(metadata) };
  }
  return params;
}
