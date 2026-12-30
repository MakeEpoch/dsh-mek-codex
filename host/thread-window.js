import { badRequest } from './helpers.js';
import { THREAD_WINDOW_TURN_BATCH, threadItemKey } from '../shared/thread-events.js';

const MAX_ITEMS = 60;
const TARGET_LINES = 16;
const TARGET_BYTES = 48 * 1024;

function visible(item) {
  return typeof item?.id === 'string' && item.id && item.type !== 'reasoning' && item.type !== 'sleep';
}

function messageLines(item) {
  if (item.type === 'agentMessage') return 1 + Math.ceil((item.text?.length ?? 0) / 100);
  if (item.type === 'userMessage') return 2 + Math.ceil((item.content ?? []).reduce((length, part) =>
    length + (part.text?.length ?? 0), 0) / 100);
  return 0;
}

const cursorOf = (native, anchor = null) => 'w1:' + Buffer.from(JSON.stringify([native, anchor])).toString('base64url');

function parseCursor(cursor) {
  if (typeof cursor !== 'string' || !/^w1:[\w-]{1,16384}$/.test(cursor)) throw badRequest('无效的消息游标');
  try {
    const [native, anchor] = JSON.parse(Buffer.from(cursor.slice(3), 'base64url').toString('utf8'));
    if ((native === null || typeof native === 'string') &&
      (anchor === null || Array.isArray(anchor) && anchor.length === 2 && anchor.every(value => typeof value === 'string' && value))) {
      return { native, anchor };
    }
  } catch { /* Report invalid cursors consistently. */ }
  throw badRequest('无效的消息游标');
}

// Turns are newest first; the items in each turn retain their native chronological order.
export function selectThreadWindow(turns, nextNative = null, native = null, before = null) {
  const start = before ? turns.findIndex(turn => turn.id === before[0]) : 0;
  if (start < 0) return null;
  const output = [];
  let count = 0, lines = 0, bytes = 0, last, more = false;
  for (const [offset, turn] of turns.slice(start).entries()) {
    const items = turn.items ?? [];
    const anchored = before && offset === 0;
    const end = anchored ? items.findIndex(item => item?.id === before[1]) : items.length;
    if (end < 0) return null;
    const selected = [];
    let preceding, toolGroup = false;
    for (let index = end - 1; index >= 0; index--) {
      const item = items[index];
      if (!visible(item)) continue;
      const prior = items[index - 1];
      const projected = prior?.id && !visible(prior) ? { ...item, historyAfterItemId: prior.id } : item;
      const weight = messageLines(item);
      const nextLines = lines + (weight || (toolGroup ? 0 : 1));
      const nextBytes = bytes + Buffer.byteLength(JSON.stringify(projected));
      if (count && (count >= MAX_ITEMS || nextLines > TARGET_LINES || nextBytes > TARGET_BYTES)) {
        more = true;
        break;
      }
      selected.push(projected);
      preceding = prior?.id;
      last = [turn.id, item.id];
      count++;
      lines = nextLines;
      bytes = nextBytes;
      toolGroup = !weight;
    }
    if (selected.length || !before && offset === 0 && !items.length) {
      output.push({ ...turn, items: selected.reverse(), beforeItemId: preceding });
    }
    if (more) break;
  }
  return { turns: output, nextCursor: more ? cursorOf(native, last) : nextNative ? cursorOf(nextNative) : null };
}

export function windowSnapshot(result, projectThread) {
  const { turns, nextCursor } = selectThreadWindow(result.turns, result.page.nextCursor);
  const { checkedAt: _checkedAt, ...observation } = result.observation;
  const snapshot = { thread: projectThread(result.thread), observation, nextCursor, turnIds: turns.map(turn => turn.id) };
  for (const { items, ...turn } of turns) {
    const itemKeys = items.map(item => threadItemKey(turn.id, item.id));
    snapshot['turn:' + turn.id] = { ...turn, itemKeys };
    for (const [index, key] of itemKeys.entries()) snapshot[key] = items[index];
  }
  return snapshot;
}

export function createThreadWindow(readCurrent, readOlder, latest) {
  return async function windowPage({ threadId, cursor, source, revision }) {
    if (typeof threadId !== 'string' || !threadId) throw badRequest('缺少会话 ID');
    if (cursor == null) {
      const result = await readCurrent(threadId);
      return { ...(revision !== undefined && revision === result.revision ? {} : selectThreadWindow(result.turns, result.page.nextCursor)),
        thread: result.thread, observation: result.observation, revision: result.revision };
    }
    const { native, anchor } = parseCursor(cursor);
    let next = native;
    // The newest native page can move forward while the browser reads older items.
    // Search for the stable anchor rather than silently skipping past it.
    for (let attempt = 0; attempt < (anchor ? 12 : 1); attempt++) {
      const page = next
        ? await readOlder({ threadId, cursor: next, limit: THREAD_WINDOW_TURN_BATCH, view: 'transcript', source })
        : await Promise.resolve(latest(threadId) ?? readCurrent(threadId)).then(result => ({ turns: result.turns, nextCursor: result.page.nextCursor }));
      const window = selectThreadWindow(page.turns, page.nextCursor, next, anchor);
      if (window) return window;
      if (!page.nextCursor || page.nextCursor === next) break;
      next = page.nextCursor;
    }
    throw badRequest('聊天记录已变更，请刷新后从最新消息继续加载', 'history-anchor-lost');
  };
}
