import React, { useState } from 'react';
import { CODEX_ACCOUNT_COLORS, LOCAL_CODEX_ACCOUNT } from '../shared/codex-accounts.js';

const h = React.createElement;

export function AgentAccounts({ client, agent, accounts, refresh }) {
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [instructions, setInstructions] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const rows = accounts?.length ? accounts : [{ id: LOCAL_CODEX_ACCOUNT, label: '本机默认', protected: true, enabled: true }];

  async function action(run) {
    setPending(true);
    setError('');
    try { await run(); }
    catch (error) { setError(error.message); }
    finally { setPending(false); }
  }

  const call = (method, payload) => client.call('agents.accounts.' + method, { agentId: agent.id, ...payload });

  async function show(accountId, logout = false) {
    const commands = await call('commands', { accountId });
    const nativeLogout = logout && Boolean(commands.logout);
    setCopied(false);
    setInstructions({ accountId, logout, nativeLogout, command: logout ? commands.logout : commands.login, hint: commands.hint });
  }

  async function complete() {
    await call(instructions.logout ? 'logout' : 'enable', {
      accountId: instructions.accountId, ...(instructions.nativeLogout && { terminalDone: true }),
    });
    setInstructions(null);
    await refresh();
  }

  return h('div', { className: 'cp-as-prefs' },
    h('div', { className: 'cp-as-pref-group' }, rows.map(row =>
      h('div', { className: 'cp-account-row', key: row.id },
        h('div', { className: 'cp-as-pref-row cp-account-main' },
          h('span', { className: 'cp-account-avatar', 'data-agent': agent.id, 'data-account-color': row.color, 'aria-hidden': true },
            (row.protected ? agent.name : row.label).trim().slice(0, 1).toUpperCase()),
          h('div', { className: 'cp-as-pref-copy' },
            h('strong', { className: 'cp-as-pref-title', title: row.label }, row.label),
            h('small', null, row.protected ? '使用宿主登录' : row.enabled ? '已启用' : '未启用')),
          h('div', { className: 'cp-account-actions' },
            h('select', { className: 'cp-select cp-account-color', 'aria-label': row.label + '的颜色',
              value: row.color || '', disabled: pending,
              onChange: event => {
                const color = event.target.value;
                void action(async () => { await call('color', { accountId: row.id, color }); await refresh(); });
              } },
              h('option', { value: '', disabled: true }, '默认配色'),
              CODEX_ACCOUNT_COLORS.map(color => h('option', { key: color.id, value: color.id }, color.label))),
            !row.protected && h('button', { type: 'button', className: 'cp-btn', disabled: pending || !agent.available,
              onClick: () => action(() => show(row.id, row.enabled)) }, row.enabled ? '退出' : '登录')))))),
    agent.capabilities?.multipleAccounts && agent.available && h('form', { className: 'cp-as-pref-row cp-agent-account-add',
      onSubmit: event => {
        event.preventDefault();
        void action(async () => {
          const result = await call('create', { label: name });
          setName('');
          await refresh();
          await show(result.id);
        });
      } },
      h('input', { className: 'cp-search', 'aria-label': '账号名称', placeholder: '账号名称', required: true, maxLength: 72,
        value: name, disabled: pending, onChange: event => setName(event.target.value) }),
      h('button', { className: 'cp-btn primary', disabled: pending || !name.trim(), type: 'submit' }, '添加账号')),
    instructions && h('div', { className: 'cp-as-pref-group cp-as-prefs cp-agent-account-instructions' },
      h('p', { className: 'cp-dialog-hint' }, instructions.command
        ? '在 DSH 宿主机上，以运行服务的用户执行以下命令。'
        : '退出此账号会关闭它的空闲会话连接，并保留历史。'),
      instructions.command && h('div', { className: 'cp-as-code-row' },
        h('code', null, instructions.command),
        h('button', { className: 'cp-as-copy-btn', type: 'button', onClick: () => action(async () => {
          await navigator.clipboard.writeText(instructions.command);
          setCopied(true);
        }) }, copied ? '已复制' : '复制')),
      instructions.hint && !instructions.logout && h('small', { className: 'cp-dialog-hint' }, instructions.hint),
      h('div', { className: 'cp-account-actions' },
        h('button', { type: 'button', className: 'cp-btn', disabled: pending, onClick: () => setInstructions(null) }, '取消'),
        h('button', { type: 'button', className: 'cp-btn primary', disabled: pending, onClick: () => action(complete) },
          instructions.logout ? instructions.nativeLogout ? '已在终端退出' : '确认退出' : '已登录，启用账号'))),
    error && h('p', { role: 'alert', className: 'cp-as-alert' }, error));
}
