import React, { useState, useEffect, useRef, useMemo, useLayoutEffect, useCallback } from 'react';
const h = React.createElement;
import { TURN_STATUS } from '../constants.js';
import { Markdown } from './markdown.js';
import { Icon } from './icon.js';
import { basename, lowerBound, mergeLiveItems, formatTime } from '../helpers.js';
import { reasoningHeading, reasoningText } from '../reasoning.js';
import { ImageAttachment } from './image-attachment.js';
import { CollaborationActivity, collaborationRows, isCollaborationItem } from './collaboration-activity.js';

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
    case 'commandExecution':
      return [item.command ?? '', item.aggregatedOutput ?? item.output ?? ''].filter(Boolean).join('\n');
    case 'fileChange':
      return (item.changes ?? []).map((change) => change.path ?? '').filter(Boolean).join('\n');
    case 'mcpToolCall':
      return item.output || [item.server, item.tool].filter(Boolean).join('/');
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
const completedLabels = new Map([
  ['运行命令', '运行了命令'], ['读取文件', '读取了文件'], ['编辑文件', '编辑了文件'],
  ['列出文件', '列出了文件'], ['搜索', '进行了搜索'], ['调用工具', '调用了工具'],
]);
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
      return { verb, icon, subject, path: action.path, group: verb === '读取' ? '读取文件' : verb };
    });
  }
  if (item.type === 'fileChange') {
    const changes = item.changes?.length ? item.changes : [{}];
    return changes.map(change => {
      const destination = change.kind?.move_path;
      return { verb: destination ? '移动' : changeLabels.get(change.kind?.type) ?? '变更文件',
        icon: 'edit', group: '编辑文件', subject: change.path && basename(change.path),
        path: destination ? `${change.path} → ${destination}` : change.path };
    });
  }
  const label = { mcpToolCall: '调用工具', dynamicToolCall: '调用工具', plan: '计划', webSearch: '搜索网页' }[item.type];
  return [{ verb: label ?? item.type ?? '操作', icon: 'command', subject: item.type === 'mcpToolCall' ? item.tool : undefined }];
}

function toolDetail(item, operations, standalone, key = item.id) {
  return h('details', { key, className: `cp-tool-detail${standalone ? ' cp-tool-standalone' : ''}` },
    h('summary', null,
      h('span', { className: 'cp-operation-list' }, operations.map(({ verb, icon, subject, path }, index) => {
        const label = item.status === 'completed' && standalone && verb === '运行命令'
          ? completedLabels.get(verb) : statusLabel.get(item.status)?.(verb) ?? verb;
        return h('span', { key: index, className: 'cp-operation-item' }, h(Icon, { name: icon, size: 14 }),
          h('span', { className: 'cp-operation-label', title: path ?? subject },
            label, subject ? ` ${subject}` : '', item.status && !statusLabel.has(item.status) ? ` · ${item.status}` : ''));
      })),
      h(Icon, { name: 'chevron', className: 'cp-tool-chevron', size: 12 })),
    h('pre', null, turnItemText(item)));
}

function ExecutionGroup({ items, agentItems }) {
  const tools = items.filter(item => !isCollaborationItem(item));
  const collaborators = items.filter(isCollaborationItem);
  const rows = collaborationRows(collaborators);
  const collaboration = rows.length ? h(CollaborationActivity, { items: collaborators, agentItems, rows }) : null;
  if (!tools.length) return collaboration;
  const operations = tools.map(operationRows);
  if (tools.length === 1 && !collaboration) return toolDetail(tools[0], operations[0], true);

  const categories = [...new Map(operations.flat().map(row => [row.group ?? row.verb, row.icon]))];
  const running = tools.some(item => item.status === 'inProgress');
  const completed = tools.every(item => !item.status || item.status === 'completed');
  const commandsOnly = tools.length > 1 && categories.length === 1 && categories[0][0] === '运行命令';
  const labels = commandsOnly
    ? [completed ? `运行了 ${tools.length} 条命令` : `${tools.length} 条命令`]
    : categories.map(([category]) => completed ? completedLabels.get(category) ?? category : category);
  if (collaboration) labels.push('子代理活动');
  if (running) labels.unshift('正在执行');
  const label = labels.join(' · ');
  return h('details', { key: tools[0].id, className: 'cp-execution-group' },
    h('summary', null, h(Icon, { name: categories[0]?.[1] ?? 'command', size: 14 }),
      h('span', { className: 'cp-execution-label', title: label }, label),
      h(Icon, { name: 'chevron', size: 12 })),
    tools.map((item, index) => toolDetail(item, operations[index], false, item.id ?? index)), collaboration);
}

export function TurnBlock({ turn, live, plan, working = live }) {
  const items = Array.isArray(turn?.items) ? turn.items : [];
  const inProgress = turn?.status === 'inProgress';
  const activeReasoning = live && inProgress
    ? items.findLast(item => item.type === 'reasoning' && item.reasoningActive === true)
    : null;
  const summary = reasoningText(activeReasoning?.summary).trim();
  const blocks = []; let operations = [];
  const flush = () => {
    if (operations.length) {
      blocks.push(h(ExecutionGroup, { key: `tools-${operations[0].id ?? blocks.length}`, items: operations, agentItems: items }));
    }
    operations = [];
  };
  for (const [index, item] of items.entries()) {
    if (item.type === 'reasoning') {
      if (item === activeReasoning && summary) {
        flush();
        blocks.push(h('details', { className: 'cp-reasoning', key: item.id ?? index },
          h('summary', null, reasoningHeading(item.summary) || '正在思考', h(Icon, { name: 'chevron', size: 12 })),
          h(Markdown, { text: summary })));
      }
      continue;
    }
    if (item.type === 'sleep') continue;
    if (!['userMessage', 'agentMessage'].includes(item.type)) {
      operations.push(item);
      continue;
    }
    const text = turnItemText(item);
    const images = item.type === 'userMessage' ? item.content?.filter(isImage) : null;
    if (!text.trim() && !images?.length) continue;
    flush();
    blocks.push(h('article', { key: item.id ?? index, className: `cp-message ${item.type === 'userMessage' ? 'cp-message-user' : 'cp-message-agent'}`, 'aria-label': item.type === 'userMessage' ? '用户消息' : 'Agent 回复' },
      images?.length ? h('div', { className: 'cp-attachments' }, images.map((image, index) => h(ImageAttachment, { key: index, path: image.path, url: image.url }))) : null,
      text ? h(Markdown, { text }) : null));
  }
  flush();
  const activeTool = items.some(item => item.status === 'inProgress' && !isCollaborationItem(item));
  return h('section', { className: 'cp-turn' }, ...blocks,
    plan?.plan?.length ? h('details', { className: 'cp-plan' }, h('summary', null, '执行计划'), h('ol', null, plan.plan.map((step, index) => h('li', { key: index }, step.step ?? step.text ?? step.title)))) : null,
    inProgress ? working && !summary && !activeTool ? h('div', { className: 'cp-turn-foot cp-thinking-state', role: 'status' }, '正在思考') : null
      : turn.status && turn.status !== 'completed' ? h('div', { className: 'cp-turn-foot', role: 'status' }, TURN_STATUS[turn.status] ?? turn.status) : null);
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
  return h('div', { className: 'cp-turn-slot', ref: element, style: { top } }, h(TurnBlock, { turn: row.turn, live: row.live, plan: row.plan, working: row.working }));
}

export function TurnList({ turns, liveTurn, livePlan, working, threadId, hasOlder, loadingOlder, onLoadOlder, onLatestVisible }) {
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
    const list = turns.filter(turn => turn.id !== liveTurn?.id).map(turn => ({ key: turn.id, turn }));
    if (liveTurn) list.push({ key: liveTurn.id ?? 'live', turn: liveTurn, live: true, plan: livePlan });
    if (list.length) list.at(-1).working = working;
    return list;
  }, [turns, liveTurn, livePlan, working]);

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
