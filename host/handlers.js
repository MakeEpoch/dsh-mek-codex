import { constants, mkdirSync, writeFileSync } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { badRequest, clampLimit, mapThread, messageInput } from './helpers.js';
import { MAX_PAGE, MAX_TURNS_PAGE, MAX_BODY_BYTES } from './constants.js';
import { readTurnPage } from './turn-history.js';
import { transcriptTurn } from './turn-items.js';
import { createItemDetails } from './item-details.js';
import { classifyPinnedThread, createThreadPin, localPinnedIds } from './thread-pin.js';

const ALL_THREAD_SOURCES = ['cli', 'vscode', 'exec', 'appServer', 'subAgent', 'subAgentReview', 'subAgentCompact', 'subAgentThreadSpawn', 'subAgentOther', 'unknown'];

function threadSettings(result, defaults = {}) {
  const settings = { ...defaults, ...result?.settings };
  for (const key of ['model', 'approvalsReviewer', 'approvalPolicy', 'serviceTier']) {
    if (result?.[key] !== undefined) settings[key] = result[key];
  }
  if (result?.collaborationMode?.mode) settings.mode = result.collaborationMode.mode;
  if (result?.reasoningEffort !== undefined) settings.effort = result.reasoningEffort;
  return settings;
}

export function createHandlers(runtime, hub, store, approvals, stateDir, navigation, observer, localActivity, projects) {
  const sending = new Set();
  const activeTurns = new Set();
  const changingProjects = new Set();
  const pinThread = createThreadPin({ runtime, navigation, store });
  const mutations = new Set();
  async function mutate(threadId, run) {
    if (mutations.has(threadId)) throw badRequest('此会话正在处理另一项操作，请稍后再试', sending.has(threadId) ? 'send-in-progress' : 'thread-busy');
    mutations.add(threadId);
    try { return await run(); } finally { mutations.delete(threadId); }
  }
  const serialized = handler => payload => mutate(String(payload?.threadId ?? ''), () => handler(payload));
  hub.subscribe(({ method, params }) => {
    if (method === 'turn/completed' && params?.threadId) activeTurns.delete(params.threadId);
    if (method === 'runtime/changed' && runtime.state.status !== 'connected') activeTurns.clear();
  });
  function activeTurnCount() {
    let count = activeTurns.size;
    for (const threadId of runtime.owns.keys()) {
      if (!activeTurns.has(threadId) && hub.threadState(threadId).running) count++;
    }
    return count;
  }
  function presenceOf(threadId) {
    const state = hub.threadState(threadId);
    const record = store.get(threadId);
    const owned = runtime.isOwned(threadId);
    return {
      owned,
      running: owned && Boolean(state.running),
      threadStatus: state.threadStatus ?? null,
      resumeSafe: record.resumeSafe !== false,
      // resumeSafe guards the next turn; an acknowledged send can still be running.
      sendStatus: record.resumeSafe !== false ? 'idle' : record.lastTurnId ? 'confirmed' : sending.has(threadId) ? 'sending' : 'unknown',
      approvalsReviewer: runtime.owns.get(threadId)?.approvalsReviewer ?? record.approvalsReviewer ?? 'user',
      approvalsReviewerOverride: record.approvalsReviewer ?? null,
      model: runtime.owns.get(threadId)?.model ?? null,
      effort: runtime.owns.get(threadId)?.effort ?? null,
      mode: runtime.owns.get(threadId)?.mode ?? 'default',
      serviceTier: runtime.owns.get(threadId)?.serviceTier ?? null,
      lastTurnId: record.lastTurnId ?? null,
      lastStatus: record.lastStatus ?? null,
    };
  }

  async function listThreads(payload) {
    const params = { limit: clampLimit(payload.limit, MAX_PAGE) };
    if (payload.cursor) params.cursor = String(payload.cursor);
    if (payload.searchTerm) params.searchTerm = String(payload.searchTerm);
    if (payload.cwd) params.cwd = String(payload.cwd);
    if (payload.archived === true || payload.archived === false) params.archived = payload.archived;
    const nav = await navigation?.snapshot();
    params.sortKey = nav?.value.chatSort ?? 'updated_at';
    const firstUnfilteredPage = !params.cursor && !params.searchTerm && !params.cwd && !params.archived;
    const pinIds = localPinnedIds(store);
    const [result, sidebar, localPins] = await Promise.all([
      runtime.request('thread/list', params),
      firstUnfilteredPage ? nav?.sidebarThreads?.() : null,
      firstUnfilteredPage && pinIds.length ? listLocalPins(pinIds) : [],
    ]);
    const raw = Array.isArray(result?.data) ? result.data : [];
    const listed = [...raw, ...(sidebar ?? []).map(({ thread }) => thread), ...localPins.map(({ thread }) => thread)];
    for (const thread of listed) {
      const owned = runtime.owns.get(thread?.id);
      if (owned?.newThread) delete owned.newThread;
    }
    const newThreads = firstUnfilteredPage ? [...runtime.owns.values()].flatMap(owned => owned.newThread ? [owned.newThread] : []) : [];
    if (!params.archived) localActivity?.track(listed.filter(thread => thread && !runtime.isOwned(thread.id)));
    const unlisted = new Set(newThreads.map(thread => thread.id));
    const sidebarPositions = new Map((sidebar ?? [])
      .filter(({ sectionPosition }) => sectionPosition != null)
      .map(({ thread, sectionPosition }) => [thread.id, sectionPosition]));
    const sidebarReadStates = new Map([...localPins, ...(sidebar ?? [])].map(({ thread, readState }) => [thread.id, readState]));
    const seen = new Set();
    const data = [];
    for (const thread of [...newThreads, ...listed]) {
      if (!thread?.id || seen.has(thread.id)) continue;
      seen.add(thread.id);
      data.push({
        ...mapThread(thread), ...classifyPinnedThread(thread, nav?.classify(thread), store),
        readState: result?.readStates?.[thread.id] ?? sidebarReadStates.get(thread.id) ?? null,
        sectionPosition: sidebarPositions.get(thread.id) ?? null,
        presence: presenceOf(thread.id),
        ...(unlisted.has(thread.id) ? { unlisted: true } : {}),
      });
    }
    const navigationValue = nav && { ...nav.value, pinThreadOrder: [...new Set([...(nav.value.pinThreadOrder ?? []), ...pinIds])] };
    if (projects) return { data, nextCursor: result?.nextCursor ?? null, rawCount:raw.length, navigation:{ projects:projects.snapshot().projects, sections:projects.snapshot().sections } };
    return { data, nextCursor: result?.nextCursor ?? null, rawCount: raw.length, ...(navigationValue ? { navigation: navigationValue } : {}) };
  }

  async function listLocalPins(ids) {
    const pages = [];
    for (let start = 0; start < ids.length; start += MAX_PAGE) {
      const includedThreadIds = ids.slice(start, start + MAX_PAGE);
      pages.push((async () => {
        const result = await runtime.request('thread/list', { includedThreadIds, archived: false, limit: includedThreadIds.length, useStateDbOnly: true });
        const wanted = new Set(includedThreadIds);
        return (Array.isArray(result?.data) ? result.data : []).filter(thread => wanted.has(thread?.id))
          .map(thread => ({ thread, readState: result.readStates?.[thread.id] }));
      })());
    }
    return (await Promise.allSettled(pages)).flatMap(page => page.status === 'fulfilled' ? page.value : []);
  }

  async function listTurns(payload) {
    if (!payload.threadId) throw badRequest('缺少 threadId');
    const view = ['summary', 'transcript'].includes(payload.view) ? payload.view : 'full';
    const params = {
      threadId: String(payload.threadId),
      limit: clampLimit(payload.limit, MAX_TURNS_PAGE),
      itemsView: view === 'summary' ? 'summary' : 'full',
      sortDirection: 'desc',
    };
    if (payload.cursor) params.cursor = String(payload.cursor);
    const reader = payload.cursor && payload.source === 'shared' && observer ? observer : runtime;
    const result = await readTurnPage(reader, params, 60_000, view === 'transcript' ? transcriptTurn : undefined);
    const turns = Array.isArray(result?.data) ? result.data : [];
    return {
      turns,
      nextCursor: result?.nextCursor ?? null,
      backwardsCursor: result?.backwardsCursor ?? null,
      view,
      hasNotLoaded: turns.some((turn) => turn?.itemsView === 'notLoaded'),
    };
  }

  async function handoffSource({ threadId }) {
    if (typeof threadId !== 'string' || !threadId) throw badRequest('缺少 threadId');
    const { thread } = await runtime.request('thread/read', { threadId, includeTurns: false }, 4000);
    const path = thread?.path;
    if (typeof path !== 'string' || !isAbsolute(path) || !path.endsWith('.jsonl')) return { path: null };
    const home = resolve(runtime.config?.codexHome || process.env.CODEX_HOME || join(homedir(), '.codex'));
    try {
      const canonicalHome = await realpath(home);
      const file = await realpath(path);
      const inSessions = ['sessions', 'archived_sessions'].some(dir => {
        const part = relative(join(canonicalHome, dir), file);
        return part && !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
      });
      if (!inSessions || !file.endsWith('.jsonl')) return { path: null };
      const info = await stat(file);
      if (!info.isFile() || !info.size) return { path: null };
      await access(file, constants.R_OK);
      return { path: file, cwd: thread.cwd };
    } catch { return { path: null }; }
  }

  async function readThreadMeta(payload) {
    if (!payload.threadId) throw badRequest('缺少 threadId');
    const threadId = String(payload.threadId);
    const result = await runtime.request('thread/read', { threadId, includeTurns: false });
    if (!result?.thread) throw badRequest('线程不存在');
    const nav = await navigation?.snapshot();
    const meta = { ...mapThread(result.thread), ...classifyPinnedThread(result.thread, nav?.classify(result.thread), store) };
    const readState = result.readState ?? null;
    if (payload.countTurns === false) return { ...meta, readState, presence: presenceOf(threadId) };
    let count = 0;
    let cursor = null;
    let pages = 0;
    let truncated = false;
    do {
      const page = await readTurnPage(
        runtime,
        { threadId, limit: 100, itemsView: 'summary', sortDirection: 'desc', ...(cursor ? { cursor } : {}) },
        60_000,
      );
      count += Array.isArray(page?.data) ? page.data.length : 0;
      cursor = page?.nextCursor ?? null;
      pages += 1;
      if (pages >= 5 && cursor) {
        truncated = true;
        break;
      }
    } while (cursor);
    return { ...meta, readState, turnCount: count, turnCountTruncated: truncated, presence: presenceOf(threadId) };
  }

  async function markRead(payload) {
    const { threadId, expectedRevision } = payload;
    if (typeof threadId !== 'string' || !threadId || typeof expectedRevision !== 'string' || !expectedRevision) {
      throw badRequest('缺少会话 ID 或未读版本');
    }
    return runtime.request('thread/readState/update', { threadId, expectedRevision, operation: { type: 'read' } });
  }

  async function listModels(payload) {
    const result = await runtime.request('model/list', { limit: clampLimit(payload.limit, 100) }, 60_000);
    const data = (Array.isArray(result?.data) ? result.data : []).map((model) => ({
      id: model.id,
      model: model.model ?? model.id,
      displayName: model.displayName ?? model.id,
      description: model.description ?? '',
      isDefault: Boolean(model.isDefault),
      hidden: Boolean(model.hidden),
      serviceTiers: model.serviceTiers ?? [],
      defaultReasoningEffort: model.defaultReasoningEffort ?? null,
      reasoningEfforts: (model.supportedReasoningEfforts ?? [])
        .map((effort) => (typeof effort === 'string' ? effort : effort?.reasoningEffort ?? effort?.effort ?? null))
        .filter(Boolean),
    }));
    return { data, nextCursor: result?.nextCursor ?? null };
  }

  async function updateSettings(payload) {
    if (!payload.threadId) throw badRequest('缺少 threadId');
    if (!runtime.isOwned(String(payload.threadId))) throw badRequest('尚未接入该会话', 'not-owned');
    const params = { threadId: String(payload.threadId) };
    if (payload.model) params.model = String(payload.model);
    if (payload.effort) params.effort = String(payload.effort);
    if (payload.summary) params.summary = String(payload.summary);
    const current = runtime.owns.get(params.threadId);
    if (payload.mode !== undefined) {
      if (!['default', 'plan'].includes(payload.mode) || !current?.model) throw badRequest('无效的协作模式或缺少当前模型');
      params.collaborationMode = { mode: payload.mode, settings: {
        model: params.model || current.model, reasoning_effort: params.effort || current.effort || null, developer_instructions: null,
      } };
    }
    if (payload.serviceTier !== undefined) {
      if (payload.serviceTier !== null) {
        const { data } = await listModels({});
        const model = data.find(entry => [entry.id, entry.model].includes(params.model || current?.model));
        if (!model?.serviceTiers.some(tier => tier.id === payload.serviceTier)) throw badRequest('当前模型不支持该服务档位');
      }
      params.serviceTier = payload.serviceTier;
    }
    const reviewer = payload.approvalsReviewer;
    if (reviewer !== undefined) {
      if (!['default', 'user', 'auto_review'].includes(reviewer)) throw badRequest('无效的审批方式');
      params.approvalsReviewer = reviewer;
      if (reviewer === 'default') {
        const cwd = runtime.owns.get(params.threadId)?.cwd;
        const { config } = await runtime.request('config/read', { cwd });
        params.approvalsReviewer = config.approvals_reviewer ?? 'user';
      }
      if (approvals.snapshot().some(request => request.threadId === params.threadId)) throw badRequest('请先处理当前待审批请求，再切换审批方式', 'approval-pending');
    }
    await runtime.request('thread/settings/update', params, 60_000);
    const { threadId, collaborationMode, ...settings } = params;
    if (collaborationMode) settings.mode = collaborationMode.mode;
    if (reviewer !== undefined) store.set(threadId, { approvalsReviewer: reviewer === 'default' ? null : reviewer });
    runtime.owns.set(threadId, { ...runtime.owns.get(threadId), ...settings });
    hub.push('presence/changed', { threadId, presence: presenceOf(threadId) });
    return { ok: true, threadId, ...settings, settings, presence: presenceOf(threadId) };
  }

  async function resumeThread(payload) {
    if (!payload.threadId) throw badRequest('缺少 threadId');
    const threadId = String(payload.threadId);
    const params = { threadId };
    const record = store.get(threadId);
    if (record.approvalsReviewer) params.approvalsReviewer = record.approvalsReviewer;
    if (payload.approvalPolicy) params.approvalPolicy = payload.approvalPolicy;
    if (payload.sandbox) params.sandbox = payload.sandbox;
    if (payload.model) params.model = payload.model;
    try {
      let result;
      try {
        result = await runtime.request('thread/resume', params, 60_000);
      } catch (error) {
        // VS Code supplies this named profile at launch. A standalone server
        // cannot reconstruct its writable roots, so require approval for writes.
        if (params.sandbox || error?.code !== -32600 ||
            !error.message?.includes('Could not load saved permission profile `vscode-workspace`')) throw error;
        result = await runtime.request('thread/resume', {
          ...params, sandbox: 'read-only', approvalPolicy: params.approvalPolicy ?? 'on-request',
        }, 60_000);
      }
      if (result?.thread?.id !== threadId) throw badRequest('thread/resume 返回了不同的线程', 'resume-mismatch');
      const settings = threadSettings(result, params.approvalsReviewer ? { approvalsReviewer: params.approvalsReviewer } : {});
      runtime.owns.set(threadId, { resumedAt: Date.now(), cwd: result.thread.cwd, ...settings });
      // A previous panel instance may have persisted an acknowledged turn as
      // unsafe before it received the terminal event. Recheck that exact turn
      // when the chat is resumed so a completed or interrupted chat is writable
      // again without requiring a manual refresh first.
      if (store.get(threadId).resumeSafe === false && store.get(threadId).lastTurnId) {
        try { await reconcile({ threadId }); } catch { /* keep the safety lock when verification is unavailable */ }
      }
      store.set(threadId, { resumeSafe: store.get(threadId).resumeSafe !== false, owner: 'panel', reopenedAt: Date.now() });
      hub.push('presence/changed', { threadId, presence: presenceOf(threadId) });
      return { thread: mapThread(result.thread), settings, presence: presenceOf(threadId), approvalsReviewer: settings.approvalsReviewer };
    } catch (error) {
      const message = String(error?.message ?? error);
      if (/active writer/i.test(message)) {
        throw badRequest('此聊天正在其他客户端中使用，请先停止或关闭那里的会话再试', 'active-writer');
      }
      throw error;
    }
  }

  async function releaseThread(payload) {
    const threadId = payload?.threadId ? String(payload.threadId) : null;
    if (threadId) runtime.owns.delete(threadId);
    if (threadId) hub.push('presence/changed', { threadId, presence: presenceOf(threadId) });
    return {
      released: threadId ? [threadId] : [],
      note: '本面板已断开此聊天。需要交给其他客户端时，请在连接菜单中释放运行时。',
    };
  }

  async function releaseAll() {
    const released = [...runtime.owns.keys()];
    const snapshot = await runtime.restart();
    return { released, snapshot };
  }

  async function sendTurn(payload, receipt) {
    const threadId = String(payload?.threadId ?? '');
    const text = String(payload?.text ?? '');
    if (!threadId) throw badRequest('缺少 threadId');
    if (sending.has(threadId)) throw badRequest('该线程正在发送', 'send-in-progress');
    sending.add(threadId);
    try {
      const input = messageInput(text, payload.images);
      if (!input.length) throw badRequest('消息内容为空');
      const record = store.get(threadId);
      if (record.resumeSafe === false) {
        throw badRequest(record.lastTurnId ? '上一轮已发送，尚未核实结束；请使用补充、排队或「刷新核对」' : '上一次发送结果未确认（unsafe）：请先「刷新核对」，本面板不会自动重发', 'unsafe');
      }
      if (!runtime.isOwned(threadId)) throw badRequest('请先进入会话', 'not-owned');
      if (receipt && (hub.threadState(threadId).running || hub.threadState(threadId).threadStatus === 'active')) {
        throw badRequest('会话正在运行，请对当前轮次追加指令或等待完成', 'turn-active');
      }
      activeTurns.add(threadId);
      const requestReceipts = receipt ? { ...record.requestReceipts, [receipt.requestId]: receipt } : null;
      const newThread = runtime.owns.get(threadId)?.newThread;
      try {
        store.set(threadId, { resumeSafe: false, lastTurnId: null, pendingText: receipt ? '' : text, completionTurnId: null, unsafeAt: Date.now(), ...(requestReceipts ? { requestReceipts } : {}) });
      } catch (error) {
        activeTurns.delete(threadId);
        throw error;
      }
      hub.push('presence/changed', { threadId, presence: presenceOf(threadId) });
      try {
        const result = await runtime.request('turn/start', { threadId, input }, 60_000);
        const turnId = result?.turn?.id ?? null;
        if (!turnId) throw new Error('turn/start 未返回轮次 ID');
        if (newThread && !newThread.preview && text.trim()) {
          newThread.preview = text.trim().slice(0, 500);
          if (!newThread.name) hub.push('thread/preview/updated', { threadId, title: mapThread(newThread).title });
        }
        const completed = Boolean(turnId && store.get(threadId).completionTurnId === turnId);
        store.set(threadId, { lastTurnId: turnId, resumeSafe: completed,
          ...(requestReceipts ? { requestReceipts: { ...requestReceipts, [receipt.requestId]: { ...receipt, turnId } } } : {}) });
        hub.push('presence/changed', { threadId, presence: presenceOf(threadId) });
        return { turnId, resumeSafe: completed };
      } catch (error) {
        if (!hub.threadState(threadId).running) activeTurns.delete(threadId);
        throw badRequest(`发送结果不确定：${error?.message ?? error}。已保留草稿，不会自动重发；请刷新核对。`, 'unsafe-send');
      }
    } finally {
      sending.delete(threadId);
      // A rejected request must stop looking pending to event consumers as well.
      hub.push('presence/changed', { threadId, presence: presenceOf(threadId) });
    }
  }

  async function reconcile(payload) {
    const threadId = String(payload?.threadId ?? '');
    if (!threadId) throw badRequest('缺少 threadId');
    const record = store.get(threadId);
    if (record.resumeSafe === false && record.lastTurnId) {
      let cursor = null;
      for (let page = 0; page < 5; page++) {
        const result = await runtime.request('thread/turns/list', { threadId, limit: 100, itemsView: 'summary', sortDirection: 'desc', ...(cursor ? { cursor } : {}) });
        const turn = (result?.data ?? []).find((item) => item.id === record.lastTurnId);
        if (turn) {
          if (['completed', 'failed', 'interrupted'].includes(turn.status)) store.set(threadId, { resumeSafe: true, lastStatus: turn.status });
          break;
        }
        cursor = result?.nextCursor;
        if (!cursor) break;
      }
    }
    const presence = presenceOf(threadId);
    hub.push('presence/changed', { threadId, presence });
    return presence;
  }

  async function steerTurn(payload) {
    const threadId = String(payload?.threadId ?? '');
    const input = messageInput(String(payload?.text ?? ''), payload?.images);
    if (!threadId || !input.length) throw badRequest('缺少会话 ID 或消息内容');
    if (!runtime.isOwned(threadId)) throw badRequest('尚未接入该会话', 'not-owned');
    const state = hub.threadState(threadId);
    if (!state.turnId || !state.running) throw badRequest('当前没有运行中的轮次，无法插话', 'no-active-turn');
    if (payload.expectedTurnId && payload.expectedTurnId !== state.turnId) throw badRequest('当前轮次已改变，请刷新后再操作', 'stale-turn');
    const result = await runtime.request(
      'turn/steer',
      { threadId, expectedTurnId: state.turnId, input },
      30_000,
    );
    return { turnId: result?.turnId ?? state.turnId };
  }

  async function interruptTurn(payload) {
    const threadId = String(payload?.threadId ?? '');
    if (!threadId) throw badRequest('缺少 threadId');
    if (!runtime.isOwned(String(payload.threadId))) throw badRequest('尚未接入该会话', 'not-owned');
    const state = hub.threadState(threadId);
    if (!state.turnId || (payload.expectedTurnId && !state.running)) throw badRequest('当前没有运行中的轮次', 'no-active-turn');
    if (payload.expectedTurnId && payload.expectedTurnId !== state.turnId) throw badRequest('当前轮次已改变，请刷新后再操作', 'stale-turn');
    await runtime.request('turn/interrupt', { threadId, turnId: state.turnId }, 30_000);
    return { turnId: state.turnId };
  }

  async function queueAdd(payload) {
    const threadId = String(payload?.threadId ?? '');
    const input = messageInput(String(payload?.text ?? ''), payload?.images);
    if (!threadId || !input.length) throw badRequest('缺少会话 ID 或消息内容');
    if (!runtime.isOwned(String(payload.threadId))) throw badRequest('尚未接入该会话', 'not-owned');
    const result = await runtime.request(
      'thread/queue/add',
      {
        threadId,
        clientUserMessageId: payload.clientUserMessageId ?? randomUUID(),
        input,
      },
      30_000,
    );
    return { submission: result?.queuedSubmission ?? null };
  }

  async function queueList(payload) {
    const threadId = String(payload?.threadId ?? '');
    if (!threadId) throw badRequest('缺少 threadId');
    const result = await runtime.request('thread/queue/list', { threadId }, 30_000);
    return { data: result?.data ?? [] };
  }

  async function queueDelete(payload) {
    const threadId = String(payload?.threadId ?? '');
    const queuedSubmissionId = String(payload?.queuedSubmissionId ?? '');
    if (!threadId || !queuedSubmissionId) throw badRequest('缺少会话 ID 或队列消息 ID');
    if (!runtime.isOwned(threadId)) throw badRequest('尚未接入该会话', 'not-owned');
    return runtime.request('thread/queue/delete', { threadId, queuedSubmissionId }, 30_000);
  }

  function eventBatch(events, full = false, baseline = false) {
    const runtimeChanged = events.some(event => event.method === 'runtime/changed');
    const fullPresence = full || runtimeChanged;
    const ids = fullPresence
      ? [...hub.buffers.keys(), ...hub.turnState.keys(), ...runtime.owns.keys()]
      : events.map(event => event.params?.threadId);
    const presence = Object.fromEntries([...new Set(ids)].filter(id => id && id !== '(global)').map(id => [id, presenceOf(id)]));
    return {
      events, lastSeq: hub.lastSeq, streamId: hub.streamId, presence, fullPresence,
      ...(baseline ? { activeTurns: Object.fromEntries(Object.keys(presence).flatMap(id => {
        const { turnId } = hub.threadState(id);
        return presence[id].running && turnId ? [[id, turnId]] : [];
      })) } : {}),
      ...(localActivity && (full || events.some(event => event.method === 'observer/localActivity')) ? { localActivity: localActivity.snapshot() } : {}),
      ...(full || runtimeChanged || events.some(event => event.method.startsWith('approval/')) ? { pendingApprovals: approvals.snapshot() } : {}),
      ...(full || runtimeChanged ? { health: runtime.snapshot() } : {}),
    };
  }

  async function pollEvents(payload) {
    const threadId = payload?.threadId ? String(payload.threadId) : null;
    const timeoutMs = Math.max(0, Math.min(Number(payload?.timeoutMs ?? 15_000) || 0, 30_000));
    const since = Number(payload?.since ?? 0);
    const streamId = payload?.streamId;
    let recovery = hub.recover(since, streamId, threadId);
    if (!recovery.events.length && !recovery.baseline && timeoutMs > 0) {
      const stop = localActivity?.subscribe();
      try {
        await hub.waitForEvent(timeoutMs);
        recovery = hub.recover(since, streamId, threadId);
      }
      finally { stop?.(); }
    }
    return { ...eventBatch(recovery.events, true, recovery.baseline), reset: recovery.reset };
  }

  async function presencePayload(payload) {
    const ids = Array.isArray(payload?.threadIds) ? payload.threadIds.map(String) : [...runtime.owns.keys()];
    const out = {};
    for (const id of ids) out[id] = presenceOf(id);
    return { presence: out, owned: [...runtime.owns.keys()] };
  }

  async function approvalDecide(payload) {
    const requestId = String(payload?.requestId ?? '');
    const decision = payload?.decision;
    if (!requestId || decision === undefined || decision === null) throw badRequest('缺少 requestId 或 decision');
    return approvals.decide(requestId, decision);
  }

  async function uploadImage(payload) {
    const data = String(payload?.dataBase64 ?? '');
    if (!data) throw badRequest('缺少图片数据');
    const safeName = String(payload?.name ?? 'image.png').replace(/[^\w.-]+/g, '_').slice(-64) || 'image.png';
    const dir = join(stateDir, 'uploads');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${Date.now()}-${randomUUID()}-${safeName}`);
    const buffer = Buffer.from(data, 'base64');
    if (buffer.length > MAX_BODY_BYTES / 2) throw badRequest('图片过大（上限 4 MiB）', 'too-large');
    writeFileSync(file, buffer);
    return { path: file, name: safeName, size: buffer.length };
  }

  async function changeProject(payload, action) {
    const projectId = payload?.projectId;
    const snapshot = await navigation?.snapshot();
    const project = snapshot?.value.projects.find(project => project.id === projectId && project.nativeId);
    if (!project) throw badRequest('项目不存在或当前 Codex 版本不支持此项目', 'unknown-project');
    if (changingProjects.has(project.nativeId)) throw badRequest('项目正在处理其他操作，请稍后重试', 'project-busy');
    changingProjects.add(project.nativeId);
    try {
      return await action(project);
    } finally {
      changingProjects.delete(project.nativeId);
    }
  }

  async function editProject(payload) {
    return changeProject(payload, async project => {
      const params = { projectId: project.nativeId };
      if (payload.name !== undefined) {
        if (typeof payload.name !== 'string' || !payload.name.trim()) throw badRequest('项目名称不能为空');
        params.name = payload.name.trim();
      }
      if (payload.roots !== undefined) {
        if (!Array.isArray(payload.roots) || payload.roots.some(path => typeof path !== 'string' || !isAbsolute(path) || path.includes('\0'))) {
          throw badRequest('项目目录必须是绝对路径');
        }
        params.roots = payload.roots.map(path => ({ path }));
      }
      if (params.name === undefined && params.roots === undefined) throw badRequest('缺少项目名称或目录');
      const result = await runtime.request('project/update', params);
      const { name, roots } = result.project;
      navigation.invalidate?.();
      return { project: { id: project.id, nativeId: project.nativeId, name, roots: roots.map(root => root.path) } };
    });
  }

  async function removeProject(payload) {
    return changeProject(payload, async project => {
      // Codex clears project membership without deleting member threads or their working directories.
      await runtime.request('project/delete', { projectId: project.nativeId });
      navigation.invalidate?.();
      return { projectId: project.id, removed: true };
    });
  }

  async function collectArchiveCandidates(filter) {
    const threads = new Map();
    const seen = new Set();
    let cursor;
    do {
      const result = await runtime.request('thread/list', {
        ...filter, archived: false, modelProviders: [], limit: MAX_PAGE, ...(cursor ? { cursor } : {}),
      });
      if (!Array.isArray(result?.data)) throw badRequest('无法读取完整的项目聊天列表，请重试', 'project-list-incomplete');
      for (const thread of result.data) if (thread?.id) threads.set(thread.id, thread);
      cursor = result.nextCursor;
      if (cursor && seen.has(cursor)) throw badRequest('无法读取完整的项目聊天列表，请重试', 'project-list-incomplete');
      if (cursor) seen.add(cursor);
    } while (cursor);
    return [...threads.values()];
  }

  async function runningForArchive(thread) {
    const { id, status } = thread;
    if (status?.type === 'active' || hub.threadState(id).running || sending.has(id)) return true;
    if (runtime.isOwned(id)) return store.get(id).resumeSafe === false;
    const shared = await observer?.request('thread/read', { threadId: id, includeTurns: false }).catch(() => null);
    return shared?.thread?.status?.type === 'active' || Boolean(await localActivity?.inspect(thread));
  }

  async function archiveProjectChats(payload) {
    if (projects) {
      const project = projects.get(payload.projectId);
      const connected = runtime.snapshot().status === 'connected';
      const threads = connected ? (await collectArchiveCandidates({})).filter(thread => projects.resolve(thread) === project.id) : [];
      const result = await archiveCandidates(project, threads);
      if (!connected) result.failed.push({message:'Codex 未连接，未处理其聊天'});
      for (const row of projects.sessions.list()) {
        if (row.archived || projects.resolve(row)!==project.id) continue;
        if (row.running || row.status==='unknown') { result.skippedRunning++; continue; }
        try { projects.sessions.update({threadId:row.id,agentId:row.agentId,action:'archive',value:true}); result.archived++; }
        catch (err) { result.failed.push({threadId:row.id,message:err.message}); }
      }
      return result;
    }
    return changeProject(payload, async project => {
      // Gather the entire snapshot before modifying it so cursors remain valid.
      const threads = await collectArchiveCandidates({ projectId: project.nativeId });
      return archiveCandidates(project, threads);
    });
  }

  async function archiveCandidates(project, threads) {
      const result = { projectId: project.id, archived: 0, skippedRunning: 0, failed: [] };
      for (const { id } of threads) {
        try {
          const { thread } = await runtime.request('thread/read', { threadId: id, includeTurns: false });
          if (projects ? projects.resolve(thread) !== project.id : thread?.projectId !== project.nativeId) throw badRequest('聊天已移出该项目', 'project-changed');
          let running = await runningForArchive(thread);
          if (!running) {
            // Native archive also archives spawned descendants, even when they are outside the sidebar.
            const descendants = await collectArchiveCandidates({ ancestorThreadId: id, sourceKinds: ALL_THREAD_SOURCES });
            for (const descendant of descendants) {
              if (await runningForArchive(descendant)) { running = true; break; }
            }
          }
          if (running) result.skippedRunning++;
          else {
            await archiveThread({ threadId: id });
            result.archived++;
          }
        } catch (error) {
          result.failed.push({ threadId: id, code: String(error?.code ?? 'archive-failed'), message: String(error?.message ?? error) });
        }
      }
      if (result.archived) navigation?.invalidate?.();
      return result;
  }

  /* ---- lifecycle: create / rename / archive / unarchive / delete ---- */

  async function startThread(payload, fromBot = false) {
    const cwd = String(payload?.cwd ?? '').trim();
    if (!cwd || !isAbsolute(cwd)) throw badRequest('工作目录 cwd 必须是绝对路径');
    const params = { cwd, ephemeral: false };
    if (projects) {
      if (payload.projectId) projects.get(payload.projectId);
    } else if (payload.projectId) {
      const snapshot = await navigation?.snapshot();
      const project = snapshot?.value.projects.find(project => project.id === payload.projectId && project.nativeId);
      if (!project) throw badRequest('项目不存在或当前 Codex 版本不支持此项目', 'unknown-project');
      params.projectId = project.nativeId;
    } else if (fromBot) {
      const snapshot = await navigation?.snapshot({ fresh: true });
      const projectId = snapshot?.projectIdForRoot(cwd);
      if (projectId) params.projectId = projectId;
    }
    if (payload.model) params.model = String(payload.model);
    if (payload.approvalPolicy) params.approvalPolicy = payload.approvalPolicy;
    if (payload.sandbox) params.sandbox = payload.sandbox;
    const result = await runtime.request('thread/start', params, 60_000);
    const threadId = result?.thread?.id;
    if (!threadId) throw badRequest('thread/start 未返回线程');
    if (projects && payload.projectId && projects.snapshot().projects.some(p=>p.id===payload.projectId)) {
      projects.assign({threadId,projectId:payload.projectId});
    }
    const settings = threadSettings(result);
    runtime.owns.set(threadId, { resumedAt: Date.now(), cwd: result.thread.cwd ?? cwd, ...settings, newThread: result.thread });
    store.set(threadId, { resumeSafe: true, owner: 'panel', createdByPanel: true });
    hub.push('presence/changed', { threadId, presence: presenceOf(threadId) });
    if (fromBot) hub.push('thread/created', { threadId });
    return { thread: mapThread(result.thread), settings, presence: presenceOf(threadId) };
  }

  async function renameThread(payload) {
    const threadId = String(payload?.threadId ?? '');
    const nameValue = String(payload?.name ?? '').trim();
    if (!threadId || !nameValue) throw badRequest('缺少 threadId 或 name');
    await runtime.request('thread/name/set', { threadId, name: nameValue }, 30_000);
    const newThread = runtime.owns.get(threadId)?.newThread;
    if (newThread) newThread.name = nameValue;
    return { threadId, name: nameValue };
  }

  async function archiveThread(payload) {
    const threadId = String(payload?.threadId ?? '');
    if (!threadId) throw badRequest('缺少 threadId');
    await runtime.request('thread/archive', { threadId }, 30_000);
    const owned = runtime.owns.get(threadId);
    if (owned?.newThread) delete owned.newThread;
    return { threadId, archived: true };
  }

  async function unarchiveThread(payload) {
    const threadId = String(payload?.threadId ?? '');
    if (!threadId) throw badRequest('缺少 threadId');
    await runtime.request('thread/unarchive', { threadId }, 30_000);
    return { threadId, archived: false };
  }

  async function deleteThread(payload) {
    const threadId = String(payload?.threadId ?? '');
    if (!threadId) throw badRequest('缺少 threadId');
    await runtime.request('thread/delete', { threadId }, 30_000);
    runtime.owns.delete(threadId);
    return { threadId, deleted: true };
  }

  return {
    operations: { mutate, presenceOf, resumeThread, sendTurn, steerTurn, interruptTurn, reconcile,
      startBotThread: payload => startThread(payload, true) },
    health: () => ({ ...runtime.snapshot(), activeTurns: activeTurnCount() }),
    restart: () => runtime.restart(),
    'release.all': releaseAll,
    list: listThreads,
    turns: listTurns,
    'item.detail': createItemDetails(runtime, observer),
    'thread.handoffSource': handoffSource,
    read: readThreadMeta,
    'read.mark': markRead,
    models: listModels,
    settings: serialized(updateSettings),
    resume: serialized(resumeThread),
    release: serialized(releaseThread),
    send: serialized(sendTurn),
    steer: serialized(steerTurn),
    interrupt: serialized(interruptTurn),
    'queue.add': serialized(queueAdd),
    'queue.list': queueList,
    'queue.delete': serialized(queueDelete),
    eventBatch,
    events: pollEvents,
    presence: presencePayload,
    reconcile: serialized(reconcile),
    'approval.decide': approvalDecide,
    'upload.image': uploadImage,
    'project.edit': editProject,
    'project.remove': removeProject,
    'project.archiveChats': archiveProjectChats,
    'thread.pin': serialized(pinThread),
    start: startThread,
    rename: renameThread,
    archive: serialized(archiveThread),
    unarchive: serialized(unarchiveThread),
    remove: serialized(deleteThread),
  };
}
