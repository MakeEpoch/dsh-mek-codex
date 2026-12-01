import React from 'react';
import { Icon } from './icon.js';

const h = React.createElement;
const actions = new Map([
  ['started', ['开始工作', name => `${name} 开始工作`]],
  ['interacted', ['发送消息', name => `已向 ${name} 发送消息`]],
  ['completed', ['完成', name => `${name} 已完成`]],
  ['interrupted', ['中断', name => `${name} 已中断`]],
  ['resumed', ['继续工作', name => `${name} 继续工作`]],
  ['errored', ['失败', name => `${name} 执行失败`]],
  ['shutdown', ['关闭', name => `${name} 已关闭`]],
  ['callFailed', ['操作失败', name => `${name} 的协作操作失败`]],
  ['callInterrupted', ['操作中断', name => `${name} 的协作操作已中断`]],
]);

const legacyActions = new Map([
  ['spawnAgent', 'started'], ['resumeAgent', 'resumed'],
  ['sendMessage', 'interacted'], ['sendInput', 'interacted'], ['followupTask', 'interacted'],
]);
const terminalStates = new Set(['completed', 'interrupted', 'errored', 'shutdown']);

export function isCollaborationItem(item) {
  return item?.type === 'subAgentActivity' || item?.type === 'collabAgentToolCall';
}

function displayName(path, threadId) {
  const name = path?.split('/').filter(Boolean).at(-1)?.replace(/[_-]+/g, ' ').trim();
  return name ? name[0].toUpperCase() + name.slice(1) : threadId ? `子代理 ${threadId.slice(-6)}` : '子代理';
}

function accentFor(threadId) {
  let hash = 0;
  for (const character of threadId) hash = (Math.imul(31, hash) + character.codePointAt(0)) >>> 0;
  return hash % 6;
}

export function collaborationRows(items) {
  const nativeItems = items.filter(item => item.type === 'subAgentActivity');
  const nativeIds = new Set(nativeItems.map(item => item.id));
  const nativeTerminals = new Set(nativeItems
    .filter(item => terminalStates.has(item.kind))
    .map(item => `${item.agentThreadId}:${item.kind}`));
  const lastStates = new Map();
  const rows = [];
  const add = (item, threadId, kind) => {
    rows.push({ key: `${item.id}:${threadId}:${kind}`, threadId, kind });
  };

  for (const item of items) {
    if (item.type === 'subAgentActivity') {
      if (actions.has(item.kind)) add(item, item.agentThreadId, item.kind);
      continue;
    }
    if (nativeIds.has(item.id)) continue;
    const states = item.agentsStates ?? {};
    const ids = new Set([...(item.receiverThreadIds ?? []), ...Object.keys(states)]);
    if (item.status === 'failed' || item.status === 'interrupted') {
      const threadId = ids.size === 1 ? ids.values().next().value : '';
      add(item, threadId, item.status === 'failed' ? 'callFailed' : 'callInterrupted');
      continue;
    }
    if (item.status !== 'completed') continue;
    const action = legacyActions.get(item.tool);
    for (const threadId of ids) {
      if (action) add(item, threadId, action);
      const state = states[threadId]?.status;
      if (!state) continue;
      if (terminalStates.has(state) && lastStates.get(threadId) !== state && !nativeTerminals.has(`${threadId}:${state}`)) {
        add(item, threadId, state);
      }
      lastStates.set(threadId, state);
    }
  }
  return rows;
}

function AgentMarker({ threadId, name }) {
  return h('span', { className: 'cp-agent-marker', 'data-accent': accentFor(threadId), title: name, 'aria-hidden': true });
}

export function CollaborationActivity({ items, agentItems = items, rows = collaborationRows(items) }) {
  if (!rows.length) return null;

  const paths = new Map(agentItems.filter(item => item.type === 'subAgentActivity').map(item => [item.agentThreadId, item.agentPath]));
  const nameFor = threadId => displayName(paths.get(threadId), threadId);
  const textFor = row => actions.get(row.kind)[1](nameFor(row.threadId));
  const ids = [...new Set(rows.map(row => row.threadId).filter(Boolean))];
  const latest = new Map();
  for (const { threadId, kind } of rows) {
    if (kind !== 'interacted' || !latest.has(threadId)) latest.set(threadId, kind);
  }
  const grouped = new Map();
  for (const [threadId, kind] of latest) {
    if (!grouped.has(kind)) grouped.set(kind, []);
    grouped.get(kind).push(nameFor(threadId));
  }
  const summary = [...grouped].map(([kind, names]) => {
    const sample = names.slice(0, 3).join('、');
    return actions.get(kind)[1](names.length > 3 ? `${sample} 等 ${names.length} 个子代理` : sample);
  }).join(' · ');

  return h('details', { className: 'cp-collaboration-activity' },
    h('summary', null,
      h('span', { className: 'cp-agent-markers', 'aria-hidden': true },
        ids.slice(0, 5).map(threadId => h(AgentMarker, { key: threadId, threadId, name: nameFor(threadId) })),
        ids.length > 5 ? h('span', null, `+${ids.length - 5}`) : null),
      h('span', { className: 'cp-collaboration-label', title: summary }, summary),
      h(Icon, { name: 'chevron', size: 12 })),
    h('ol', { className: 'cp-collaboration-timeline', 'aria-label': '子代理活动' },
      rows.map(row => h('li', { key: row.key, className: 'cp-collaboration-event' },
        row.threadId ? h(AgentMarker, { threadId: row.threadId, name: nameFor(row.threadId) }) : null,
        h('span', null, textFor(row))))));
}
