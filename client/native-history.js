import React, { useEffect, useState } from 'react';
import { Dialog } from './components/dialog.js';
import { formatTime } from './helpers.js';
import { LOCAL_CODEX_ACCOUNT } from '../shared/codex-accounts.js';
const h = React.createElement;

export function HistoryDialog({ client, catalog, accounts = {}, close, onSelect }) {
  const agents = catalog.filter((a) => a.id !== 'codex' && (a.available || a.path));
  const [choice, setSelected] = useState(null);
  const [accountId, setAccountId] = useState(LOCAL_CODEX_ACCOUNT);
  const selected = agents.find(a=>a.id===choice)?.id || agents.find(a=>a.id==='agy')?.id || agents[0]?.id;
  const [importing, setImporting] = useState(false);
  const available = (accounts[selected] || []).filter(row => row.enabled);
  const selectedAccount = available.some(row => row.id === accountId) ? accountId : LOCAL_CODEX_ACCOUNT;
  return h(
    Dialog,
    { title: '原生会话', className: 'cp-history', onClose: close },
    h('p', { className: 'cp-dialog-hint' }, '跨目录查找其他 Agent 的历史。接入前请先停止原客户端中的任务。'),
    agents.length
      ? h(
          React.Fragment,
          null,
          h(
            'select',
            {
              className: 'cp-select',
              'aria-label': '历史来源',
              value: selected,
              disabled: importing,
              onChange: (e) => { setSelected(e.target.value); setAccountId(LOCAL_CODEX_ACCOUNT); },
            },
            agents.map((a) => h('option', { key: a.id, value: a.id }, a.name)),
          ),
          available.length > 1 && h('select', { className: 'cp-select', 'aria-label': '历史账号', value: selectedAccount, disabled: importing,
            onChange: event => setAccountId(event.target.value) }, available.map(row => h('option', { key: row.id, value: row.id }, row.label))),
          h(NativeHistory, {
            key: selected + ':' + selectedAccount,
            accountId: selectedAccount,
            client,
            agentId: selected,
            onSelect,
            setImporting,
            global: true,
          }),
        )
      : h('p', null, '未检测到其他 Agent，请在设置中检查安装状态。'),
  );
}

export function NativeHistory({ client, agentId, accountId = LOCAL_CODEX_ACCOUNT, cwd, onSelect, setImporting, global = false }) {
  const [page, setPage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  async function load(cursor, signal) {
    setBusy(true);
    setError('');
    try {
      const result = await client.call(
        'agents.discover',
        { agentId, cwd, cursor, allDirectories: global, ...(accountId !== LOCAL_CODEX_ACCOUNT && { accountId }) },
        signal,
      );
      if (!signal?.aborted)
        setPage((previous) => ({
          ...result,
          rows: cursor ? [...previous.rows, ...result.rows] : result.rows,
        }));
    } catch (err) {
      if (!signal?.aborted) setError(err.message);
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    if (!global) return;
    const controller = new AbortController();
    void load(null, controller.signal);
    return () => controller.abort();
  }, [global, agentId, accountId, client]);
  async function open(key) {
    setBusy(true);
    setImporting?.(true);
    setError('');
    try {
      const result = await client.call('agents.import', { agentId, key });
      await onSelect(result.threadId);
    } catch (err) {
      setError(err.message);
    } finally {
      setImporting?.(false);
      setBusy(false);
    }
  }
  const rows =
    page?.rows.filter((row) =>
      [row.title, row.cwd].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
    ) || [];
  return h(
    'div',
    { className: 'cp-agent-list' },
    global &&
      h('input', {
        className: 'cp-search',
        type: 'search',
        placeholder: '搜索已加载的标题或工作目录',
        value: query,
        onChange: (e) => setQuery(e.target.value),
      }),
    h(
      'button',
      {
        type: 'button',
        className: 'cp-link',
        disabled: busy || (!global && !cwd.startsWith('/')),
        onClick: () => load(),
      },
      busy ? '读取中…' : global ? '刷新历史' : '查找此目录的原生会话',
    ),
    error && h('small', { role: 'alert' }, error),
    page?.warning && h('small', { role: 'alert' }, page.warning),
    page &&
      h(
        'small',
        null,
        rows.length
          ? global
            ? rows.length + ' 条会话'
            : '请选择要接入的历史，请先停止原客户端中的任务。'
          : '没有匹配的原生会话',
      ),
    ...rows.map((row) =>
      h(
        'button',
        {
          key: row.key,
          type: 'button',
          className: 'cp-history-row',
          disabled: busy,
          onClick: () => open(row.key),
        },
        h('strong', null, row.title),
        h('span', null, row.known ? '打开' : '接入'),
        h(
          'small',
          null,
          [
            row.desktop && 'Antigravity',
            row.cwd,
            formatTime(row.updatedAt),
            row.missing && '原目录不存在 · 只读',
          ]
            .filter(Boolean)
            .join(' · '),
        ),
      ),
    ),
    page?.cursor &&
      h(
        'button',
        { type: 'button', className: 'cp-link', disabled: busy, onClick: () => load(page.cursor) },
        '加载更多',
      ),
  );
}
