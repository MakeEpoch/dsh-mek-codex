import React, { useEffect, useState } from 'react';
import { RateLimits } from './rate-limits.js';
import { DisclosurePopover } from './popover.js';
import { Icon } from './icon.js';
import { agentEnabled } from '../hooks/use-agents.js';
import { RESOURCE_INTERVAL_MS, RESOURCES_SNAPSHOT, RESOURCES_TOPIC } from '../../shared/resources.js';
import { LOCAL_CODEX_ACCOUNT } from '../../shared/codex-accounts.js';
import { QUOTA_CACHE_MS } from '../../shared/rate-limits.js';
import { quotaMemory } from '../quota-memory.js';
const h = React.createElement;

const compactQuotaPairs = new Map([
  ['agy', { field: 'bucketId', windows: ['gemini-5h', 'gemini-weekly'] }],
  ['claude', { field: 'name', windows: ['5 小时', '周额度'] }],
  ['opencode', { field: 'name', windows: ['Go · 滚动额度', 'Go · 周额度'] }],
]);

function compactWindows(agentId, rows) {
  const available = rows.filter(row => Number.isFinite(row.remaining));
  const pair = compactQuotaPairs.get(agentId);
  if (pair) {
    const matches = pair.windows.map(window => available.find(row => row[pair.field] === window)).filter(Boolean);
    if (matches.length) return matches;
  }
  const weekly = available.find(row => /周|\bweekly\b|\b7\s*(?:天|d(?:ays?)?\b)/i.test(row.name));
  return [weekly ?? available[0]].filter(Boolean);
}

function formatMemory(bytes) {
  if (!Number.isFinite(bytes)) return '–';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)}G`;
  return `${Math.max(0, Math.round(bytes / 1024 ** 2))}M`;
}

function formatCpu(value) {
  return Number.isFinite(value) ? `${Math.round(value)}%` : '–';
}

function ResourceUsage({ client, sharedEvents }) {
  const [resource, setResource] = useState(null);
  useEffect(() => {
    let stop;
    const start = () => {
      if (sharedEvents) return sharedEvents.subscribe(RESOURCES_TOPIC, (event, data) => {
        if (event === RESOURCES_SNAPSHOT) setResource(data);
        else if (event === 'lost') setResource(null);
      });
      const controller = new AbortController();
      let pending = false;
      const load = async () => {
        if (pending) return;
        pending = true;
        try {
          const value = await client.call('system.resources', {}, controller.signal);
          if (!controller.signal.aborted) setResource(value);
        } catch {
          /* A later sample can recover a failed legacy request. */
        } finally { pending = false; }
      };
      void load();
      const timer = setInterval(load, RESOURCE_INTERVAL_MS);
      return () => {
        controller.abort();
        clearInterval(timer);
      };
    };
    const visibility = () => {
      if (document.hidden) {
        stop?.();
        stop = undefined;
      } else stop ??= start();
    };
    document.addEventListener('visibilitychange', visibility);
    visibility();
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      stop?.();
    };
  }, [client, sharedEvents]);
  const dsh = resource?.dsh;
  const agent = resource?.agent;
  return h(
    'div',
    {
      className: 'cp-resource-strip',
      'aria-label': 'DSH 与 Agent 资源',
      title: 'DSH 与 Agent 内存 / CPU',
    },
    h('span', { className: 'cp-resource-item' }, h('b', null, 'DSH'), ' ', formatMemory(dsh?.memory), ' · ', formatCpu(dsh?.cpu)),
    h('span', { className: 'cp-resource-item' }, h('b', null, 'Agent'), ' ', formatMemory(agent?.memory), ' · ', formatCpu(agent?.cpu)),
  );
}

function AgentUsage({ agent, client, account }) {
  const accountId = account?.id ?? LOCAL_CODEX_ACCOUNT;
  const label = accountId === LOCAL_CODEX_ACCOUNT ? agent.name : agent.name + ' · ' + account.label;
  const memory = quotaMemory(client);
  const key = `${agent.id}:${accountId}`;
  const [entry, setEntry] = useState(() => memory.get(key));
  const data = (entry?.key === key ? entry : memory.get(key))?.value;
  useEffect(() => {
    const saved = memory.get(key);
    if (saved?.until > Date.now()) {
      setEntry(saved);
      return;
    }
    const controller = new AbortController();
    client
      .call('agents.usage', { agentId: agent.id, ...(accountId !== LOCAL_CODEX_ACCOUNT && { accountId }) }, controller.signal)
      .then((value) => {
        if (controller.signal.aborted) return;
        const next = { key, value, until: Date.now() + (value.rows?.length ? QUOTA_CACHE_MS : 15_000) };
        memory.set(key, next);
        setEntry(next);
      })
      .catch((err) => {
        if (!controller.signal.aborted && !saved) setEntry({ key, value: { note: err.message } });
      });
    return () => controller.abort();
  }, [client, agent.id, accountId, memory, key]);
  const rows = data?.rows ?? [];
  // Agents without a provider quota should remain available in settings and
  // session creation, but do not occupy the compact quota strip.
  if (data && !rows.length) return null;
  const windows = compactWindows(agent.id, rows);
  const quotaLabel = [label + '额度', ...windows.map(row => `${row.name}剩余 ${row.remaining}%`)].join(' · ');
  return h(
    DisclosurePopover,
    {
      className: 'cp-compact-agent',
      summary: {
        'aria-label': quotaLabel,
        title: quotaLabel,
        'data-account-color': account?.color,
        className: 'cp-compact-usage-trigger' + (account?.color ? ' cp-account-quota' : ''),
      },
      trigger: h(
        React.Fragment,
        null,
        h(
          'span',
          { className: 'cp-agent-quota-icon', 'data-agent': agent.id, 'data-account-color': account?.color },
          h(Icon, { name: 'command', size: 13 }),
        ),
        h('span', { className: 'cp-compact-percent' }, windows.map(row => row.remaining).join('/') || '–'),
      ),
    },
    h(
      'div',
      { className: 'cp-popover cp-usage-detail' },
      h('strong', null, label),
      !data && h('small', null, '读取中…'),
      data?.note && h('small', { role: 'status' }, data.note),
      ...rows.map((row, index) =>
        h(
          'div',
          { className: 'cp-budget', key: index },
          h('span', { title: row.name }, row.name),
          h('div', {
            className: 'cp-quota-meter',
            role: 'meter',
            'aria-label': row.name + '剩余',
            'aria-valuenow': row.remaining,
            'aria-valuemin': 0,
            'aria-valuemax': 100,
            style: { '--cp-quota-value': row.remaining + '%' },
          }),
          h('b', null, row.remaining + '%'),
          row.reset &&
            h(
              'time',
              null,
              new Date(row.reset).toLocaleString('zh-CN', {
                month: 'numeric',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
              }) + ' 重置',
            ),
        ),
      ),
    ),
  );
}

export function SidebarUsage({ client, catalog, connected, sharedEvents, details, children, accounts = [], agentAccounts = {} }) {

  const codexEnabled = catalog.some(agent => agent.id === 'codex' && agentEnabled(agent));
  return h(React.Fragment, null,
    h(
      'div',
      { className: 'cp-usage-strip' },
      ...(codexEnabled ? (accounts.length ? accounts : [{ id: LOCAL_CODEX_ACCOUNT }])
        .filter(account => account.signedIn !== false)
        .map(account => h(RateLimits, { key: account.id, client, sharedEvents, connected, compact: true, account })) : []),
      ...catalog
        .filter((a) => a.id !== 'codex' && agentEnabled(a) && (a.path || a.available))
        .flatMap(agent => (agentAccounts[agent.id] || [{ id: LOCAL_CODEX_ACCOUNT, enabled: true }])
          .filter(account => account.enabled)
          .map(account => h(AgentUsage, { key: agent.id + ':' + account.id, agent, account, client }))),
      h(
        'button',
        {
          className: 'cp-usage-more',
          onClick: details,
          'aria-label': 'Agent 设置',
          title: 'Agent 设置',
        },
        h(Icon, { name: 'more', size: 14 }),
      ),
      children,
    ),
    connected && typeof client?.call === 'function' && h(ResourceUsage, { client, sharedEvents }),
  );
}
