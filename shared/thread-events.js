export const THREAD_TOPIC = 'codex.thread';
export const THREAD_WINDOW_TOPIC = 'codex.window';
export const THREAD_INITIAL_PAGE_SIZE = 8;
export const THREAD_PAGE_SIZE = 20;
export const THREAD_WINDOW_TURN_BATCH = 2;

export function threadTopic(threadId, family = THREAD_TOPIC) {
  const bytes = new globalThis.TextEncoder().encode(threadId);
  if (!bytes.length || bytes.length > 88) return null;
  return family + '.t' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function topicThreadId(topic, family = THREAD_TOPIC) {
  if (!topic.startsWith(family + '.t')) return null;
  const key = topic.slice(family.length + 2);
  if (!/^(?:[a-f0-9]{2}){1,88}$/.test(key)) return null;
  try {
    return new globalThis.TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      .decode(Uint8Array.from(key.match(/../g), byte => Number.parseInt(byte, 16)));
  } catch {
    return null;
  }
}

export function threadItemKey(turnId, itemId) {
  return `item:${turnId.length}:${turnId}${itemId}`;
}
