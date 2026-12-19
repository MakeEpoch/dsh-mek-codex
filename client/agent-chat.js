import React, { useEffect, useRef, useState } from 'react';
import { TurnList } from './components/turns.js';
import { Icon } from './components/icon.js';
import { Center } from './components/common.js';
import { DisclosurePopover } from './components/popover.js';

const h = React.createElement;
function turn(run) {
  return {
    id: run.turnId,
    status: run.status === 'running' ? 'inProgress' : run.status === 'history' ? null : run.status,
    items: [
      { id: 'prompt', type: 'userMessage', content: [{ type: 'text', text: run.prompt }] },
      ...run.tools.map((tool, i) => ({ id: String(i), type: 'mcpToolCall', tool })),
      { id: 'answer', type: 'agentMessage', text: run.text + (run.error ? '\n\n' + run.error : '') },
    ],
  };
}

export function AgentChat({ client, row, toggle, draft = '', save, refresh, handoff, workspace }) {
  const [info, setInfo] = useState(null);
  const [older, setOlder] = useState(null);
  const [model, setModel] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(true);
  const [editing, setEditing] = useState(false);
  const composing = useRef(false);
  const compositionEnd = useRef(0);
  const request = useRef();
  const target = { threadId: row.id, agentId: row.agentId };
  const call = (method, args) => client.call('agents.' + method, { ...target, ...args });
  useEffect(() => {
    let stale = false;
    const latest = Boolean(info && row.running && info.turnId === row.turnId);
    call('read', { latest })
      .then((value) => {
        if (stale) return;
        setInfo((prev) =>
          latest
            ? {
                ...value,
                models: prev.models,
                turns: [...value.turns, ...prev.turns.slice(1)],
                nextCursor: prev.nextCursor,
              }
            : value,
        );
        if (value.unread && visible && !document.hidden)
          void call('update', { action: 'read', turnId: value.turnId }).catch((err) => setError(err.message));
      })
      .catch((err) => {
        if (!stale) setError(err.message);
      });
    return () => {
      stale = true;
    };
  }, [row, visible]);
  async function run(method, args) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await call(method, args);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
      void refresh();
    }
  }
  const update = (action, value) => run('update', { action, value, turnId: info?.turnId });
  const send = async () => {
    if (busy || !draft.trim() || row.running || info.running) return;
    if (request.current?.text !== draft || request.current.model !== model) {
      request.current = {
        text: draft,
        model,
        requestId: globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-'),
      };
    }
    if (await run('send', request.current)) {
      request.current = null;
      save('');
      setEditing(true);
    }
  };
  const approval = info?.approval;
  const cursor = older ? older.nextCursor : info?.nextCursor;
  const messages = [
    ...new Map([...(info?.turns ?? []), ...(older?.turns ?? [])].map((r) => [r.turnId, r])).values(),
  ].reverse();
  async function previous() {
    if (busy) return;
    setBusy(true);
    try {
      const page = await call('read', { cursor });
      setOlder({ nextCursor: page.nextCursor, turns: [...messages.reverse(), ...page.turns] });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return h(
    'section',
    { className: 'cp-preview' },
    h(
      'header',
      { className: 'cp-chat-header' },
      h(
        'button',
        { className: 'cp-icon-btn', 'aria-label': '切换聊天列表', onClick: toggle },
        h(Icon, { name: 'sidebar' }),
      ),
      h(
        'div',
        { className: 'cp-chat-heading' },
        h('h2', null, row.title),
        h('span', { title: row.cwd }, row.cwd.split('/').at(-1)),
      ),
      h('span', { className: 'cp-spacer' }),
      h('small', { className: 'cp-engine' }, row.agentId),
      h(
        DisclosurePopover,
        { summary: { 'aria-label': '会话操作' }, trigger: h(Icon, { name: 'more' }) },
        h(
          'div',
          { className: 'cp-popover' },
          h('p', null, row.cwd),
          row.source && h('p', null, '接力自 ', row.source.agentId, ' · ', row.source.title),
          handoff && h('button', { onClick: () => handoff(messages.map(turn)) }, '交给其他 Agent…'),
          workspace && h('button', { onClick: workspace }, '工作空间'),
          h(
            'button',
            {
              onClick: () => {
                const title = window.prompt('新的会话标题', row.title);
                if (title) void update('rename', title);
              },
            },
            '重命名',
          ),
          row.owned &&
            !row.running &&
            h(
              'button',
              {
                onClick: () => {
                  setEditing(false);
                  void update('release');
                },
              },
              '释放运行时',
            ),
        ),
      ),
    ),
    error && h('div', { className: 'cp-notices', role: 'alert' }, error),
    h(
      'div',
      { className: 'cp-preview-body' },
      messages.length
        ? h(TurnList, {
            turns: messages.map(turn),
            threadId: row.id,
            working: row.running,
            hasOlder: Boolean(cursor),
            loadingOlder: busy,
            onLoadOlder: previous,
            onLatestVisible: setVisible,
          })
        : h(Center, { title: info ? '有什么想一起完成的？' : '读取会话…' }, row.cwd),
    ),
    approval &&
      h(
        'div',
        { className: 'cp-approvals' },
        h(
          'div',
          { className: 'cp-approval' },
          h('strong', null, '需要你的决定'),
          h('pre', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, approval.title),
          ...approval.choices.map((o) =>
            h(
              'button',
              {
                key: o.id,
                className: 'cp-btn',
                disabled: busy,
                onClick: () => run('update', { action: 'decide', value: o.id, key: approval.key }),
              },
              o.label,
            ),
          ),
          h(
            'button',
            {
              className: 'cp-btn',
              disabled: busy,
              onClick: () => run('update', { action: 'decide', value: null, key: approval.key }),
            },
            '取消',
          ),
        ),
      ),
    info &&
      !row.archived &&
      (info.status === 'unknown'
        ? h(
            'div',
            { className: 'cp-readonly-banner' },
            '上次执行结果未知，不会自动重发。',
            h('button', { className: 'cp-btn', onClick: () => update('ack') }, '已核实，允许继续'),
          )
        : !info.owned && (!editing || info.resumable === false) && !info.running && messages.length
          ? h(
              'div',
              { className: 'cp-readonly-banner' },
              info.resumable === false ? '此引擎不支持续聊，请接力到新会话。' : '只读预览',
              info.resumable !== false &&
                h(
                  'button',
                  {
                    className: 'cp-btn primary',
                    disabled: busy,
                    onClick: async () => {
                      if (await run('attach')) setEditing(true);
                    },
                  },
                  '继续此聊天',
                ),
            )
          : h(
              'div',
              { className: 'cp-composer-shell', style: { paddingBottom: 16 } },
              h(
                'div',
                { className: 'cp-composer' },
                h('textarea', {
                  value: draft,
                  disabled: busy,
                  placeholder: '描述任务，Enter 发送',
                  rows: 3,
                  maxLength: 32000,
                  'aria-label': '输入消息',
                  onChange: (e) => save(e.target.value),
                  onCompositionStart: () => { composing.current = true; },
                  onCompositionEnd: () => { composing.current = false; compositionEnd.current = Date.now(); },
                  onKeyDown: (e) => {
                    if (composing.current || Date.now() - compositionEnd.current < 80) return;
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault();
                      void send();
                    }
                  },
                }),
                h(
                  'div',
                  { className: 'cp-agent-options' },
                  info.models?.length
                    ? h(
                        'select',
                        {
                          className: 'cp-select',
                          'aria-label': '模型',
                          value: model,
                          disabled: busy || row.running,
                          onChange: (e) => setModel(e.target.value),
                        },
                        h('option', { value: '' }, info.model || '默认模型'),
                        ...info.models.map((id) => h('option', { key: id, value: id }, id)),
                      )
                    : h('small', null, '使用原生配置'),
                  h('span', { className: 'cp-spacer' }),
                  row.running
                    ? h(
                        'button',
                        {
                          className: 'cp-btn',
                          disabled: busy,
                          onClick: () => run('interrupt', { turnId: info.turnId }),
                        },
                        '停止',
                      )
                    : h(
                        'button',
                        { className: 'cp-btn primary', disabled: busy || !draft.trim(), onClick: send },
                        '发送',
                      ),
                ),
              ),
            )),
  );
}
