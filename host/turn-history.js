export async function readTurnPage(reader, params, timeoutMs) {
  try {
    return await reader.request('thread/turns/list', params, timeoutMs);
  } catch (error) {
    // Codex loads the new thread before the first user turn creates its rollout.
    const beforeFirstMessage = error?.code === -32600
      && error.message.includes('thread/turns/list is unavailable before first user message');
    // turn/start can be acknowledged before the rollout for the first turn exists.
    const firstTurnStarting = error?.code === -32601 && error.message.endsWith('list_turns is not supported yet')
      && reader.owns?.get(params.threadId)?.newThread;
    if (!params.cursor && (beforeFirstMessage || firstTurnStarting)) {
      return { data: [] };
    }
    throw error;
  }
}
