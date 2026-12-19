import React, { useState } from 'react';
import { Dialog } from './components/dialog.js';
import { preferredAgent, rememberAgent } from './hooks/use-agents.js';
const h = React.createElement;

export function preference(key, fallback = false) {
  try {
    const raw = window.localStorage.getItem('mek.preference.' + key);
    return raw == null ? fallback : raw === '1';
  } catch {
    return fallback;
  }
}
function Preference({ label, id, initial }) {
  const [checked, set] = useState(() => preference(id, initial));
  return h(
    'label',
    { className: 'cp-pref' },
    h('input', {
      type: 'checkbox',
      checked,
      onChange: (e) => {
        try {
          window.localStorage.setItem('mek.preference.' + id, e.target.checked ? '1' : '0');
          set(e.target.checked);
        } catch {
          /* storage disabled */
        }
      },
    }),
    label,
  );
}
function Limit({ row }) {
  return h(
    'div',
    { className: 'cp-usage-line' },
    h('div', null, h('span', null, row.name), h('b', null, '剩余 ' + row.remaining + '%')),
    h('progress', { max: 100, value: row.remaining, 'aria-label': row.name + '剩余额度' }),
    row.reset &&
      h(
        'small',
        null,
        new Date(row.reset).toLocaleString('zh-CN', {
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }) + ' 重置',
      ),
  );
}
export function AgentSettings({ client, agents, close, workspace, initial = 'agents' }) {
  const { catalog, detect } = agents;
  const [tab, setTab] = useState(initial);
  const [current, setCurrent] = useState(() => preferredAgent('*', catalog));
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState('');
  const [usage, setUsage] = useState({});
  const [copy, setCopy] = useState('');
  async function install(id, key) {
    setError('');
    try {
      if (!key) {
        const result = await client.call('agents.install.prepare', { agentId: id });
        setConfirm({ ...result, id });
        return;
      }
      setConfirm(null);
      await client.call('agents.install', { agentId: id, key });
      detect();
    } catch (e) {
      setError(e.message);
      setConfirm(null);
    }
  }
  async function read(id) {
    setUsage((prev) => ({ ...prev, [id]: { busy: true } }));
    try {
      const result = await client.call('agents.usage', { agentId: id });
      setUsage((prev) => ({ ...prev, [id]: result }));
    } catch (e) {
      setUsage((prev) => ({ ...prev, [id]: { note: e.message } }));
    }
  }
  const installed = catalog.filter((a) => a.path || a.available);
  const button = (name, onClick, disabled = false, primary = false) =>
    h('button', { type: 'button', className: 'cp-btn' + (primary ? ' primary' : ''), onClick, disabled }, name);
  return h(
    Dialog,
    { title: '设置', className: 'cp-agent-settings', onClose: close },
    h(
      'nav',
      null,
      ...[
        ['agents', 'Agent 管理'],
        ['usage', '额度'],
        ['defaults', '偏好设置'],
      ].map(([id, name]) =>
        h(
          'button',
          {
            key: id,
            'aria-pressed': tab === id,
            onClick: () => {
              setTab(id);
              setConfirm(null);
              setError('');
            },
          },
          name,
        ),
      ),
    ),
    error && h('p', { role: 'alert' }, error),
    tab === 'agents' &&
      h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'cp-setting-line' },
          h('small', null, '优先使用宿主命令。缺失时可安装到 MEK 专用目录。'),
          button('重新检测', detect),
        ),
        ...catalog.map((a) =>
          h(
            'section',
            { key: a.id },
            h(
              'div',
              { className: 'cp-setting-line' },
              h('strong', null, a.name),
              h(
                'small',
                null,
                a.available
                  ? a.managed
                    ? 'MEK 安装'
                    : '已检测'
                  : a.job?.running
                    ? '安装中…'
                    : a.path
                      ? '未连接'
                      : '未安装',
              ),
              h('span', { className: 'cp-spacer' }),
              a.installable
                ? button('安装 ' + a.name, () => install(a.id), a.job?.running, true)
                : a.available
                  ? button(
                      a.id === current ? '默认 Agent' : '设为默认',
                      () => {
                        rememberAgent('*', a.id);
                        setCurrent(a.id);
                      },
                      a.id === current,
                    )
                  : null,
            ),
            a.path && h('small', { className: 'cp-setting-path' }, a.path),
            !a.available && h('small', null, a.job?.error || a.detail),
            a.login &&
              h(
                'details',
                null,
                h('summary', null, '在 Agent 中登录'),
                h('small', null, '在 DSH 宿主机上使用运行服务的用户执行。登录后重新检测。'),
                h(
                  'div',
                  { className: 'cp-setting-line' },
                  h('code', null, a.login),
                  button(copy === a.id ? '已复制' : '复制', async () => {
                    try {
                      await navigator.clipboard.writeText(a.login);
                      setCopy(a.id);
                    } catch {
                      setError('无法访问剪贴板，请手动复制命令');
                    }
                  }),
                ),
              ),
            confirm?.id === a.id &&
              h(
                'div',
                null,
                h('p', null, '将下载并安装 ' + confirm.source + '。不修改系统命令，不自动登录。'),
                button('取消', () => setConfirm(null)),
                button('确认安装', () => install(a.id, confirm.key), false, true),
              ),
          ),
        ),
      ),
    tab === 'usage' &&
      h(
        React.Fragment,
        null,
        h(
          'div',
          { className: 'cp-setting-line' },
          h('small', null, '按需查询当前 CLI 账号，15 秒内复用结果。不修改登录凭据。'),
          button(
            '查询全部',
            () => installed.forEach((a) => read(a.id)),
            Object.values(usage).some((u) => u.busy),
          ),
        ),
        ...installed.map((a) => {
          const data = usage[a.id];
          return h(
            'section',
            { key: a.id },
            h(
              'div',
              { className: 'cp-setting-line' },
              h('strong', null, a.name),
              h('span', { className: 'cp-spacer' }),
              data?.at && h('small', null, new Date(data.at).toLocaleTimeString()),
              button(data?.busy ? '查询中…' : data ? '刷新' : '查询', () => read(a.id), data?.busy),
            ),
            data?.note && h('small', { role: 'status' }, data.note),
            ...(data?.rows || []).map((row, i) => h(Limit, { key: i, row })),
          );
        }),
      ),
    tab === 'defaults' &&
      h(
        React.Fragment,
        null,
        h('p', { className: 'cp-dialog-hint' }, '以下设置保存在当前浏览器。'),
        h(
          'label',
          null,
          '默认 Agent',
          h(
            'select',
            {
              className: 'cp-select',
              value: current,
              onChange: (e) => {
                setCurrent(e.target.value);
                rememberAgent('*', e.target.value);
              },
            },
            ...catalog.filter((a) => a.available).map((a) => h('option', { key: a.id, value: a.id }, a.name)),
          ),
        ),
        h(Preference, { id: 'remember', label: '优先使用项目上次选择的 Agent', initial: true }),
        h(Preference, { id: 'isolate', label: '新聊天默认使用独立 Git Worktree' }),
        h('div', { className: 'cp-dialog-actions' }, button('管理工作空间', workspace)),
      ),
  );
}
