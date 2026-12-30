import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from './components/dialog.js';
import { Icon } from './components/icon.js';
import { agentEnabled, preferredAgent, rememberAgent, setAgentEnabled } from './hooks/use-agents.js';
import { CodexAccounts } from './codex-accounts.js';
import { AgentAccounts } from './agent-accounts.js';
const h = React.createElement;

const MONOGRAMS = {
  codex: 'Cx',
  claude: 'Cl',
  grok: 'Gk',
  agy: 'Ag',
  opencode: 'OC',
  gemini: 'Gm',
  pi: 'Pi',
};

export function preference(key, fallback = false) {
  try {
    const raw = window.localStorage.getItem('mek.preference.' + key);
    return raw == null ? fallback : raw === '1';
  } catch {
    return fallback;
  }
}

function agentMonogram(agent) {
  if (MONOGRAMS[agent.id]) return MONOGRAMS[agent.id];
  const text = String(agent.name || agent.id || 'AG').replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '');
  return (text.slice(0, 2) || 'AG').toUpperCase();
}

function agentStatus(agent) {
  if (agent.job?.running) return { key: 'installing', text: '正在安装到 MEK 专用目录…' };
  if (agent.available) return { key: 'ready', text: agent.managed ? '已检测 · MEK 专用目录' : '已检测 · 宿主命令' };
  if (agent.path) return { key: 'warn', text: '未连接' };
  if (agent.installable) return { key: 'missing', text: '未安装 · 可安装到 MEK 专用目录' };
  return { key: 'missing', text: '未安装' };
}

function Switch({ checked, onChange, disabled = false, label }) {
  return h(
    'button',
    {
      type: 'button',
      role: 'switch',
      'aria-checked': Boolean(checked),
      'aria-label': label,
      className: 'cp-switch',
      disabled,
      onClick: () => onChange(!checked),
    },
    h('span', { className: 'cp-switch-thumb', 'aria-hidden': true }),
  );
}

function PreferenceRow({ id, title, description, initial }) {
  const [checked, setChecked] = useState(() => preference(id, initial));
  function toggle(next) {
    try {
      window.localStorage.setItem('mek.preference.' + id, next ? '1' : '0');
      setChecked(next);
    } catch {
      /* storage disabled */
    }
  }
  return h(
    'div',
    { className: 'cp-as-pref-row' },
    h(
      'div',
      { className: 'cp-as-pref-copy' },
      h('strong', null, title),
      description && h('small', null, description),
    ),
    h(Switch, { checked, onChange: toggle, label: title }),
  );
}

export function AgentSettings({ client, agents, close, workspace, codexAccounts, openAccountAgent, initial = 'agents' }) {
  const { catalog, detect } = agents;
  const [tab, setTab] = useState(initial);
  const [pending, setPending] = useState({});
  const [toggling, setToggling] = useState({});
  const [expanded, setExpanded] = useState(() => openAccountAgent ? { [openAccountAgent]: true } : {});
  const [detecting, setDetecting] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const copyTimer = useRef(null);

  const effectiveCatalog = useMemo(
    () =>
      catalog.map((a) =>
        Object.hasOwn(pending, a.id) ? { ...a, enabled: pending[a.id] } : a,
      ),
    [catalog, pending],
  );
  const enabledAvailable = useMemo(
    () => effectiveCatalog.filter((a) => a.available && agentEnabled(a)),
    [effectiveCatalog],
  );
  const [current, setCurrent] = useState(() => preferredAgent('*', catalog));

  useEffect(() => {
    if (!enabledAvailable.some((a) => a.id === current)) {
      setCurrent(preferredAgent('*', effectiveCatalog));
    }
  }, [effectiveCatalog, enabledAvailable, current]);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  async function handleDetect() {
    if (detecting) return;
    setError('');
    setDetecting(true);
    try {
      await Promise.resolve(detect());
    } catch (e) {
      setError(e.message);
    } finally {
      setDetecting(false);
    }
  }

  async function toggleAgent(agent, next) {
    if (toggling[agent.id]) return;
    setError('');
    setPending((prev) => ({ ...prev, [agent.id]: next }));
    setToggling((prev) => ({ ...prev, [agent.id]: true }));
    try {
      await setAgentEnabled(client, agent.id, next);
      await Promise.resolve(detect());
    } catch (e) {
      setError(e.message);
    } finally {
      setPending((prev) => {
        const copyMap = { ...prev };
        delete copyMap[agent.id];
        return copyMap;
      });
      setToggling((prev) => {
        const copyMap = { ...prev };
        delete copyMap[agent.id];
        return copyMap;
      });
    }
  }

  function chooseDefault(id) {
    rememberAgent('*', id);
    setCurrent(id);
  }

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
      await Promise.resolve(detect());
    } catch (e) {
      setError(e.message);
      setConfirm(null);
    }
  }

  async function copyValue(key, text) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(''), 2000);
    } catch {
      setError('无法访问剪贴板，请手动复制');
    }
  }

  function toggleExpanded(id) {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  return h(
    Dialog,
    { title: '设置', className: 'cp-agent-settings', onClose: close },
    h(
      'nav',
      { className: 'cp-as-tabs', 'aria-label': '设置分组' },
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': tab === 'agents',
          onClick: () => {
            setTab('agents');
            setConfirm(null);
            setError('');
          },
        },
        'Agent 管理',
        catalog.length > 0 &&
          h('span', { className: 'cp-as-tab-count' }, `${enabledAvailable.length}/${catalog.length}`),
      ),
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': tab === 'defaults',
          onClick: () => {
            setTab('defaults');
            setConfirm(null);
            setError('');
          },
        },
        '偏好设置',
      ),
    ),
    h(
      'div',
      { className: 'cp-as-body' },
      error &&
        h(
          'div',
          { className: 'cp-as-alert', role: 'alert' },
          h('span', null, error),
          h(
            'button',
            {
              type: 'button',
              className: 'cp-icon-btn',
              'aria-label': '关闭提示',
              onClick: () => setError(''),
            },
            h(Icon, { name: 'close', size: 14 }),
          ),
        ),
      tab === 'agents' &&
        h(
          React.Fragment,
          null,
          h(
            'div',
            { className: 'cp-as-toolbar' },
            h(
              'p',
              {
                className:
                  catalog.length > 0 && enabledAvailable.length === 0
                    ? 'cp-as-summary warn'
                    : 'cp-as-summary',
              },
              catalog.length > 0 && enabledAvailable.length === 0
                ? '尚未启用可用 Agent，请至少开启一个以新建聊天。'
                : '开启后可在新建聊天与接力中使用；优先使用宿主命令。',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'cp-btn cp-as-detect-btn',
                disabled: detecting,
                onClick: handleDetect,
              },
              h(Icon, {
                name: 'refresh',
                size: 14,
                className: detecting ? 'cp-as-spin' : undefined,
              }),
              detecting ? '检测中…' : '重新检测',
            ),
          ),
          catalog.length === 0
            ? h('div', { className: 'cp-as-empty' }, '暂未检测到 Agent，请点击重新检测。')
            : h(
                'div',
                { className: 'cp-as-list' },
                ...effectiveCatalog.map((a) => {
                  const enabled = agentEnabled(a);
                  const isDefault = a.available && enabled && a.id === current;
                  const canSetDefault = a.available && enabled && a.id !== current;
                  const status = agentStatus(a);
                  const isCodex = a.id === 'codex';
                  const hasDetails = isCodex ? Boolean(codexAccounts) : Boolean(a.path || a.login || agents.accounts?.[a.id] || a.capabilities?.multipleAccounts);
                  const isOpen = Boolean(expanded[a.id]);
                  const detailsLabel = isCodex ? 'Codex 账号' : a.name + ' 路径与登录';
                  const showSwitch = !a.installable && !a.job?.running && (a.available || a.path || enabled);
                  const cardState = a.job?.running
                    ? 'installing'
                    : !a.available
                      ? a.path
                        ? 'warn'
                        : 'missing'
                      : enabled
                        ? 'active'
                        : 'disabled';
                  const issue = !a.available ? a.job?.error || a.detail : '';
                  const detailId = `cp-as-detail-${a.id}`;

                  return h(
                    'section',
                    {
                      key: a.id,
                      className: 'cp-as-card',
                      'data-state': cardState,
                      'data-default': isDefault ? 'true' : undefined,
                    },
                    h(
                      'div',
                      { className: 'cp-as-row' },
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'cp-as-main',
                          disabled: !hasDetails,
                          'aria-expanded': hasDetails ? isOpen : undefined,
                          'aria-controls': hasDetails ? detailId : undefined,
                          onClick: hasDetails ? () => toggleExpanded(a.id) : undefined,
                        },
                        h(
                          'span',
                          {
                            className: 'cp-as-mark',
                            'data-agent': a.id,
                            'data-active': a.available && enabled ? 'true' : 'false',
                            'aria-hidden': true,
                          },
                          agentMonogram(a),
                        ),
                        h(
                          'span',
                          { className: 'cp-as-meta' },
                          h(
                            'span',
                            { className: 'cp-as-name-line' },
                            h('strong', null, a.name),
                            isDefault && h('span', { className: 'cp-as-default-badge' }, '默认'),
                          ),
                          h(
                            'span',
                            { className: 'cp-as-status-line' },
                            a.job?.running
                              ? h('span', { className: 'cp-spinner', 'aria-hidden': true })
                              : h('span', { className: 'cp-as-dot', 'data-status': status.key, 'aria-hidden': true }),
                            h('span', { className: 'cp-as-status-text' }, status.text),
                          ),
                        ),
                      ),
                      h(
                        'div',
                        { className: 'cp-as-actions' },
                        canSetDefault &&
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'cp-as-default-btn',
                              onClick: () => chooseDefault(a.id),
                            },
                            '设为默认',
                          ),
                        a.installable &&
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'cp-btn primary cp-as-install-btn',
                              disabled: Boolean(a.job?.running),
                              onClick: () => install(a.id),
                            },
                            a.job?.running ? '安装中…' : '安装',
                          ),
                        !a.installable && a.job?.running && h('span', { className: 'cp-as-tag' }, '安装中…'),
                        !a.installable && !a.job?.running && !showSwitch && h('span', { className: 'cp-as-tag' }, '需宿主安装'),
                        showSwitch &&
                          h(Switch, {
                            checked: enabled,
                            disabled: Boolean(toggling[a.id]),
                            label: (enabled ? '停用 ' : '启用 ') + a.name,
                            onChange: (next) => toggleAgent(a, next),
                          }),
                        hasDetails &&
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'cp-icon-btn cp-as-expand-btn',
                              'aria-expanded': isOpen,
                              'aria-controls': detailId,
                              'aria-label': (isOpen ? '收起 ' : '展开 ') + detailsLabel,
                              title: isOpen ? '收起详情' : `查看${detailsLabel}`,
                              onClick: () => toggleExpanded(a.id),
                            },
                            h(Icon, {
                              name: 'chevron',
                              size: 15,
                              className: isOpen ? 'cp-as-chevron open' : 'cp-as-chevron',
                            }),
                          ),
                      ),
                    ),
                    issue && h('p', { className: 'cp-as-issue' }, issue),
                    confirm?.id === a.id &&
                      h(
                        'div',
                        { className: 'cp-as-confirm' },
                        h('p', null, `将下载并安装 ${confirm.source} 到 MEK 专用目录。不修改系统命令，不自动登录。`),
                        h(
                          'div',
                          { className: 'cp-as-confirm-actions' },
                          h('button', { type: 'button', className: 'cp-btn', onClick: () => setConfirm(null) }, '取消'),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'cp-btn primary',
                              onClick: () => install(a.id, confirm.key),
                            },
                            '确认安装',
                          ),
                        ),
                      ),
                    hasDetails &&
                      isOpen &&
                      h(
                        'div',
                        { id: detailId, className: 'cp-as-drawer' },
                        isCodex && h(CodexAccounts, { client, ...codexAccounts }),
                        !isCodex && agents.accounts && h(AgentAccounts, {
                          key: a.id, client, agent: a, accounts: agents.accounts[a.id], refresh: agents.refreshAccounts,
                        }),
                        !isCodex && a.path &&
                          h(
                            'div',
                            { className: 'cp-as-detail-block' },
                            h('span', { className: 'cp-as-detail-label' }, '命令路径'),
                            h(
                              'div',
                              { className: 'cp-as-code-row' },
                              h('code', null, a.path),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'cp-as-copy-btn',
                                  onClick: () => copyValue('path:' + a.id, a.path),
                                },
                                copied === 'path:' + a.id ? '已复制' : '复制',
                              ),
                            ),
                          ),
                        !isCodex && a.login &&
                          h(
                            'div',
                            { className: 'cp-as-detail-block' },
                            h('span', { className: 'cp-as-detail-label' }, '在 Agent 中登录'),
                            h(
                              'small',
                              { className: 'cp-as-detail-hint' },
                              '在 DSH 宿主机上使用运行服务的用户执行，登录后点击上方「重新检测」。',
                            ),
                            h(
                              'div',
                              { className: 'cp-as-code-row' },
                              h('code', null, a.login),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'cp-as-copy-btn',
                                  onClick: () => copyValue('login:' + a.id, a.login),
                                },
                                copied === 'login:' + a.id ? '已复制' : '复制',
                              ),
                            ),
                          ),
                      ),
                  );
                }),
              ),
        ),
      tab === 'defaults' &&
        h(
          'div',
          { className: 'cp-as-prefs' },
          h(
            'div',
            { className: 'cp-as-pref-group' },
            h(
              'div',
              { className: 'cp-as-pref-row' },
              h(
                'div',
                { className: 'cp-as-pref-copy' },
                h('label', { htmlFor: 'cp-as-default-select', className: 'cp-as-pref-title' }, '默认 Agent'),
                h('small', null, '新建聊天时默认选中的引擎'),
              ),
              enabledAvailable.length > 0
                ? h(
                    'select',
                    {
                      id: 'cp-as-default-select',
                      className: 'cp-select cp-as-select',
                      value: current || '',
                      onChange: (e) => chooseDefault(e.target.value),
                    },
                    ...enabledAvailable.map((a) => h('option', { key: a.id, value: a.id }, a.name)),
                  )
                : h('span', { className: 'cp-as-tag' }, '请先启用 Agent'),
            ),
            h(PreferenceRow, {
              id: 'remember',
              title: '优先使用项目上次选择的 Agent',
              description: '在同一项目新建聊天时自动沿用上次使用的引擎',
              initial: true,
            }),
            h(PreferenceRow, {
              id: 'isolate',
              title: '新聊天默认使用独立 Git Worktree',
              description: '从 HEAD 创建隔离目录，不影响当前工作区未提交的修改',
            }),
          ),
          h(
            'div',
            { className: 'cp-as-pref-group' },
            h(
              'div',
              { className: 'cp-as-pref-row' },
              h(
                'div',
                { className: 'cp-as-pref-copy' },
                h('strong', null, 'Git 工作空间'),
                h('small', null, '查看或清理本插件创建的独立 Worktree 目录'),
              ),
              h('button', { type: 'button', className: 'cp-btn', onClick: workspace }, '管理工作空间'),
            ),
          ),
          h('p', { className: 'cp-as-footnote' }, '以上偏好设置仅保存在当前浏览器。'),
        ),
    ),
  );
}
