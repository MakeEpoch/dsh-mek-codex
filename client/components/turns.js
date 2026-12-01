import React, { useState, useEffect, useRef, useMemo, useLayoutEffect, useCallback } from 'react';
const h = React.createElement;
import { TURN_STATUS } from '../constants.js';
import { Markdown } from './markdown.js';
import { Icon } from './icon.js';
import { basename, lowerBound, mergeLiveItems, formatTime } from '../helpers.js';
import { reasoningHeading, reasoningView } from '../reasoning.js';
import { ImageAttachment } from './image-attachment.js';

const isImage = part => part?.type === 'localImage' || part?.type === 'image';

function turnItemText(item) {
  switch (item?.type) {
    case 'userMessage':
      return (item.content ?? [])
        .filter(part => !isImage(part))
        .map((part) => {
          if (part?.type === 'text') return part.text ?? '';
          return `[${part?.type ?? '附件'}]`;
        })
        .join('\n');
    case 'agentMessage':
      return item.text ?? '';
    case 'reasoning':
      return reasoningView(item)?.text ?? '';
    case 'commandExecution':
      return [item.command ?? '', item.aggregatedOutput ?? item.output ?? ''].filter(Boolean).join('\n');
    case 'fileChange':
      return (item.changes ?? []).map((change) => change.path ?? '').filter(Boolean).join('\n');
    case 'mcpToolCall':
      return `${item.server ?? ''}/${item.tool ?? ''}`;
    case 'plan':
      return item.text ?? '';
    default:
      return '';
  }
}

const commandLabels = new Map([
  ['read', ['读取', 'file']], ['listFiles', ['列出文件', 'folder']],
  ['search', ['搜索', 'search']],
]);
const changeLabels = new Map([['add', '创建'], ['delete', '删除'], ['update', '修改']]);
const statusLabel = new Map([
  ['inProgress', verb => `正在${verb}`],
  ['completed', verb => `已${verb}`],
  ['failed', verb => `${verb}失败`],
  ['declined', verb => `已拒绝${verb}`],
  ['interrupted', verb => `${verb}已中断`],
]);

function operationRows(item) {
  if (item.type === 'commandExecution') {
    const parsed = item.commandActions ?? [];
    const actions = parsed.length === 1 || parsed.length > 1 && item.status === 'completed' ? parsed : [{}];
    return actions.map(action => {
      const [verb, icon] = commandLabels.get(action.type) ?? ['运行命令', 'command'];
      const subject = action.type === 'search' ? action.query : action.name || (action.path && basename(action.path));
      return { verb, icon, subject, path: action.path };
    });
  }
  if (item.type === 'fileChange') {
    const changes = item.changes?.length ? item.changes : [{}];
    return changes.map(change => {
      const destination = change.kind?.move_path;
      return { verb: destination ? '移动' : changeLabels.get(change.kind?.type) ?? '变更文件',
        icon: 'edit', subject: change.path && basename(change.path),
        path: destination ? `${change.path} → ${destination}` : change.path };
    });
  }
  const label = { mcpToolCall: '调用工具', dynamicToolCall: '调用工具', collabAgentToolCall: '委派任务', plan: '计划', webSearch: '搜索网页' }[item.type];
  return [{ verb: label ?? item.type ?? '操作', icon: 'command', subject: item.type === 'mcpToolCall' ? item.tool : undefined }];
}

function ExecutionGroup({ items, heading }) {
  const running = items.some(item => item.status === 'inProgress');
  return h('details', { className: 'cp-execution-group' },
    h('summary', null, h(Icon, { name: 'command', size: 15 }),
      h('span', { className: 'cp-execution-label' }, heading || `${running ? '正在执行' : '执行了'} ${items.length} 项操作`),
      h(Icon, { name: 'chevron', size: 12 })),
    items.map((item, index) => h('details', { className: 'cp-tool-detail', key: item.id ?? index },
      h('summary', null, h('span', { className: 'cp-operation-list' },
        operationRows(item).map(({ verb, icon, subject, path }, actionIndex) =>
          h('span', { key: actionIndex, className: 'cp-operation-item' }, h(Icon, { name: icon, size: 14 }),
            h('span', { className: 'cp-operation-label', title: path ?? subject },
              statusLabel.get(item.status)?.(verb) ?? verb, subject ? ` ${subject}` : '',
              item.status && !statusLabel.has(item.status) ? ` · ${item.status}` : ''))))),
      h('pre', null, turnItemText(item)))));
}

export function TurnBlock({ turn, live, plan }) {
  const items = Array.isArray(turn?.items) ? turn.items : [];
  const activeReasoning = live && turn?.status === 'inProgress'
    ? items.findLast(item => item.type === 'reasoning' && item.reasoningActive === true)
    : null;
  const blocks = []; let tools = [], heading;
  const flush = () => {
    if (tools.length) blocks.push(h(ExecutionGroup, { key: `tools-${blocks.length}`, items: tools, heading }));
    tools = [];
    heading = undefined;
  };
  for (const [index, item] of items.entries()) {
    if (item.type === 'reasoning' && item !== activeReasoning) {
      const label = reasoningHeading(item.summary);
      if (label) { flush(); heading = label; }
      continue;
    }
    if (item === activeReasoning && !reasoningView(item)) continue;
    if (!['userMessage', 'agentMessage', 'reasoning'].includes(item.type)) { tools.push(item); continue; }
    flush();
    const text = turnItemText(item);
    if (item.type === 'reasoning') {
      blocks.push(h('details', { className: 'cp-reasoning', open: true, key: item.id ?? index },
        h('summary', null, reasoningHeading(item.summary) || reasoningView(item).label, h(Icon, { name: 'chevron', size: 12 })), h(Markdown, { text })));
    } else {
      const images = item.type === 'userMessage' ? item.content?.filter(isImage) : null;
      blocks.push(h('article', { key: item.id ?? index, className: `cp-message ${item.type === 'userMessage' ? 'cp-message-user' : 'cp-message-agent'}`, 'aria-label': item.type === 'userMessage' ? '用户消息' : 'Codex 回复' },
        images?.length ? h('div', { className: 'cp-attachments' }, images.map((image, index) => h(ImageAttachment, { key: index, path: image.path, url: image.url }))) : null,
        text ? h(Markdown, { text }) : null));
    }
  }
  flush();
  return h('section', { className: 'cp-turn' }, ...blocks,
    plan?.plan?.length ? h('details', { className: 'cp-plan' }, h('summary', null, '执行计划'), h('ol', null, plan.plan.map((step, index) => h('li', { key: index }, step.step ?? step.text ?? step.title)))) : null,
    turn.status && turn.status !== 'completed' ? h('div', { className: 'cp-turn-foot', role: 'status' }, live && turn.status === 'inProgress' ? h('span', { className: 'cp-spinner' }) : null, TURN_STATUS[turn.status] ?? turn.status) : null);
}

function MeasuredTurn({ row, top, heightsRef, onHeightChange }) {
  const element = useRef(null);
  useLayoutEffect(() => {
    const el = element.current;
    if (!el) return;
    const measure = () => {
      const height = el.offsetHeight;
      if (!height) return;
      const previous = heightsRef.current.get(row.key);
      if (previous === undefined || Math.abs(previous - height) > 1) {
        heightsRef.current.set(row.key, height);
        onHeightChange();
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [row.key, heightsRef, onHeightChange]);
  return h('div', { className: 'cp-turn-slot', ref: element, style: { top } }, h(TurnBlock, { turn: row.turn, live: row.live, plan: row.plan }));
}

export function TurnList({ turns, liveTurn, livePlan, threadId, hasOlder, loadingOlder, onLoadOlder, onLatestVisible }) {
  const containerRef = useRef(null);
  const heightsRef = useRef(new Map());
  const anchorRef = useRef(null);
  const stickBottomRef = useRef(true);
  const programmaticRef = useRef(false);
  const [heightsVersion, setHeightsVersion] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);
  const [away, setAway] = useState(false);
  useEffect(() => { onLatestVisible?.(!away); }, [onLatestVisible, away]);
  const onHeightChange = useCallback(() => setHeightsVersion(value => value + 1), []);

  useEffect(() => {
    stickBottomRef.current = true;
    heightsRef.current = new Map();
    anchorRef.current = null;
    programmaticRef.current = false;
    setHeightsVersion((value) => value + 1);
  }, [threadId]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => setViewport(el.clientHeight || 600);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const rows = useMemo(() => {
    const list = turns.filter(turn => turn.id !== liveTurn?.id).map((turn) => ({ key: turn.id, turn }));
    if (liveTurn) list.push({ key: liveTurn.id ?? 'live', turn: liveTurn, live: true, plan: livePlan });
    return list;
  }, [turns, liveTurn, livePlan]);

  const estimate = 220;
  const layout = useMemo(() => {
    let offset = 0;
    return rows.map((row) => {
      const height = heightsRef.current.get(row.key) ?? estimate;
      const entry = { row, top: offset, height };
      offset += height;
      return entry;
    });
  }, [rows, heightsVersion]);
  const total = layout.length ? layout[layout.length - 1].top + layout[layout.length - 1].height : 0;

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const programmatic = (top) => {
      programmaticRef.current = true;
      el.scrollTop = top;
      setScrollTop(el.scrollTop);
    };
    if (anchorRef.current && rows.length > 0) {
      const { turnId, offset } = anchorRef.current;
      const entry = layout.find((item) => item.row.turn.id === turnId);
      if (entry) programmatic(entry.top - offset);
      return;
    }
    if (stickBottomRef.current && rows.length > 0) programmatic(Math.max(0, el.scrollHeight - el.clientHeight));
  }, [rows, heightsVersion]);

  const onScroll = (event) => {
    const el = event.currentTarget;
    setScrollTop(el.scrollTop);
    if (programmaticRef.current) {
      programmaticRef.current = false;
      return;
    }
    anchorRef.current = null;
    stickBottomRef.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 160;
    setAway(!stickBottomRef.current);
    if (hasOlder && !loadingOlder && el.scrollTop <= 80) {
      const first = layout.find((entry) => entry.top + entry.height > el.scrollTop);
      anchorRef.current = first ? { turnId: first.row.turn.id, offset: first.top - el.scrollTop } : null;
      onLoadOlder();
    }
  };

  const start = Math.max(0, lowerBound(layout, scrollTop) - 3);
  const end = Math.min(layout.length, lowerBound(layout, scrollTop + viewport) + 3);

  return h(
    'div',
    { className: 'cp-turn-scroll', ref: containerRef, onScroll, onToggleCapture: () => { stickBottomRef.current = false; }, 'aria-label': '聊天记录' },
    loadingOlder ? h('div', { className: 'cp-history-loading', role: 'status' }, '正在加载更早的消息…') : null,
    h(
      'div',
      { className: 'cp-turn-inner', style: { height: total } },
      layout.slice(start, end).map(({ row, top }) => h(MeasuredTurn, { key: row.key, row, top, heightsRef, onHeightChange })),
    ),
    away ? h('button', { className: 'cp-jump-bottom', 'aria-label': '回到最新消息', onClick: () => { const el = containerRef.current; if (el) { el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight); setScrollTop(el.scrollTop); } stickBottomRef.current = true; setAway(false); } }, h(Icon, { name: 'down', size: 16 }), '最新消息') : null,
  );
}
