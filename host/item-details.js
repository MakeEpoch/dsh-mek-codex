import { badRequest } from './helpers.js';
import { readTurnPage } from './turn-history.js';

const MAX_TEXT = 64 * 1024;
const MAX_INLINE_IMAGES = 8 * 1024 * 1024;
const hasId = value => typeof value === 'string' && value.length > 0 && value.length <= 160;
const textOf = value => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2);

function renderDetail(item, offset) {
  let text = '';
  let images = [];
  switch (item.type) {
    case 'userMessage':
      images = (item.content ?? []).filter(part => part.type === 'image' || part.type === 'localImage');
      break;
    case 'commandExecution':
      text = [item.command, item.aggregatedOutput ?? item.output].filter(Boolean).join('\n');
      break;
    case 'fileChange':
      text = (item.changes ?? []).map(change => [change.path, change.diff].filter(Boolean).join('\n')).join('\n\n');
      break;
    case 'imageView':
    case 'imageGeneration': {
      const path = item.savedPath ?? item.path;
      if (path) images = [{ path }];
      else if (typeof item.result === 'string' && item.result.startsWith('data:image/')) images = [{ url: item.result }];
      text = [item.revisedPrompt, textOf(item.failure)].filter(Boolean).join('\n\n');
      break;
    }
    case 'mcpToolCall':
    case 'dynamicToolCall':
    case 'functionCallOutput': {
      const content = item.result?.content ?? item.contentItems ?? (Array.isArray(item.output) ? item.output : []);
      images = content.flatMap(part => {
        if (part?.imageUrl) return [{ url: part.imageUrl }];
        if (typeof part?.data === 'string' && typeof part.mimeType === 'string' && part.mimeType.startsWith('image/')) {
          return [{ url: `data:${part.mimeType};base64,${part.data}` }];
        }
        return [];
      });
      text = [
        ...content.flatMap(part => typeof part?.text === 'string' ? [part.text] : []),
        typeof item.output === 'string' ? item.output : '',
        textOf(item.result?.structuredContent), textOf(item.error?.message ?? item.error),
      ].filter(Boolean).join('\n\n');
      break;
    }
    default:
      text = textOf(item.text ?? item.query ?? item.review ?? item.output);
  }
  let end = Math.min(text.length, offset + MAX_TEXT);
  if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end--;
  let imageBytes = 0;
  let imagesOmitted = false;
  const previewImages = offset ? [] : images.flatMap(({ path, url }) => {
    if (typeof path === 'string') return [{ path }];
    if (typeof url !== 'string') { imagesOmitted = true; return []; }
    imageBytes += url.length;
    if (imageBytes > MAX_INLINE_IMAGES) { imagesOmitted = true; return []; }
    return [{ url }];
  });
  return { text: text.slice(offset, end), images: previewImages, imagesOmitted, nextOffset: end < text.length ? end : null };
}

async function findItem(reader, threadId, turnId, itemId, afterItemId) {
  const params = { threadId, turnId, sortDirection: 'asc' };
  try {
    const cursor = afterItemId ? { type: 'item', itemId: afterItemId } : undefined;
    const result = await reader.request('thread/items/list', { ...params, cursor, limit: 1 });
    const entry = result?.data?.[0];
    if (entry?.turnId === turnId && entry.item?.id === itemId) return entry.item;
    if (!cursor && !result?.nextCursor) return null;
  } catch (error) {
    // A live item can move between history pages. Older servers may also lack this anchor.
    if (!afterItemId || error.code !== -32602 && error.code !== -32600) throw error;
  }
  let cursor;
  for (let page = 0; page < 32; page++) {
    const result = await reader.request('thread/items/list', { ...params, limit: 12, ...(cursor ? { cursor } : {}) });
    const entry = result?.data?.find(row => row.turnId === turnId && row.item?.id === itemId);
    if (entry) return entry.item;
    if (!result?.nextCursor || result.nextCursor === cursor) break;
    cursor = result.nextCursor;
  }
  return null;
}

async function findLegacyItem(runtime, threadId, turnId, itemId) {
  let cursor;
  // Legacy runtimes expose turn pages only. Keep each read small enough for long tool outputs.
  for (let page = 0; page < 32; page++) {
    const result = await readTurnPage(runtime, {
      threadId, itemsView: 'full', limit: 5, sortDirection: 'desc', ...(cursor ? { cursor } : {}),
    }, 15_000, turn => turn);
    const turn = result?.data?.find(entry => entry.id === turnId);
    if (turn) return turn.items?.find(item => item.id === itemId);
    if (!result?.nextCursor || result.nextCursor === cursor) break;
    cursor = result.nextCursor;
  }
  return null;
}

export function createItemDetails(runtime, observer) {
  return async ({ threadId, turnId, itemId, afterItemId, source, offset = 0 }) => {
    if (![threadId, turnId, itemId].every(hasId) || afterItemId != null && !hasId(afterItemId)
      || !Number.isSafeInteger(offset) || offset < 0) throw badRequest('无效的会话事件');
    let item;
    if (source === 'shared' && observer && !runtime.isOwned(threadId)) {
      item = await findItem(observer, threadId, turnId, itemId, afterItemId).catch(() => null);
    }
    if (!item) {
      try { item = await findItem(runtime, threadId, turnId, itemId, afterItemId); }
      catch (error) {
        if (error.code !== -32601) throw error;
        item = await findLegacyItem(runtime, threadId, turnId, itemId);
      }
    }
    if (!item) throw badRequest('事件详情尚不可用', 'item-unavailable');
    return renderDetail(item, offset);
  };
}
