import React from 'react';
import { basename, formatTime } from '../helpers.js';
import { Icon } from './icon.js';
const h = React.createElement;
const OPEN_TABS_KEY = 'dsh-mek-codex.open-tabs';

function storedTabIds() {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(OPEN_TABS_KEY) || '[]');
    return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

const labels = new Map([
  ['codex', 'Codex'],
  ['claude', 'Claude Code'],
  ['grok', 'Grok'],
  ['agy', 'Antigravity'],
  ['gemini', 'Gemini CLI'],
  ['opencode', 'OpenCode'],
  ['pi', 'Pi'],
]);
export function agentLabel(id) {
  return labels.get(id) || id || 'Codex';
}

export function taskState(thread, running, awaiting) {
  if (awaiting || thread.status === 'waiting-approval') return '待审批';
  if (running) return '运行中';
  if (thread.status === 'unknown') return '待核实';
  if (thread.status === 'failed') return '失败';
  if (thread.readState?.firstUnread) return '未读';
  return '';
}

export function Desk({ threads, projects, select, filtered, reset }) {
  const [limits, setLimits] = React.useState({});
  const recent = [...threads].sort((a, b) => b.updatedAt - a.updatedAt);
  const active = recent.filter((t) => t.state);
  const idle = recent.filter((t) => !t.state);
  function section(title, rows) {
    if (!rows.length) return null;
    const limit = limits[title] || 6;
    return h(
      'section',
      null,
      h('h2', null, title),
      rows.slice(0, limit).map((t) => {
        const project = projects.find((p) => p.id === t.projectId);
        return h(
          'button',
          { className: 'cp-task', key: t.id, onClick: () => select(t.id) },
          h(
            'i',
            { className: 'cp-agent-mark', 'data-agent': t.agentId || 'codex' },
            h(Icon, { name: 'command', size: 17 }),
          ),
          h(
            'span',
            { className: 'cp-task-info' },
            h('strong', null, t.title),
            h(
              'small',
              { title: t.cwd },
              [project?.name || basename(t.cwd), agentLabel(t.agentId)].filter(Boolean).join(' · '),
            ),
          ),
          t.state && h('span', { className: 'cp-state', 'data-state': t.state }, t.state),
          h('time', null, formatTime(t.updatedAt)),
          h(Icon, { name: 'chevron', size: 14 }),
        );
      }),
      rows.length > limit &&
        h(
          'button',
          { className: 'cp-link', onClick: () => setLimits((prev) => ({ ...prev, [title]: limit + 12 })) },
          '显示更多（还剩 ' + (rows.length - limit) + ' 条）',
        ),
    );
  }
  return h(
    'div',
    { className: 'cp-desk' },
    h(
      'div',
      null,
      h('h1', null, filtered ? '筛选结果' : '工作台'),
      filtered && h('button', { className: 'cp-link', onClick: reset }, '清除筛选'),
      section('正在进行与待处理', active),
      section('最近聊天', idle),
      !recent.length &&
        h(
          'p',
          null,
          filtered ? '没有匹配的聊天' : '点击侧栏「项目」旁的 + 添加项目，再点项目名称旁的 + 新建聊天。',
        ),
    ),
  );
}

export function ChatHeading({ title, cwd, project, agent, state }) {
  return h(
    React.Fragment,
    null,
    h(
      'div',
      { className: 'cp-chat-heading' },
      h('h2', { title }, title),
      agent &&
        h('span', { title: cwd }, [agentLabel(agent), project || basename(cwd)].filter(Boolean).join(' · ')),
    ),
    h('span', { className: 'cp-spacer' }),
    state && h('span', { className: 'cp-state', 'data-state': state }, state),
  );
}

export function ChatTabs({ tasks, projects = [], selectedId, select, drafts, closeCurrentRef }) {
  const [ids, setIds] = React.useState(storedTabIds);
  const current = React.useRef(null);
  React.useEffect(() => {
    if (selectedId) setIds((prev) => (prev.includes(selectedId) ? prev : [...prev, selectedId]));
  }, [selectedId]);
  React.useEffect(() => {
    try { globalThis.localStorage?.setItem(OPEN_TABS_KEY, JSON.stringify(ids)); } catch { /* storage is optional */ }
  }, [ids]);
  // Only offer tabs backed by the current list. A removed or archived thread
  // must not be reopened from an old snapshot.
  const threads = new Map(tasks.map((t) => [t.id, t]));
  const tabs = ids.map((id) => threads.get(id)).filter(Boolean);
  const selected = tabs.find((tab) => tab.id === selectedId);
  const selectedProject = selected && projects.find((project) => project.id === selected.projectId);
  const selectedMeta = selected && [
    agentLabel(selected.agentId),
    selectedProject?.name || basename(selected.cwd),
  ].filter(Boolean).join(' · ');
  React.useEffect(() => {
    current.current?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }, [selectedId, tabs.length]);
  function close(index) {
    const id = tabs[index].id;
    setIds((prev) => prev.filter((key) => key !== id));
    if (selectedId === id) select((tabs[index + 1] || tabs[index - 1])?.id || null);
  }
  React.useEffect(() => {
    if (!closeCurrentRef) return undefined;
    closeCurrentRef.current = () => {
      const index = tabs.findIndex((tab) => tab.id === selectedId);
      if (index < 0) return false;
      close(index);
      return true;
    };
    return () => {
      if (closeCurrentRef.current) closeCurrentRef.current = null;
    };
  }, [closeCurrentRef, selectedId, tabs]);
  if (tabs.length < (selectedId ? 2 : 1)) return null;
  return h(
    'nav',
    { className: 'cp-tabs', 'aria-label': '已打开的聊天' },
    h(
      'div',
      null,
      tabs.map(({ id, title, agentId, state }, index) => {
        const draft = drafts[id];
        const unsent = draft?.text || draft?.images?.length || draft?.attachments?.length;
        const active = id === selectedId;
        return h(
          'div',
          { key: id, ref: active ? current : null, className: 'cp-tab', 'data-active': active },
          h(
            'button',
            {
              onClick: () => select(id),
              title: [title, agentLabel(agentId), state, unsent && '有草稿'].filter(Boolean).join(' · '),
              'aria-current': active ? 'page' : undefined,
            },
            state && h('i', { className: 'cp-state', 'data-state': state, 'aria-label': state }),
            h(
              'span',
              { className: 'cp-tab-copy' },
              h('span', { className: 'cp-tab-title' }, title),
              active && selectedMeta && h('small', { className: 'cp-tab-meta' }, selectedMeta),
            ),
            unsent ? h('small', { className: 'cp-tab-draft' }, '草稿') : null,
          ),
          h(
            'button',
            {
              className: 'cp-icon-btn',
              onClick: () => close(index),
              title: '关闭标签，保留聊天与草稿',
              'aria-label': '关闭标签 · ' + title,
            },
            h(Icon, { name: 'close', size: 13 }),
          ),
        );
      }),
    ),
  );
}

export function ChoiceGroup({ label, value, options, onChange }) {
  return h(
    'fieldset',
    { className: 'cp-choices' },
    h('legend', null, label),
    h(
      'div',
      null,
      options.map((option) =>
        h(
          'button',
          {
            key: option.id,
            type: 'button',
            disabled: option.disabled,
            title: option.detail,
            'aria-pressed': option.id === value,
            onClick: () => onChange(option.id),
          },
          option.icon && h(Icon, { name: option.icon, size: 15 }),
          option.name,
        ),
      ),
    ),
  );
}

// A turn can contain multiple progress messages before the final answer.
export function handoffContent(turns) {
  const parts = [];
  let recent = '';
  for (const turn of turns.slice(-10)) {
    const prompts = [];
    let answer = '';
    for (const item of turn.items ?? []) {
      if (item.type === 'userMessage') {
        const text = item.content
          .filter((c) => c.type === 'text')
          .map((c) => c.text)
          .join('');
        const prompt = '任务：' + (text || '（附件未转交）');
        prompts.push(prompt);
        parts.push(prompt);
      } else if (item.type === 'agentMessage' && item.text) {
        answer = '回复：' + item.text;
        parts.push(answer);
      }
    }
    if (prompts.length || answer) recent = [...prompts, answer].filter(Boolean).join('\n\n').slice(0, 30000);
  }
  return { parts, recent, text: recent };
}
