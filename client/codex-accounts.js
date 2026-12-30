import React, { useEffect, useState } from 'react';
import { CODEX_ACCOUNT_COLORS, codexLoginTopic, LOCAL_CODEX_ACCOUNT } from '../shared/codex-accounts.js';

const h = React.createElement;
const local = { id: LOCAL_CODEX_ACCOUNT, label: '本机默认' };

export function CodexAccounts({ client, rows, error: catalogError, refresh, onLinked, onChanged, sharedEvents }) {
  const [attempt, setAttempt] = useState(null);
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState('');
  const [confirmLogout, setConfirmLogout] = useState(null);
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState('');

  function complete(result) {
    if (result.status === 'pending') return;
    setAttempt(null);
    if (result.status === 'linked') {
      setMessage(result.message || `已连接 ${result.account.label}`);
      onLinked(result.account);
      void refresh();
    } else if (result.status !== 'cancelled') {
      setError(result.message || 'Codex 登录未完成，请重试。');
    }
  }

  useEffect(() => {
    if (!attempt) return;
    let active = true;
    let stop;
    let timer;
    const controller = new AbortController();
    const read = async () => {
      try {
        const result = await client.call('codex.login.status', { id: attempt.id }, controller.signal);
        if (active) complete(result);
      } catch (cause) {
        if (active) setError(cause.message);
      }
    };
    if (sharedEvents?.topicFamilies) {
      stop = sharedEvents.subscribe(codexLoginTopic(attempt.id), (event, data) => {
        if (!active) return;
        if (event === 'status') complete(data);
        else if (event === 'ready' || event === 'lost') void read();
      });
      void read();
    } else {
      void read();
      timer = setInterval(read, 2500);
    }
    return () => {
      active = false;
      controller.abort();
      clearInterval(timer);
      stop?.();
      void client.call('codex.login.cancel', { id: attempt.id }).catch(() => {});
    };
  }, [attempt, client, sharedEvents]);

  async function begin(accountId) {
    setStarting(true);
    setError('');
    setMessage('');
    try { setAttempt(await client.call('codex.login.start', accountId ? { accountId } : {})); }
    catch (cause) { setError(cause.message); }
    finally { setStarting(false); }
  }

  async function cancel() {
    try { complete(await client.call('codex.login.cancel', { id: attempt.id })); }
    catch (cause) { setError(cause.message); }
  }

  async function changeAccount(row, method, payload) {
    setSaving(row.id);
    setMessage('');
    setError('');
    try {
      const patch = await client.call(method, { accountId: row.id, ...payload });
      const loggedOut = method === 'codex.accounts.logout';
      if (loggedOut) {
        setConfirmLogout(null);
        setMessage('已退出账号');
      }
      onChanged?.(patch, loggedOut);
      await refresh();
    } catch (cause) { setError(cause.message); }
    finally { setSaving(null); }
  }

  return h('div', { className: 'cp-as-prefs' },
    h('div', { className: 'cp-as-pref-group' },
      ...(rows.length ? rows : [local]).map(row => {
        const label = row.loginLabel || row.label;
        const signedIn = row.signedIn ?? (row.id !== LOCAL_CODEX_ACCOUNT ? true : undefined);
        const color = row.color || (row.id === LOCAL_CODEX_ACCOUNT ? 'blue' : 'teal');
        return h('div', { className: 'cp-account-row', key: row.id },
          h('div', { className: 'cp-as-pref-row cp-account-main' },
            h('span', { className: 'cp-account-avatar', 'data-account-color': color, 'aria-hidden': true },
              label.trim().slice(0, 1).toUpperCase()),
            h('div', { className: 'cp-as-pref-copy' },
              h('strong', { className: 'cp-as-pref-title', title: label }, label),
              h('small', null, row.id === LOCAL_CODEX_ACCOUNT && row.loginLabel ? '本机默认 · ' : '',
                signedIn === true ? '已登录' : signedIn === false ? '已退出' : '登录状态待核实')),
            h('div', { className: 'cp-account-actions' },
              h('select', { className: 'cp-select cp-account-color', 'aria-label': label + '的颜色',
                value: color, disabled: Boolean(saving),
                onChange: event => void changeAccount(row, 'codex.accounts.color', { color: event.target.value }) },
                CODEX_ACCOUNT_COLORS.map(option => h('option', { key: option.id, value: option.id }, option.label))),
              signedIn === true && row.id !== LOCAL_CODEX_ACCOUNT && h('button', { type: 'button', className: 'cp-btn',
                disabled: Boolean(saving || attempt || starting), 'aria-label': '退出 ' + label,
                onClick: () => setConfirmLogout(row.id) }, '退出'),
              signedIn === false && h('button', { type: 'button', className: 'cp-btn', disabled: Boolean(saving || attempt || starting),
                'aria-label': '登录 ' + label, onClick: () => begin(row.id) }, '登录'))),
          confirmLogout === row.id && h('div', { className: 'cp-account-confirm' },
            h('p', null, '退出后可以用同一个账号重新登录，历史会话会保留。'),
            h('div', { className: 'cp-account-actions' },
              h('button', { type: 'button', className: 'cp-btn', disabled: Boolean(saving), onClick: () => setConfirmLogout(null) }, '取消'),
              h('button', { type: 'button', className: 'cp-btn primary', disabled: Boolean(saving || attempt || starting),
                onClick: () => changeAccount(row, 'codex.accounts.logout') }, saving === row.id ? '正在退出…' : '确认退出'))));
      })),
    attempt ? h('div', { className: 'cp-as-pref-group cp-as-prefs' },
      h('p', { className: 'cp-dialog-hint' }, '在 ChatGPT 中启用设备码登录，再用要添加的账号打开授权页并输入设备码。'),
      h('div', { className: 'cp-as-pref-row' },
        h('code', { 'aria-label': 'Codex 设备码' }, attempt.userCode),
        h('a', { className: 'cp-btn primary', href: attempt.verificationUrl, target: '_blank', rel: 'noopener noreferrer' }, '打开授权页'),
        h('button', { type: 'button', className: 'cp-btn', onClick: cancel }, '取消登录')),
      h('small', { role: 'status' }, '等待完成登录…')) :
      h('div', { className: 'cp-as-pref-row' },
        h('button', { type: 'button', className: 'cp-btn primary', onClick: () => begin(), disabled: Boolean(starting || saving) }, starting ? '正在生成设备码…' : '添加 Codex 账号')),
    message && h('p', { role: 'status' }, message),
    (error || catalogError) && h('p', { role: 'alert', className: 'cp-as-alert' }, error || catalogError));
}
