import React, { useCallback, useEffect, useRef, useState } from 'react';
import { QUOTA_CACHE_MS, RATE_LIMITS_PATCH, RATE_LIMITS_SNAPSHOT, RATE_LIMITS_TOPIC, accountRateLimitsTopic } from '../../shared/rate-limits.js';
import { DisclosurePopover } from './popover.js';
import { LOCAL_CODEX_ACCOUNT } from '../../shared/codex-accounts.js';
import { quotaMemory } from '../quota-memory.js';

const h = React.createElement;
const empty = { status: 'loading', buckets: [], resetCredits: null };
const resetFormat = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const expirationFormat = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset',
});
const plans = new Map([
  ['free', 'Free'], ['go', 'Go'], ['plus', 'Plus'], ['pro', 'Pro'], ['prolite', 'Pro Lite'], ['promax', 'Pro Max'],
  ['team', 'Team'], ['business', 'Business'], ['enterprise', 'Enterprise'], ['edu', 'Edu'],
]);

function windowLabel(window, secondary) {
  const minutes = window.windowDurationMins;
  if (!minutes) return secondary ? '长期额度' : '短时额度';
  if (minutes === 10_080) return '周额度';
  if (minutes % 1440 === 0) return `${minutes / 1440} 天额度`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时额度`;
  return `${minutes} 分钟额度`;
}

function remaining(window) {
  return Math.round(100 - window.usedPercent);
}

function creditsLabel(credits) {
  if (credits.unlimited) return '无限';
  if (credits.hasCredits === false) return '无可用 Credits';
  if (credits.balance !== null) return credits.balance;
  return credits.hasCredits ? '有可用 Credits' : '—';
}

function WindowLimit({ window, secondary = false, compact }) {
  const percent = remaining(window);
  const label = windowLabel(window, secondary);
  return h('div', { className: 'cp-quota-window' },
    h('div', { className: 'cp-quota-line' }, h('span', null, label), h('strong', null, compact ? percent+'%' : `剩余 ${percent}%`)),
    h('div', { className: 'cp-quota-meter', role: 'meter', 'aria-label': `${label}剩余比例`, 'aria-valuemin': 0, 'aria-valuemax': 100,
      'aria-valuenow': percent, style: { '--cp-quota-value': `${percent}%` } }),
    window.resetsAt ? h('time', { dateTime: new Date(window.resetsAt * 1000).toISOString() },
      `${resetFormat.format(window.resetsAt * 1000)} 重置`) : null);
}

function QuotaBucket({ bucket, titled, compact }) {
  return h('section', { className: 'cp-quota-bucket' },
    titled ? h('h4', null, bucket.name || (bucket.id === 'codex' ? 'Codex' : bucket.id)) : null,
    bucket.primary ? h(WindowLimit, { window: bucket.primary, compact }) : null,
    bucket.secondary ? h(WindowLimit, { window: bucket.secondary, secondary: true, compact }) : null,
    bucket.credits ? h('div', { className: 'cp-quota-line cp-quota-credits' }, h('span', null, 'Credits'), h('strong', null, creditsLabel(bucket.credits))) : null);
}

const resetOutcomes = new Map([
  ['reset', '额度已重置'],
  ['nothingToReset', '当前没有需要重置的额度'],
  ['noCredit', '这张卡已不可用'],
  ['alreadyRedeemed', '这张卡已使用'],
]);

const isFullReset = card => /^(full reset|完全重置)$/i.test(card.title?.trim() ?? '');
const cardTitle = card => isFullReset(card) ? '完全重置' : card.title || '额度重置卡';

function expirationLabel(seconds) {
  const { month, day, hour, minute, timeZoneName } = Object.fromEntries(
    expirationFormat.formatToParts(seconds * 1000).map(({ type, value }) => [type, value]),
  );
  return `将于 ${month}月${day}日 ${timeZoneName} ${hour}:${minute} 到期`;
}

function QuotaRing({ connected, percent }) {
  return h('span', { className: `cp-quota-ring${connected ? ' connected' : ''}`, 'aria-hidden': true },
    h('svg', { viewBox: '0 0 32 32', fill: 'none', strokeWidth: 2.5 },
      h('circle', { cx: 16, cy: 16, r: 13.5, className: 'cp-quota-track' }),
      percent > 0 ? h('circle', { cx: 16, cy: 16, r: 13.5, pathLength: 100, strokeLinecap: 'round',
        strokeDasharray: percent === 100 ? undefined : `${percent} 100`, className: 'cp-quota-progress' }) : null),
    h('strong', null, percent ?? '–'));
}

function ResetCards({ client, onBack, onUpdated }) {
  const [state, setState] = useState(null);
  const [selected, setSelected] = useState(null);
  const [revision, setRevision] = useState(0);
  const [readError, setReadError] = useState('');
  const [message, setMessage] = useState('');
  const [working, setWorking] = useState(false);
  const consuming = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    setState(null);
    setReadError('');
    void client.rateLimitResetCards(controller.signal).then(result => {
      if (!controller.signal.aborted) setState(result);
    }).catch(error => {
      if (!controller.signal.aborted) setReadError(error?.message || '暂时无法读取重置卡');
    });
    return () => controller.abort();
  }, [client, revision]);

  async function reset() {
    if (!selected?.canRedeem || consuming.current) return;
    consuming.current = true;
    setWorking(true);
    setMessage('');
    try {
      const result = await client.consumeRateLimitResetCard(selected.id);
      onUpdated(result.snapshot);
      setSelected(null);
      setMessage(resetOutcomes.get(result.outcome) ?? '请刷新额度核对重置结果');
      setRevision(value => value + 1);
    } catch (error) {
      setMessage(error?.message || '暂时无法核实重置结果');
    } finally {
      consuming.current = false;
      setWorking(false);
    }
  }

  return h(React.Fragment, null,
    h('header', { className: 'cp-quota-line' }, h('strong', null, '额度重置卡'),
      h('button', { type: 'button', className: 'cp-link', onClick: onBack, disabled: working }, '返回额度')),
    message ? h('p', { className: 'cp-quota-card-result', role: 'status' }, message) : null,
    selected ? h(React.Fragment, null,
      h('p', { className: 'cp-quota-card-result' }, `使用「${cardTitle(selected)}」重置额度？确认会消耗 1 张卡。`),
      h('div', { className: 'cp-quota-card-actions' },
        h('button', { type: 'button', className: 'cp-btn', disabled: working, onClick: () => { setSelected(null); setMessage(''); } }, '取消'),
        h('button', { type: 'button', className: 'cp-btn primary', disabled: working, onClick: reset }, working ? '正在重置…' : '确认重置')))
      : readError ? h(React.Fragment, null, h('p', { className: 'cp-quota-card-result', role: 'status' }, readError),
        h('button', { type: 'button', className: 'cp-link', onClick: () => setRevision(value => value + 1) }, '重新读取'))
      : !state ? h('p', { className: 'cp-quota-status', role: 'status' }, '正在读取重置卡…')
      : !state.cards?.length ? h('p', { className: 'cp-quota-card-result' },
        state.cards === null && state.availableCount > 0 ? '当前账号未返回重置卡详情' : '没有可用的重置卡')
      : h('ul', { className: 'cp-quota-card-list' }, state.cards.map((card, index) =>
        h('li', { key: card.id ?? index, className: 'cp-quota-card' },
          h('div', { className: 'cp-quota-card-info' }, h('strong', null, cardTitle(card)),
            card.expiresAt ? h('time', { dateTime: new Date(card.expiresAt * 1000).toISOString() },
              expirationLabel(card.expiresAt)) : null,
            card.description && !isFullReset(card) ? h('span', { className: 'cp-quota-card-description' }, card.description) : null),
          h('button', { type: 'button', className: 'cp-quota-card-use', disabled: !card.canRedeem,
            onClick: () => { setSelected(card); setMessage(''); } }, card.canRedeem ? '使用重置额度' : '暂不可用')))));
}

export function RateLimits({ client, sharedEvents, connected, menuName, inline, compact, account }) {
  const accountId = account?.id === LOCAL_CODEX_ACCOUNT ? undefined : account?.id;
  const accountLabel = account?.loginLabel || account?.label;
  const memory = quotaMemory(client);
  const cacheKey = JSON.stringify(['codex', accountId, accountLabel]);
  const [entry, setEntry] = useState(() => memory.get(cacheKey));
  const latest = useRef(entry);
  const snapshot = (entry?.key === cacheKey ? entry : memory.get(cacheKey))?.snapshot ?? empty;
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [showCards, setShowCards] = useState(false);
  const pending = useRef(null), updates = useRef(0);
  const color = account?.color || (accountId ? 'teal' : 'blue');
  const events = accountId && !sharedEvents?.topicFamilies ? undefined : sharedEvents;
  const topic = accountId ? accountRateLimitsTopic(accountId) : RATE_LIMITS_TOPIC;
  const supported = typeof client?.rateLimits === 'function';
  const update = useCallback((data, patch = false) => {
    const previous = latest.current?.key === cacheKey ? latest.current.snapshot : memory.get(cacheKey)?.snapshot ?? empty;
    const next = patch ? { ...previous, ...data } : data;
    const stored = { key: cacheKey, snapshot: next, until: Date.now() + QUOTA_CACHE_MS };
    if (next.status === 'ready') memory.set(cacheKey, stored);
    else if (next.status === 'loading') memory.delete(cacheKey);
    latest.current = stored;
    setEntry(stored);
  }, [memory, cacheKey]);
  const load = useCallback(async (force = false) => {
    if (!connected || !supported || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const version = updates.current;
    setRefreshing(true);
    setFailed(false);
    try {
      const result = await client.rateLimits(controller.signal, accountId, force);
      if (!controller.signal.aborted && version === updates.current) update(result);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setRefreshing(false);
      }
    }
  }, [client, connected, supported, accountId, update]);

  useEffect(() => {
    const saved = memory.get(cacheKey);
    latest.current = saved;
    setEntry(saved);
    setFailed(false);
    setRefreshing(false);
    setShowCards(false);
    if (!connected || !supported) return;
    let stop;
    function syncVisibility() {
      if (document.hidden) {
        stop?.();
        stop = undefined;
      } else if (events && !stop) {
        stop = events.subscribe(topic, (event, data) => {
          if (event === RATE_LIMITS_SNAPSHOT) update(data);
          else if (event === RATE_LIMITS_PATCH) update(data, true);
          else if (event !== 'lost') return;
          if (event === 'lost' || data?.status === 'loading') setShowCards(false);
          updates.current++;
          setFailed(false);
        });
      }
    }
    if (events) {
      document.addEventListener('visibilitychange', syncVisibility);
      syncVisibility();
    } else if (!(saved?.until > Date.now())) void load();
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility);
      stop?.();
      pending.current?.abort();
      pending.current = null;
    };
  }, [connected, load, events, supported, topic, memory, cacheKey, update]);

  if (!supported) return null;
  const buckets = snapshot.buckets;
  const withWindows = buckets.filter(bucket => bucket.primary || bucket.secondary);
  const leading = withWindows.find(bucket => bucket.id === 'codex') ?? withWindows[0];
  const windows = [leading?.primary, leading?.secondary].filter(Boolean);
  const weekly = windows.find(window => window.windowDurationMins === 10_080);
  const short = windows.find(window => window.windowDurationMins > 0 && window.windowDurationMins <= 1440);
  const featured = weekly ?? windows[0];
  const compactWindows = short && weekly ? [short, weekly] : featured ? [featured] : [];
  const compactLabel = compactWindows.map(window => `${windowLabel(window, window === leading?.secondary)}剩余 ${remaining(window)}%`).join(' · ');
  const percent = featured ? remaining(featured) : null;
  const quotaLabel = featured ? `${windowLabel(featured, featured === leading?.secondary)}剩余 ${percent}%` : null;
  const plan = plans.get((buckets.find(bucket => bucket.id === 'codex') ?? leading)?.planType);
  const hasData = buckets.length > 0 || snapshot.resetCredits !== null;
  let message;
  if (!connected) message = '连接后可查看 Codex 额度';
  else if (failed || snapshot.status === 'unavailable') message = '暂时无法读取 Codex 额度';
  else if (refreshing || snapshot.status === 'loading') message = '正在读取…';
  else if (snapshot.status === 'ready' && !hasData) message = '当前登录方式未提供 Codex 额度';

  const canViewCards = !accountId && typeof client.rateLimitResetCards === 'function' && typeof client.consumeRateLimitResetCard === 'function';
  const updateAfterReset = next => {
    if (!next) { void load(true); return; }
    updates.current++;
    update(next);
  };
  const cardsOpen = showCards && connected && canViewCards;
  const inlineDetails = h('section', null,
    h('strong', null, accountLabel || 'Codex', plan ? ' · ' + plan : ''),
    message && h('small', { role: 'status' }, message),
    ...buckets.map(bucket => h(QuotaBucket, { key: bucket.id, bucket, compact: true, titled: buckets.length > 1 || bucket.id !== 'codex' })),
    connected && canViewCards && snapshot.resetCredits != null && h('button', { className: 'cp-link', onClick: () => setShowCards(true) }, '额度重置卡 · ' + snapshot.resetCredits),
    cardsOpen && h(ResetCards, { client, onBack: () => setShowCards(false), onUpdated: updateAfterReset }));
  if (compact) return h(DisclosurePopover, {
    className: 'cp-compact-quota',
    summary: {
      'aria-label': ['Codex 额度', accountLabel, compactLabel].filter(Boolean).join(' · '),
      title: [accountLabel, compactLabel].filter(Boolean).join(' · ') || 'Codex额度',
      'data-account-color': color,
      className: 'cp-compact-usage-trigger cp-account-quota',
    },
    trigger: h(React.Fragment, null,
      h('span', { className: 'cp-account-quota-dot', 'aria-hidden': true }),
      h('span', { className: 'cp-compact-percent' }, compactWindows.map(remaining).join('/') || '–')),
  }, h('div', { className: 'cp-popover cp-usage-detail' }, inlineDetails));
  if (inline) return inlineDetails;
  return h(DisclosurePopover, { className: 'cp-rate-limits', name: menuName, onClose: () => setShowCards(false),
    summary: { 'aria-label': quotaLabel ? `Codex 额度，${quotaLabel}` : 'Codex 额度', title: quotaLabel ?? 'Codex 额度' },
    trigger: h(QuotaRing, { connected, percent }) },
  h('div', { className: `cp-popover cp-quota-popover${cardsOpen ? ' cp-quota-popover-cards' : ''}` }, cardsOpen
    ? h(ResetCards, { client, onBack: () => setShowCards(false), onUpdated: updateAfterReset })
    : h(React.Fragment, null,
    h('header', { className: 'cp-quota-line' }, h('strong', null, '额度'),
      h('button', { type: 'button', className: 'cp-link', onClick: () => load(true), disabled: !connected || refreshing }, '刷新额度')),
    plan ? h('p', { className: 'cp-quota-status' }, `额度来源 · ${plan} 计划`) : null,
    message ? h('p', { className: 'cp-quota-status', role: 'status' }, message) : null,
    ...buckets.map(bucket => h(QuotaBucket, { key: bucket.id, bucket, titled: buckets.length > 1 || bucket.id !== 'codex' })),
    connected && snapshot.resetCredits !== null ? h(canViewCards ? 'button' : 'div', {
      className: `cp-quota-line cp-quota-credits${canViewCards ? ' cp-quota-card-entry' : ''}`,
      ...(canViewCards && { type: 'button', onClick: () => setShowCards(true) }),
    }, h('span', null, '可用额度重置次数'), h('strong', null, snapshot.resetCredits)) : null)));
}
