import { ChatHeading, taskState } from './components/desk.js';
import React, { useEffect, useRef, useState } from 'react';
import { AgentComposer } from './components/agent-controls.js';
import { FileContext } from './file-context.js';
import { FilePreview } from './components/file-preview.js';
import { ImagePreview } from './components/image-attachment.js';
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
      {
        id: 'prompt',
        type: 'userMessage',
        content: [
          { type: 'text', text: run.prompt },
          ...(run.images || []).map((path) => ({ type: 'localImage', path })),
        ],
      },
      ...(run.plan?.length
        ? [
            {
              id: 'plan',
              type: 'plan',
              text: run.plan
                .map((e) => (e.status === 'completed' ? '✓ ' : e.status === 'in_progress' ? '→ ' : '· ') + e.text)
                .join('\n'),
            },
          ]
        : []),
      ...run.tools.map((tool, i) => ({
        id: String(i),
        type: 'mcpToolCall',
        tool: tool.name || tool,
        status: tool.status === 'in_progress' ? 'inProgress' : tool.status,
        output: tool.output,
      })),
      { id: 'answer', type: 'agentMessage', text: run.text + (run.error ? '\n\n' + run.error : '') },
    ],
  };
}

export function AgentChat({ client, row, toggle, draft = '', images = [], save, refresh, home, handoff, workspace, tabs }) {
  const [info, setInfo] = useState(null);
  const [older, setOlder] = useState(null);
  const [fileTarget, setFileTarget] = useState(null);
  const [imageTarget, setImageTarget] = useState(null);
  const [fileWidth, setFileWidth] = useState(420);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(true);
  const [editing, setEditing] = useState(false);
  const request = useRef();
  const target = { threadId: row.id, agentId: row.agentId };
  const call = (method, args) => client.call('agents.' + method, { ...target, ...args });
  useEffect(() => {
    let stale = false;
    const latest = Boolean(info && row.running && info.turnId === row.turnId);
    call('read', { latest, controlVersion: info?.controlVersion })
      .then((value) => {
        if (stale) return;
        setInfo((prev) =>
          latest
            ? {
                ...value,
                models: prev.models,
                controls: value.controls ?? prev.controls,
                commands: value.commands ?? prev.commands,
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
  const send = async (queue = false) => {
    if (busy || (!draft.trim() && !images.length) || (!queue && (row.running || info.running)) || info.configuring)
      return;
    if (
      request.current?.text !== draft ||
      JSON.stringify(request.current.images) !== JSON.stringify(images.map((i) => i.path))
    ) {
      request.current = {
        text: draft,
        images: images.map((i) => i.path),
        requestId: globalThis.crypto.getRandomValues(new Uint32Array(4)).join('-'),
      };
    }
    if (await run(queue ? 'enqueue' : 'send', { ...request.current, turnId: info.turnId })) {
      request.current = null;
      save('', []);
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
  const headerState = taskState(row, row.running || info?.running) || (info && !info.owned ? '只读' : '');
  const chat = h(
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
      h(ChatHeading, {
        title:row.title, cwd:row.cwd, agent:row.agentId, state:headerState,
      }),
      tabs,
      headerState && h('span', { className: 'cp-header-state cp-state', 'data-state': headerState }, headerState),
      h('span', { className: 'cp-header-spacer cp-spacer' }),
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
        : !info.owned && (!editing || row.agentId !== 'claude' || info.resumable === false) && !info.running
          ? h(
              'div',
              { className: 'cp-readonly-banner' },
              info.missingDirectory ? '原目录已不存在，接力时请选择新的工作目录。' : info.resumable === false ? '此引擎不支持续聊，请接力到新会话。' : '只读预览',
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
          : h(AgentComposer, {
              info,
              client,
              draft,
              images,
              save,
              busy,
              setBusy,
              setError,
              run,
              send,
              running: row.running || info.running,
            })),
  );
  const threadId = row.id;
  return h(
    FileContext.Provider,
    {
      value: {
        baseDirectory: row.cwd,
        fileUrl: client.fileUrl ? (params) => client.fileUrl({ threadId, ...params }) : null,
        openImage: (target, trigger) => setImageTarget({ ...target, trigger }),
        openFile: setFileTarget,
      },
    },
    h(
      'div',
      { className: 'cp-chat-workspace', inert: imageTarget ? '' : undefined },
      chat,
      fileTarget &&
        h(FilePreview, {
          key: JSON.stringify(fileTarget),
          client,
          threadId,
          target: fileTarget,
          onClose: () => setFileTarget(null),
          width: fileWidth,
          setWidth: setFileWidth,
        }),
    ),
    imageTarget && h(ImagePreview, { target: imageTarget, onClose: () => setImageTarget(null) }),
  );
}
