import React, { useEffect, useState } from 'react';
import { RateLimits } from './rate-limits.js';
import { DisclosurePopover } from './popover.js';
import { Icon } from './icon.js';
import { agentEnabled } from '../hooks/use-agents.js';
const h = React.createElement;

function displayRows(agent, rows) {
  if (agent.id !== 'agy') return rows || [];
  const fiveHour = (rows || []).filter((row) => /5\s*(?:小时|h|hour)/i.test(row.name || ''));
  return fiveHour.length ? fiveHour : rows || [];
}

function compactPercent(rows) {
  const value = rows?.find((row) => Number.isFinite(row.remaining))?.remaining;
  return Number.isFinite(value) ? `${value}%` : '–';
}

function AgentUsage({ agent, client, revision }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    client
      .call('agents.usage', { agentId: agent.id }, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setData({ note: err.message });
      });
    return () => controller.abort();
  }, [client, agent.id, revision]);
  const rows = displayRows(agent, data?.rows);
  const percent = compactPercent(rows);
  return h(
    DisclosurePopover,
    {
      className: 'cp-compact-agent',
      summary: {
        'aria-label': `${agent.name}额度`,
        title: `${agent.name}额度`,
        className: 'cp-compact-usage-trigger',
      },
      trigger: h(
        React.Fragment,
        null,
        h(
          'span',
          { className: 'cp-agent-quota-icon', 'data-agent': agent.id },
          h(Icon, { name: 'command', size: 13 }),
        ),
        h('span', { className: 'cp-compact-percent' }, percent),
      ),
    },
    h(
      'div',
      { className: 'cp-popover cp-usage-detail' },
      h('strong', null, agent.name),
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

export function SidebarUsage({ client, catalog, connected, sharedEvents, details, children }) {
  const [revision, setRevision] = useState(0);
  useEffect(() => setRevision((value) => value + 1), [catalog]);
  return h(
    'div',
    { className: 'cp-usage-strip' },
    catalog.some((agent) => agent.id === 'codex' && agentEnabled(agent)) && h(RateLimits, { client, sharedEvents, connected, compact: true, revision }),
    ...catalog
      .filter((a) => a.id !== 'codex' && agentEnabled(a) && (a.path || a.available))
      .map((agent) => h(AgentUsage, { key: agent.id, agent, client, revision })),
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
    h(
      'button',
      {
        className: 'cp-usage-refresh',
        onClick: () => setRevision((n) => n + 1),
        'aria-label': '刷新额度',
        title: '刷新额度',
      },
      h(Icon, { name: 'refresh', size: 13 }),
    ),
    children,
  );
}
