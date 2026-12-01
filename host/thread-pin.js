import { badRequest } from './helpers.js';

const PINNED_SECTION = 'Pinned';
const nativePinOf = thread => thread.section?.name === PINNED_SECTION ? thread.section : null;

// Local preferences cover older app servers and legacy desktop pins. A native
// pin added later still takes precedence over a suppressed legacy pin.
export function classifyPinnedThread(thread, membership = {}, store) {
  const { pinOverride, pinOverrideNativeSectionId } = store.get(thread.id);
  const native = nativePinOf(thread);
  if (native && (pinOverride !== false || pinOverrideNativeSectionId !== native.id)) {
    return { ...membership, pinned: true, section: null };
  }
  if (typeof pinOverride !== 'boolean') return membership;
  const section = native ? null : thread.section ?? membership.section;
  return { ...membership, pinned: pinOverride, section: !pinOverride && section ? { id: section.id, name: section.name } : null };
}

export function localPinnedIds(store) {
  if (store.loadError) return [];
  return Object.entries(store.data?.threads ?? {})
    .filter(([, record]) => record?.pinOverride === true)
    .sort(([, a], [, b]) => (a.pinAddedAt ?? 0) - (b.pinAddedAt ?? 0))
    .map(([threadId]) => threadId);
}

export function createThreadPin({ runtime, navigation, store }) {
  let findingPinnedSection;

  async function listSections() {
    const data = [];
    let cursor;
    for (let page = 0; page < 20; page += 1) {
      const response = await runtime.request('threadSection/list', { limit: 100, ...(cursor ? { cursor } : {}) });
      if (!Array.isArray(response?.data)) throw badRequest('Codex 未返回有效的分区列表', 'invalid-section-list');
      data.push(...response.data);
      cursor = response.nextCursor;
      if (!cursor) return data;
    }
    throw badRequest('分区列表未加载完整，暂时无法更新置顶', 'incomplete-section-list');
  }

  function findOrCreatePinnedSection() {
    if (!findingPinnedSection) {
      findingPinnedSection = (async () => {
        const existing = (await listSections()).find(section => section?.name === PINNED_SECTION);
        if (existing?.id) return existing.id;
        const result = await runtime.request('threadSection/create', { name: PINNED_SECTION });
        if (!result?.section?.id || result.section.name !== PINNED_SECTION) {
          throw badRequest('Codex 未返回有效的置顶分区', 'invalid-pinned-section');
        }
        return result.section.id;
      })().finally(() => { findingPinnedSection = undefined; });
    }
    return findingPinnedSection;
  }

  return async ({ threadId, pinned }) => {
    if (typeof threadId !== 'string' || !threadId.trim() || threadId.length > 160 || typeof pinned !== 'boolean') {
      throw badRequest('请选择有效的会话和置顶状态');
    }
    const { thread } = await runtime.request('thread/read', { threadId, includeTurns: false });
    if (thread?.id !== threadId) throw badRequest('未找到该会话', 'thread-not-found');
    const snapshot = await navigation?.snapshot?.();
    const native = nativePinOf(thread);
    const current = classifyPinnedThread(thread, snapshot?.classify?.(thread), store).pinned === true;
    const record = store.get(threadId);
    if (pinned === current) return { threadId, pinned, source: native && pinned ? 'native' : 'panel' };

    const local = () => {
      store.set(threadId, { pinOverride: pinned, pinOverrideNativeSectionId: !pinned ? native?.id ?? null : null,
        pinAddedAt: pinned ? Date.now() : null });
      return { threadId, pinned, source: 'panel' };
    };

    try {
      if (pinned && native) {
        // A local unpin may have hidden a native pin from an older app server.
        store.set(threadId, { pinOverride: null, pinOverrideNativeSectionId: null });
      } else if (pinned) {
        const sectionId = await findOrCreatePinnedSection();
        store.set(threadId, { pinOriginSectionId: thread.section?.id ?? null });
        await runtime.request('thread/section/move', { threadId, sectionId }, 30_000);
      } else if (native) {
        const origin = record.pinOriginSectionId;
        const sectionId = origin && (await listSections()).some(section => section?.id === origin && section.name !== PINNED_SECTION) ? origin : null;
        // Persist first so a stale desktop pin cannot return after a restart.
        // Native membership still takes precedence if the move fails.
        store.set(threadId, { pinOverride: false, pinOverrideNativeSectionId: null, pinAddedAt: null });
        await runtime.request('thread/section/move', { threadId, sectionId }, 30_000);
      } else {
        return local();
      }
    } catch (error) {
      if (error?.code !== -32601) throw error;
      return local();
    }
    navigation?.invalidate?.();
    return { threadId, pinned, source: 'native' };
  };
}
