import { ChatHeading } from './components/desk.js';
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { THREAD_INITIAL_PAGE_SIZE, TURNS_PAGE_SIZE } from './constants.js';
import { sourceLabel, basename, mergeLiveItems } from './helpers.js';
import { Center, ErrorBox, NoticeBox, SkeletonRows } from './components/common.js';
import { TurnList } from './components/turns.js';
import { ApprovalCard } from './components/approval.js';
import { Composer } from './components/composer.js';
import { Icon } from './components/icon.js';
import { FilePreview } from './components/file-preview.js';
import { ImagePreview } from './components/image-attachment.js';
import { FileContext } from './file-context.js';
import { useConversationSync, mergeRecentTurns } from './hooks/use-conversation-sync.js';
import { useSharedThread } from './hooks/use-shared-thread.js';
import { THREAD_WINDOW_TOPIC, threadTopic } from '../shared/thread-events.js';
import { mergeThreadWindow, prependThreadWindow, startThreadWindow } from './thread-window.js';
import { sendWarning } from './send-state.js';
import { DisclosurePopover } from './components/popover.js';
const h = React.createElement;
const sortableTurnId = /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[\da-f]{4}-[\da-f]{12}$/i;

export function Conversation({ client, threadId, title, accountLabel, connected, streaming, sharedEvents, onObservation, onReadState, occupied, runtime, live, recoveryRevision, approvals = [], models = [], notices = [], onResume, onRelease, onSend, onSteer, onInterrupt, onQueue, onQueueList, onQueueRemove, onRefreshReconcile, onDismissNotice, onDecide, onApplySettings, onRename, onPin, pinned, onArchive, onUnarchive, onDelete, archivedView, onToggleSidebar, home, desk, handoff, workspace, tabs, draftSnapshot, onDraftChange, globalBusy }) {
  const [meta, setMeta] = useState(null);
  const [legacyTurns, setTurns] = useState([]);
  const [legacyCursor, setCursor] = useState(null);
  const [history, setHistory] = useState(null);
  const windowed = typeof client.threadWindow === 'function';
  const turns = windowed ? history?.turns ?? legacyTurns : legacyTurns;
  const cursor = windowed ? history?.cursor : legacyCursor;
  const [loading, setLoading] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(draftSnapshot?.text ?? '');
  const [attachments, setAttachments] = useState(draftSnapshot?.attachments ?? []);
  const [localBusy, setLocalBusy] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [copied, setCopied] = useState(false);
  const [fileTarget, setFileTarget] = useState(null);
  const [imageTarget, setImageTarget] = useState(null);
  const [latestVisible, setLatestVisible] = useState(true);
  const attemptedRead = useRef(null);
  const [fileWidth, setFileWidth] = useState(420);
  const fileTrigger = useRef(null);
  const openFile = useCallback((target, element) => { fileTrigger.current = element; setFileTarget(target); }, []);
  const closeFile = useCallback(() => { setFileTarget(null); if (fileTrigger.current?.isConnected) fileTrigger.current.focus(); }, []);
  const openImage = useCallback((target, trigger) => setImageTarget({ ...target, trigger }), []);
  const closeImage = useCallback(() => setImageTarget(null), []);
  const fileUrl = useCallback(params => client.fileUrl({ threadId, ...params }), [client, threadId]);
  const loadRequest = useRef(null);
  const olderRequest = useRef(null);
  const olderLoaded = useRef(false);
  const cursorSource = useRef(undefined);
  const busy = localBusy || globalBusy;
  const presence = runtime?.presence ?? meta?.presence;
  const owned = Boolean(presence?.owned);
  useEffect(() => {
    if (!owned || !threadId || typeof onQueueList !== 'function') return;
    void onQueueList(threadId, { silent: true });
  }, [owned, threadId, onQueueList]);
  const topic = (windowed || !owned) && threadId && sharedEvents?.topicFamilies
    ? threadTopic(threadId, windowed ? THREAD_WINDOW_TOPIC : undefined) : null;
  const unsafe = sendWarning(presence, runtime?.unsafe);
  const pendingDraft = runtime?.pendingDraft;
  const selectedModel = presence?.model || runtime?.settings?.model || models.find(model => model.isDefault)?.id || models[0]?.id || '';
  const model = models.find(model => model.id === selectedModel || model.model === selectedModel);
  const effort = presence?.effort ?? runtime?.settings?.effort ?? model?.defaultReasoningEffort ?? null;
  const reviewer = presence?.approvalsReviewer ?? runtime?.settings?.approvalsReviewer ?? 'user';

  const load = useCallback(async () => {
    if (!threadId) return;
    loadRequest.current?.abort();
    olderRequest.current?.abort();
    olderRequest.current = null;
    const controller = new AbortController();
    loadRequest.current = controller;
    setLoading(true); setError(''); setLoadingOlder(false); setOlderError('');
    try {
      if (windowed) {
        const page = await client.threadWindow({ threadId }, controller.signal);
        if (!controller.signal.aborted) {
          setMeta(page.thread);
          setHistory(startThreadWindow(page));
        }
        return;
      }
      const [info, page] = await Promise.all([
        client.read({ threadId, countTurns: false }, controller.signal),
        client.turns({ threadId, limit: THREAD_INITIAL_PAGE_SIZE, view: 'transcript' }, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      olderLoaded.current = false;
      cursorSource.current = undefined;
      setMeta(info); setTurns([...(page.turns ?? [])].reverse()); setCursor(page.nextCursor ?? null);
    } catch (cause) { if (!controller.signal.aborted) setError(cause.message || String(cause)); }
    finally { if (!controller.signal.aborted) setLoading(false); }
  }, [client, threadId, windowed]);
  useEffect(() => {
    if (!topic) void load();
    else {
      setLoading(false);
      setLoadingOlder(false);
    }
    return () => {
      loadRequest.current?.abort();
      olderRequest.current?.abort();
      olderRequest.current = null;
    };
  }, [load, runtime?.turnCount, topic]);
  const applySnapshot = useCallback(result => {
    if (result.turns) {
      if (windowed) setHistory(previous => mergeThreadWindow(previous, result));
      else setTurns(previous => mergeRecentTurns(previous, result.turns));
    }
    if (result.thread) setMeta(previous => ({ ...previous, ...result.thread }));
  }, [windowed]);
  const eventDriven = streaming && owned;
  const legacySync = useConversationSync({
    client, threadId, enabled: !topic && connected && Boolean(meta), owned, windowed, onSnapshot: applySnapshot, eventDriven,
    completedTurnId: eventDriven ? live?.completedTurnId : undefined,
    recoveryRevision,
  });
  const sharedSync = useSharedThread({
    client, service: sharedEvents, topic: connected ? topic : null, threadId, windowed,
    onSnapshot: result => {
      applySnapshot(result);
      if (!windowed && !olderLoaded.current) {
        cursorSource.current = result.source;
        setCursor(result.nextCursor);
      }
    },
  });
  const sync = topic ? sharedSync : legacySync;
  const detailSource = sync.observation?.source;
  const loadItemDetail = useCallback((payload, signal) => client.itemDetail({ threadId, source: detailSource, ...payload }, signal),
    [client, detailSource, threadId]);
  const verified = connected && sync.observation?.verified;
  const externallyRunning = !owned && verified && sync.observation?.state === 'running';
  const observedRunning = !owned && verified ? externallyRunning : null;
  useEffect(() => {
    if (!threadId || !onObservation) return;
    onObservation(threadId, observedRunning);
    return () => onObservation(threadId, null);
  }, [threadId, observedRunning, onObservation]);
  const running = Boolean(connected && (owned && (presence?.running || live?.threadId === threadId && live?.status === 'running') || externallyRunning));
  const working = running && !approvals.length && !sync.observation?.activeFlags?.some(flag => flag === 'waitingOnApproval' || flag === 'waitingOnUserInput');
  const latestTurn = turns.at(-1);
  const firstUnread = meta?.readState?.firstUnread;
  const unreadRevision = firstUnread && meta.readState.revision;
  const unreadTurn = firstUnread?.type === 'turn' ? turns.find(turn => turn.id === firstUnread.turnId) : undefined;
  // A receipt may already refer to a newer turn than the transcript page.
  const unreadTurnLoaded = firstUnread?.type === 'threadStart' || firstUnread?.type === 'turn' && (
    unreadTurn || sortableTurnId.test(firstUnread.turnId) && sortableTurnId.test(latestTurn?.id)
      && firstUnread.turnId.toLowerCase() < latestTurn.id.toLowerCase());
  // A later interruption in stored history does not make an earlier completed reply unreadable.
  const completedReplyBeforeUnverifiedTurn = latestTurn?.status === 'unknown' && latestTurn.recordedStatus === 'interrupted'
    && unreadTurn?.status === 'completed' && unreadTurn.items?.length && unreadTurn.itemsView !== 'summary';
  const canMarkRead = connected && latestVisible && !fileTarget && !imageTarget && !running && !loading && !error && unreadTurnLoaded
    && latestTurn?.items?.length && latestTurn.itemsView !== 'summary'
    && (completedReplyBeforeUnverifiedTurn || ['completed', 'interrupted', 'failed'].includes(latestTurn.status));
  useEffect(() => {
    if (!canMarkRead || !unreadRevision || typeof client.markRead !== 'function') return;
    const mark = () => {
      if (document.hidden || attemptedRead.current === unreadRevision) return;
      attemptedRead.current = unreadRevision;
      void client.markRead({ threadId, expectedRevision: unreadRevision }).then(({ readState }) => {
        if (readState?.revision) onReadState?.(threadId, readState, unreadRevision);
      }).catch(() => {});
    };
    mark();
    document.addEventListener('visibilitychange', mark);
    return () => document.removeEventListener('visibilitychange', mark);
  }, [client, threadId, unreadRevision, canMarkRead, onReadState]);
  const displayTurns = turns.map((turn, index) => (!owned || !connected) && index === turns.length - 1 && !verified && ['interrupted', 'inProgress', 'unknown'].includes(turn.status) ? { ...turn, status: 'unknown' } : turn);
  useEffect(() => { if (threadId) onDraftChange?.(threadId, { text: draft, attachments }); }, [threadId, draft, attachments, onDraftChange]);
  const loadOlder = useCallback(async () => {
    if (!cursor || loading || olderRequest.current) return;
    const controller = new AbortController();
    olderRequest.current = controller;
    setLoadingOlder(true);
    setOlderError('');
    try {
      if (windowed) {
        const page = await client.threadWindow({ threadId, cursor, source: history.source }, controller.signal);
        if (!controller.signal.aborted) {
          setHistory(previous => previous?.cursor === cursor ? prependThreadWindow(previous, page) : previous);
        }
        return;
      }
      const page = await client.turns({
        threadId, cursor, limit: TURNS_PAGE_SIZE, view: 'transcript',
        ...(cursorSource.current === 'shared' ? { source: 'shared' } : {}),
      }, controller.signal);
      if (controller.signal.aborted) return;
      setTurns(previous => {
        const seen = new Set(previous.map(turn => turn.id));
        return [...[...(page.turns ?? [])].reverse().filter(turn => !seen.has(turn.id)), ...previous];
      });
      olderLoaded.current = true;
      setCursor(page.nextCursor ?? null);
    } catch (cause) {
      if (!controller.signal.aborted) setOlderError(cause.code === 'history-anchor-lost' ? cause.message : '更早的消息暂时无法加载');
    } finally {
      if (olderRequest.current === controller) {
        olderRequest.current = null;
        setLoadingOlder(false);
      }
    }
  }, [client, threadId, cursor, loading, windowed, history?.source]);

  const pickFiles = async files => {
    setLocalBusy(true);
    try {
      for (const file of files) {
        if (!file.type.startsWith('image/')) throw new Error('请选择图片文件');
        if (file.size > 4 * 1024 * 1024) throw new Error('每张图片不能超过 4 MiB');
        const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(',')[1]); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
        const image = await client.upload({ name: file.name, dataBase64: data, threadId });
        setAttachments(previous => [...previous, image]);
      }
    } catch (cause) { setError(`图片上传失败：${cause.message}`); }
    finally { setLocalBusy(false); }
  };
  const send = async () => {
    if (busy || unsafe || presence?.resumeSafe === false || !draft.trim() && !attachments.length) return;
    setLocalBusy(true);
    try { if (await onSend(threadId, draft, attachments)) { setDraft(''); setAttachments([]); } }
    finally { setLocalBusy(false); }
  };
  const steer = async () => {
    if (busy || !draft.trim() && !attachments.length) return;
    if (await onSteer(threadId, draft, attachments)) clearSentDraft();
  };
  const queue = async () => {
    if (busy || !draft.trim() && !attachments.length) return;
    if (await onQueue(threadId, draft, attachments)) clearSentDraft();
  };
  const clearSentDraft = () => {
    setDraft(previous => previous === draft ? '' : previous);
    setAttachments(previous => previous.filter(image => !attachments.some(sent => sent.path === image.path)));
  };
  const menuAction = (event, action) => { const el = event.currentTarget.closest('details'); if (el) el.open = false; action(); };
  const copyId = async () => { try { await navigator.clipboard.writeText(threadId); setCopied(true); } catch { setCopied(false); } };
  const snapshotCoversLive = verified && sync.observation.state === 'idle' && sync.requestedAt >= (live?.updatedAt ?? live?.startedAt ?? Infinity) && turns.some(turn => turn.id === live?.turnId);
  const recoveredTurn = (live?.recovered || windowed) && turns.find(turn => turn.id === live?.turnId);
  const liveTurn = owned && !snapshotCoversLive && live?.threadId === threadId ? { id: live.turnId ?? 'live', status: !connected ? 'unknown' : live.status === 'running' ? 'inProgress' : live.status, items: mergeLiveItems(live, recoveredTurn?.items) } : null;
  const heading = owned ? title || meta?.title : meta?.title || title;

  const headerState = approvals.length ? '待审批' : unsafe ? '待核实' : !running && threadId && meta && !owned ? '只读' : '';
  const header = h('header', { className: 'cp-chat-header' },
    h('button', { className: 'cp-icon-btn', onClick: onToggleSidebar, 'aria-label': '切换聊天列表', title: '切换聊天列表' }, h(Icon, { name: 'sidebar' })),
    h(ChatHeading, { title:heading || (threadId ? '正在打开聊天…' : 'MEK Agents'), agent:threadId && 'codex',
      cwd:meta?.cwd, project:meta?.projectName, accountLabel }),
    tabs,
    h('span', { className: 'cp-spacer' }),
    headerState && h('span', { className: 'cp-header-state cp-state', 'data-state': headerState }, headerState),
    threadId ? h(DisclosurePopover, { summary: { 'aria-label': '会话操作', title: '会话操作' }, trigger: h(Icon, { name: 'more' }) },
      h('div', { className: 'cp-popover' },
        handoff && h('button', { onClick: event => menuAction(event, () => handoff(displayTurns)) }, '交给其他 Agent…'),
        workspace && h('button', { onClick: event => menuAction(event, workspace) }, '工作空间'),
        h('button', { onClick: event => menuAction(event, () => setShowDetails(value => !value)) }, '会话详情'),
        h('button', { onClick: event => menuAction(event, () => void load()) }, '刷新聊天记录'),
        h('button', { onClick: event => menuAction(event, () => onRename(threadId)) }, '重命名'),
        onPin && !archivedView ? h('button', { disabled: !connected || busy, onClick: event => menuAction(event, () => onPin(threadId, !(pinned ?? meta?.pinned))) },
          (pinned ?? meta?.pinned) ? '取消置顶' : '置顶聊天') : null,
        h('button', { onClick: event => menuAction(event, () => archivedView ? onUnarchive(threadId) : onArchive(threadId)) }, archivedView ? '取消归档' : '归档'),
        owned ? h('button', { onClick: event => menuAction(event, () => onRelease(threadId)) }, '释放会话') : null,
        h('button', { className: 'danger', onClick: event => menuAction(event, () => onDelete(threadId)) }, '删除聊天'))) : null);

  const conversation = h('section', { className: 'cp-preview' }, header,
    showDetails ? h('div', { className: 'cp-chat-details' },
      h('span', null, `目录：${meta?.cwd ?? '—'}`), h('span', null, `来源：${sourceLabel(meta?.sourceKind)}`), h('span', null, `项目：${meta?.projectName || '无明确归属'}`),
      h('span', null, `已加载 ${turns.length} 轮`),
      h('span', { className: 'cp-thread-id' }, threadId), h('button', { className: 'cp-link', onClick: copyId }, copied ? '已复制' : '复制 ID'),
      h('span', null, owned ? '已接入本面板' : occupied ? '可能被其他客户端使用' : '历史预览')) : null,
    notices.length ? h('div', { className: 'cp-notices' }, notices.map(notice => h(NoticeBox, { key: notice.id }, notice.text))) : null,
    !threadId ? desk :
      h(React.Fragment, null,
        h('div', { className: 'cp-preview-body' }, error || !meta && sync.error ? h(ErrorBox, { message: error || sync.error, onRetry: load }) : (loading || topic && connected) && !meta ? h(SkeletonRows, { count: 5 }) : !turns.length && !liveTurn && !cursor ? h(Center, { title: '有什么想一起完成的？' }, owned ? '在下方描述任务，Codex 会在当前项目中继续。' : '继续聊天后，可以在当前项目中协作。') :
          h(TurnList, { turns: displayTurns, liveTurn, livePlan: owned ? live?.plan : null, working, threadId, hasOlder: Boolean(cursor), loadingOlder, olderError, autoPageKey: cursor ?? null, onLoadOlder: loadOlder, onLatestVisible: setLatestVisible,
            loadDetail: typeof client.itemDetail === 'function' ? loadItemDetail : undefined })),
        approvals.length ? h('div', { className: 'cp-approvals', 'aria-label': '待审批请求' }, h('div', { className: 'cp-approval-heading' }, '需要你的决定', h('span', null, `${approvals.length} 项`)), approvals.map(request => h(ApprovalCard, { key: request.requestId, request, busy, onDecide }))) : null,
        owned ? h(React.Fragment, null,
          unsafe ? h('div', { className: 'cp-unsafe-banner', role: 'status' }, h('div', null, h('strong', null, '发送结果待确认'), h('span', null, `${unsafe.message}。草稿已保留，不会自动重发。`)),
            pendingDraft ? h('button', { className: 'cp-link', onClick: () => { setDraft(pendingDraft.text ?? ''); setAttachments((pendingDraft.images ?? []).map(path => ({ path, name: basename(path) }))); } }, '恢复草稿') : null,
            h('button', { className: 'cp-btn', onClick: () => onRefreshReconcile(threadId), disabled: busy }, '刷新核对')) : null,
          h(Composer, { client, threadId, draft, setDraft, attachments, setAttachments, busy, running, settingsDisabled: !connected, blocked: presence?.resumeSafe === false || Boolean(unsafe) || !connected,
            mode: presence?.mode ?? runtime?.settings?.mode, serviceTier: presence ? presence.serviceTier : runtime?.settings?.serviceTier,
            modelLabel: model?.displayName ?? selectedModel, modelId: selectedModel, models, effort, reviewer, reviewerOverride: presence?.approvalsReviewerOverride, approvalBlocked: approvals.length > 0, queue: runtime?.queue ?? [],
            onSend: send, onSteer: steer, onQueue: queue, onQueueRemove: queuedSubmissionId => onQueueRemove?.(threadId, queuedSubmissionId), onInterrupt: () => onInterrupt(threadId), onFiles: pickFiles, onApplySettings: params => onApplySettings?.(threadId, params) })) :
          h('div', { className: 'cp-readonly-banner' }, h('div', null, h('strong', null, externallyRunning ? '正在其他客户端运行' : '只读同步'), h('span', { role: 'status' },
            !connected ? '连接已断开，当前运行状态未核实。' : sync.error ? '自动更新暂时失败，已保留消息并会重试。' : !verified ? '正在自动同步消息，实时运行状态未核实。' : sync.observation.activeFlags?.includes('waitingOnApproval') ? '等待原客户端审批，消息自动更新。' : sync.observation.activeFlags?.includes('waitingOnUserInput') ? '等待原客户端输入，消息自动更新。' : externallyRunning ? '消息自动更新，操作由原客户端处理。' : '消息自动更新，可继续此聊天。')),
            h('button', { className: 'cp-btn primary', disabled: !connected || busy || externallyRunning, onClick: () => onResume(threadId) }, '继续此聊天'))));
  return h(FileContext.Provider, { value: { openFile, openImage, fileUrl: typeof client.fileUrl === 'function' ? fileUrl : null, baseDirectory: meta?.cwd } },
    h('div', { className: 'cp-chat-workspace', inert: imageTarget ? '' : undefined }, conversation,
      fileTarget ? h(FilePreview, { key: JSON.stringify([threadId, fileTarget]), client, threadId, target: fileTarget, onClose: closeFile, width: fileWidth, setWidth: setFileWidth }) : null),
    imageTarget ? h(ImagePreview, { target: imageTarget, onClose: closeImage }) : null);
}
