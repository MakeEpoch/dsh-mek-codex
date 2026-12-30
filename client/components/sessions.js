import { agentLabel } from './desk.js';
import React, { useState, useEffect, useRef, useMemo } from 'react';
const h = React.createElement;
import { sourceLabel, formatTime, lowerBound } from '../helpers.js';
import { Icon } from './icon.js';
import { LOCAL_CODEX_ACCOUNT, splitCodexThreadId } from '../../shared/codex-accounts.js';

const GROUP_HEIGHT = 36;
const SECTION_HEIGHT = 28;
const THREAD_HEIGHT = 51;
const PAGINATION_HEIGHT = 42;

function RunningIndicator({ label = '进行中' }) {
  return h('span', { className: 'cp-spinner', role: 'status', 'aria-label': label, title: '进行中' });
}

function UnreadIndicator({ label = '待阅读' }) {
  return h('span', { className: 'cp-unread-dot', role: 'status', 'aria-label': label, title: label });
}

export function ThreadRow({ thread, selected, running, occupied, onSelect, standalone, onPin, onArchive, onMove, archived, actionsDisabled, accountsById, agentAccounts }) {
  const unread = Boolean(thread.readState?.firstUnread);
  const engine = thread.agentId || 'codex';
  const accountId = thread.accountId ?? (engine === 'codex' ? splitCodexThreadId(thread.id).accountId : LOCAL_CODEX_ACCOUNT);
  const account = engine === 'codex' ? accountsById?.get(accountId) : agentAccounts?.[engine]?.find(row => row.id === accountId);
  const color = account?.color || (engine === 'codex' ? (accountId === LOCAL_CODEX_ACCOUNT ? 'blue' : 'teal') : undefined);
  const canPin = onPin && !archived;
  const pinLabel = thread.pinned ? '取消置顶' : '置顶聊天';
  const archiveLabel = archived ? '取消归档' : '归档聊天';
  const action = (label, icon, invoke) => h('button', { type: 'button', className: 'cp-icon-btn', disabled: actionsDisabled,
    title: label, 'aria-label': `${label} · ${thread.title}`, onClick: invoke }, h(Icon, { name: icon, size: 14 }));
  return h('div', { className: 'cp-thread-row' },
    h('button', {
      type: 'button', className: `cp-thread${standalone ? ' cp-thread-standalone' : ''}${selected ? ' selected' : ''}`, onClick: () => onSelect(thread.id),
      'data-state':thread.state, 'aria-label':[thread.title,agentLabel(thread.agentId),thread.state].filter(Boolean).join(' · '),
      'aria-current': selected ? 'page' : undefined,
      title: `${thread.title}\n${thread.cwd} · ${sourceLabel(thread.sourceKind)} · ${formatTime(thread.updatedAt)}${unread ? ' · 待阅读' : ''}${occupied ? ' · 可能被其他客户端使用' : ''}`,
    }, h('span', { className:'cp-thread-info' },
      h('span', { className: 'cp-thread-title' }, thread.title),
      h('small', { className: 'cp-thread-meta', 'data-label': [thread.state, formatTime(thread.updatedAt)].filter(Boolean).join(' · ') },
        h('span', { className: 'cp-thread-engine', 'data-label': agentLabel(engine), 'data-agent': engine,
          'data-account-color': color, title: account?.loginLabel || account?.label }))),
      running ? h(RunningIndicator, { label: '运行中' }) : null,
      unread ? h(UnreadIndicator) : occupied ? h('span', { className: 'cp-occupied-dot', title: '可能被其他客户端使用' }) : null),
    canPin || onArchive ? h('div', { className: 'cp-thread-tools' },
      onMove ? action('移动到项目','folder',()=>onMove(thread)) : null,
      canPin ? action(pinLabel, thread.pinned ? 'unpin' : 'pin', () => onPin(thread.id, !thread.pinned)) : null,
      onArchive ? action(archiveLabel, archived ? 'unarchive' : 'archive', () => onArchive(thread.id, archived)) : null) : null);
}

export function SessionRows({ rows, accountsById, agentAccounts, selectedId, selectedProjectId, menuProjectId, runningOf, occupiedOf, onSelect, onAddProject, onNewInProject, onProjectActions, onPin, onArchive, onMove, archived, canCreate, hasMore, loadingMore, paginationPaused, paginationError, onLoadMore, resetKey, showAll }) {
  const [folded, setFolded] = useState({});
  const [expanded, setExpanded] = useState({});
  const recent = rows.find(row => row.kind === 'section' && row.cwd === 'section:chats');
  const showRecentPagination = hasMore && recent && !(folded[recent.cwd] ?? recent.defaultCollapsed);
  const visibleRows = useMemo(() => {
    const visible = []; let sectionFolded = false; let group; let count = 0;
    for (const row of rows) {
      if (row.kind === 'section') {
        visible.push(row);
        sectionFolded = row.collapsible && (folded[row.cwd] ?? row.defaultCollapsed);
        group = null;
        continue;
      }
      if (sectionFolded) continue;
      if (row.kind === 'group') {
        group = row; count = 0; visible.push(row);
        if (!(folded[row.cwd] ?? row.defaultCollapsed) && !row.count) visible.push({ kind: 'empty', cwd: row.cwd });
        continue;
      }
      if (row.standalone) { visible.push(row); group = null; continue; }
      if (folded[group?.cwd] ?? group?.defaultCollapsed) continue;
      count++;
      if (count <= 5 || expanded[group?.cwd] || showAll) visible.push(row);
      else {
        if (count === 6) visible.push({ kind: 'more', cwd: group.cwd, count: group.count - 5 });
        if (row.thread.id === selectedId) visible.push(row);
      }
    }
    return visible;
  }, [rows, folded, expanded, showAll, selectedId, runningOf]);
  const containerRef = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(480);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setViewport(el.clientHeight || 480);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (el) el.scrollTop = 0;
    setScrollTop(0);
  }, [resetKey]);

  const layout = useMemo(() => {
    let offset = 0;
    return visibleRows.map((row) => {
      const height = row.kind === 'section' ? SECTION_HEIGHT : row.kind === 'group' ? GROUP_HEIGHT : THREAD_HEIGHT;
      const entry = { row, top: offset, height };
      offset += height;
      return entry;
    });
  }, [visibleRows]);
  const total = layout.length ? layout[layout.length - 1].top + layout[layout.length - 1].height : 0;
  const canLoadMore = showRecentPagination && !loadingMore && !paginationPaused;
  const canAutoLoadMore = canLoadMore && !paginationError;

  useEffect(() => {
    if (canAutoLoadMore && total > 0 && total <= viewport) onLoadMore();
  }, [canAutoLoadMore, total, viewport, onLoadMore]);

  const onScroll = (event) => {
    const el = event.currentTarget;
    setScrollTop(el.scrollTop);
    if (canAutoLoadMore && el.scrollTop + el.clientHeight >= el.scrollHeight - 240) onLoadMore();
  };

  const start = Math.max(0, lowerBound(layout, scrollTop) - 4);
  const end = Math.min(layout.length, lowerBound(layout, scrollTop + viewport) + 6);

  return h(
    'div',
    { className: 'cp-list-scroll', ref: containerRef, onScroll },
    h(
      'div',
      { className: 'cp-list-inner', style: { height: total + (showRecentPagination ? PAGINATION_HEIGHT : 0) } },
      layout.slice(start, end).map(({ row, top, height }) =>
        h(
          'div',
          { key: row.kind === 'thread' ? `t:${row.thread.id}` : `${row.kind}:${row.cwd}`, className: 'cp-list-row', style: { top, height } },
          row.kind === 'section'
            ? h('div',{className:'cp-section-line'},row.collapsible
              ? h('button', { type: 'button', className: 'cp-nav-section cp-nav-section-toggle', 'aria-expanded': !(folded[row.cwd] ?? row.defaultCollapsed), onClick: () => setFolded(previous => ({ ...previous, [row.cwd]: !(previous[row.cwd] ?? row.defaultCollapsed) })) },
                  row.label, h(Icon, { name: 'chevron', size: 12, className: (folded[row.cwd] ?? row.defaultCollapsed) ? '' : 'cp-rotated' }))
              : h('div', { className: 'cp-nav-section' }, row.label),
              onAddProject && row.cwd==='section:projects' && h('button',{className:'cp-icon-btn','aria-label':'新建项目',title:'新建或导入项目',onClick:onAddProject},h(Icon,{name:'plus',size:16})))
            : row.kind === 'empty' ? h('div', { className: 'cp-project-empty' }, hasMore ? '继续加载历史聊天以查看' : '暂无匹配的聊天')
            : row.kind === 'group'
            ? h('div', { className: `cp-group-row${row.projectId && row.projectId === selectedProjectId ? ' current-project' : ''}${row.projectId && row.projectId === menuProjectId ? ' menu-open' : ''}` },
                h('button', { type: 'button', className: 'cp-group', title: row.roots?.join('\n') || row.label, 'aria-expanded': !(folded[row.cwd] ?? row.defaultCollapsed), onClick: () => setFolded(previous => ({ ...previous, [row.cwd]: !(previous[row.cwd] ?? row.defaultCollapsed) })) },
                  h(Icon, { name: 'chevron', size: 12, className: `cp-group-chevron${(folded[row.cwd] ?? row.defaultCollapsed) ? '' : ' cp-rotated'}` }),
                  h(Icon, { name: 'folder', size: 16, className: 'cp-group-folder' }), h('span', { className: 'cp-group-name' }, row.label),
                  row.running ? h(RunningIndicator) : null,
                  (folded[row.cwd] ?? row.defaultCollapsed) && row.unread ? h(UnreadIndicator, { label: '有待阅读的聊天' }) : null),
                row.nativeId || onProjectActions ? h('div', { className: 'cp-project-tools' },
                  row.nativeId || row.local ? h('button', { type: 'button', className: 'cp-icon-btn', disabled: !canCreate,
                    title: `在 ${row.label} 中新建聊天`, 'aria-label': `在 ${row.label} 中新建聊天`, onClick: () => {
                      setFolded(previous => ({ ...previous, [row.cwd]: false }));
                      onNewInProject(row.projectId);
                    } }, h(Icon, { name: 'plus', size: 15 })) : null,
                  onProjectActions ? h('button', { type: 'button', className: 'cp-icon-btn', disabled: !canCreate && !row.local,
                    title: `项目操作 · ${row.label}`, 'aria-label': `项目操作 · ${row.label}`, 'aria-expanded': row.projectId === menuProjectId,
                    onClick: event => onProjectActions(row, event.currentTarget) }, h(Icon, { name: 'more', size: 15 })) : null) : null)
            : row.kind === 'more'
              ? h('button', { className: 'cp-show-more', onClick: () => setExpanded(previous => ({ ...previous, [row.cwd]: true })) }, `展开显示 · ${row.count}`)
            : h(ThreadRow, {
                thread: row.thread,
                accountsById,
                agentAccounts,
                selected: row.thread.id === selectedId,
                running: runningOf?.(row.thread),
                occupied: occupiedOf(row.thread.id),
                onSelect,
                onPin,
                onArchive, onMove,
                archived,
                actionsDisabled: !canCreate,
                standalone: row.standalone,
              }),
        ),
      ),
      showRecentPagination ? h('div', { className: 'cp-list-row cp-recent-pagination', style: { top: total, height: PAGINATION_HEIGHT } },
        h('button', { type: 'button', className: 'cp-load-more', onClick: onLoadMore, disabled: !canLoadMore }, loadingMore ? '正在加载…' : '加载更多历史聊天')) : null,
    ),
  );
}
