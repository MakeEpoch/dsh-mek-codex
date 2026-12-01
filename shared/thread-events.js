export const THREAD_TOPIC = 'codex.thread';
export const THREAD_PAGE_SIZE = 20;

export function threadTopic(threadId) {
  const bytes = new globalThis.TextEncoder().encode(threadId);
  if (!bytes.length || bytes.length > 88) return null;
  return THREAD_TOPIC + '.t' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function topicThreadId(topic) {
  if (!topic.startsWith(THREAD_TOPIC + '.t')) return null;
  const key = topic.slice(THREAD_TOPIC.length + 2);
  if (!/^(?:[a-f0-9]{2}){1,88}$/.test(key)) return null;
  try {
    return new globalThis.TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
      .decode(Uint8Array.from(key.match(/../g), byte => Number.parseInt(byte, 16)));
  } catch {
    return null;
  }
}
