import { randomUUID } from 'node:crypto';
import { QUOTA_CACHE_MS, RATE_LIMITS_PATCH, RATE_LIMITS_SNAPSHOT } from '../shared/rate-limits.js';
import { badRequest } from './helpers.js';

const idle = { status: 'loading', buckets: [], resetCredits: null };
const unavailable = () => Object.assign(new Error('暂时无法读取 Codex 额度'), { code: 'rate-limits-unavailable' });
const RESET_OFFER_LIFETIME_MS = 5 * 60_000;
const MAX_RESET_OFFERS = 256;
const resetOutcomes = new Set(['reset', 'alreadyRedeemed', 'nothingToReset', 'noCredit']);
const cardStatuses = new Set(['available', 'redeeming', 'redeemed', 'unknown']);

function resetCardStale() {
  return badRequest('重置卡已变化，请重新查看可用的重置卡', 'reset-card-stale');
}

function resetResultUnknown() {
  return badRequest('暂时无法确认重置结果，请重新查看额度和重置卡', 'reset-result-unknown');
}

function cardTimestamp(value) {
  return Number.isSafeInteger(value) && value > 0 && value < 8.64e12 ? value : null;
}

function availableCard(card) {
  const expiresAt = cardTimestamp(card.expiresAt);
  return card.status === 'available' && card.resetType === 'codexRateLimits' &&
    (card.expiresAt == null || expiresAt !== null && expiresAt * 1000 > Date.now());
}

function windowOf(window) {
  if (!Number.isFinite(window?.usedPercent)) return null;
  return {
    usedPercent: Math.min(100, Math.max(0, window.usedPercent)),
    windowDurationMins: Number.isSafeInteger(window.windowDurationMins) && window.windowDurationMins > 0 ? window.windowDurationMins : null,
    resetsAt: Number.isSafeInteger(window.resetsAt) && window.resetsAt > 0 && window.resetsAt < 8.64e12 ? window.resetsAt : null,
  };
}

function creditsOf(credits) {
  if (!credits || typeof credits !== 'object') return null;
  return {
    balance: typeof credits.balance === 'string' && credits.balance.trim() ? credits.balance : null,
    hasCredits: typeof credits.hasCredits === 'boolean' ? credits.hasCredits : null,
    unlimited: typeof credits.unlimited === 'boolean' ? credits.unlimited : null,
  };
}

function bucketOf(bucket, id = bucket?.limitId || 'codex') {
  return {
    id,
    name: typeof bucket?.limitName === 'string' ? bucket.limitName : null,
    planType: typeof bucket?.planType === 'string' && bucket.planType !== 'unknown' ? bucket.planType : null,
    primary: windowOf(bucket?.primary),
    secondary: windowOf(bucket?.secondary),
    credits: creditsOf(bucket?.credits),
  };
}

function mergePresent(previous, update) {
  if (!previous || !update) return update ?? previous ?? null;
  return { ...previous, ...Object.fromEntries(Object.entries(update).filter(([, value]) => value != null)) };
}

function mergeBucket(previous, update) {
  return {
    id: update.id,
    name: update.name ?? previous?.name ?? null,
    planType: update.planType ?? previous?.planType ?? null,
    primary: mergePresent(previous?.primary, update.primary),
    secondary: mergePresent(previous?.secondary, update.secondary),
    credits: mergePresent(previous?.credits, update.credits),
  };
}

function readSnapshot(response, updates) {
  const buckets = new Map(Object.entries(response?.rateLimitsByLimitId ?? {})
    .filter(([, value]) => value && typeof value === 'object').map(([id, value]) => [id, bucketOf(value, id)]));
  if (response?.rateLimits) {
    const primary = bucketOf(response.rateLimits);
    buckets.set(primary.id, mergeBucket(primary, buckets.get(primary.id) ?? primary));
  }
  for (const [id, update] of updates) buckets.set(id, mergeBucket(buckets.get(id), update));
  const count = response?.rateLimitResetCredits?.availableCount;
  return {
    status: 'ready',
    buckets: [...buckets.values()].filter(bucket => bucket.primary || bucket.secondary || bucket.credits),
    resetCredits: Number.isSafeInteger(count) && count > 0 ? count : null,
  };
}

function createResetCards(runtime, hub, refreshLimits) {
  let accountRevision = 0;
  let observedAccountId;
  let stopAccountWatch;
  let resetting = false;
  const offers = new Map();
  const attempts = new Map();

  function invalidateCards() {
    accountRevision++;
    observedAccountId = undefined;
    offers.clear();
    attempts.clear();
  }

  function observeAccountId(accountId) {
    if (observedAccountId !== undefined && observedAccountId !== accountId) invalidateCards();
    observedAccountId = accountId;
  }

  function watchAccount() {
    if (!stopAccountWatch) {
      stopAccountWatch = hub.subscribe(({ method }) => {
        if (method === 'account/updated' || method === 'runtime/changed') invalidateCards();
      });
    }
  }

  function isCurrent({ revision, epoch }) {
    const runtimeState = runtime.snapshot();
    return revision === accountRevision && epoch === runtimeState.epoch && runtimeState.status === 'connected';
  }

  async function readNativeCards() {
    try {
      const response = await runtime.request('account/rateLimits/read', { excludeResetCreditDetails: false }, 12_000);
      const accountId = typeof response?.accountId === 'string' && response.accountId.trim() ? response.accountId : null;
      return { details: response?.rateLimitResetCredits, accountId };
    } catch {
      throw badRequest('暂时无法读取 Codex 额度重置卡', 'reset-cards-unavailable');
    }
  }

  async function listResetCards() {
    watchAccount();
    const context = { revision: accountRevision, epoch: runtime.snapshot().epoch };
    const { details, accountId } = await readNativeCards();
    if (!isCurrent(context)) throw resetCardStale();
    observeAccountId(accountId);
    const count = details?.availableCount;
    const now = Date.now();
    for (const [id, offer] of offers) if (offer.validUntil <= now) offers.delete(id);
    const cards = Array.isArray(details?.credits) ? details.credits
      .filter(card => typeof card?.id === 'string' && card.id.trim())
      .slice(0, MAX_RESET_OFFERS)
      .map(card => {
        const id = randomUUID();
        const canRedeem = availableCard(card) && !attempts.get(card.id)?.redeemed;
        if (canRedeem) {
          offers.set(id, { revision: accountRevision, epoch: context.epoch, accountId, creditId: card.id, validUntil: now + RESET_OFFER_LIFETIME_MS });
          if (offers.size > MAX_RESET_OFFERS) offers.delete(offers.keys().next().value);
        }
        return {
          id,
          title: typeof card.title === 'string' ? card.title : null,
          description: typeof card.description === 'string' ? card.description : null,
          resetType: card.resetType === 'codexRateLimits' ? card.resetType : 'unknown',
          status: cardStatuses.has(card.status) ? card.status : 'unknown',
          grantedAt: cardTimestamp(card.grantedAt),
          expiresAt: cardTimestamp(card.expiresAt),
          canRedeem,
        };
      }) : null;
    return { availableCount: Number.isSafeInteger(count) && count >= 0 ? count : null, cards };
  }

  async function resetCard(payload) {
    if (payload?.confirmed !== true) throw badRequest('请先确认使用这张重置卡', 'reset-not-confirmed');
    if (resetting) throw badRequest('已有重置卡正在处理中，请稍后查看', 'reset-in-progress');
    const offer = typeof payload.cardId === 'string' ? offers.get(payload.cardId) : null;
    if (!offer || offer.validUntil <= Date.now() || !isCurrent(offer)) throw resetCardStale();
    resetting = true;
    try {
      const { details, accountId } = await readNativeCards();
      if (!isCurrent(offer)) throw resetCardStale();
      observeAccountId(accountId);
      const card = Array.isArray(details?.credits) && details.credits.find(card => card?.id === offer.creditId);
      if (accountId !== offer.accountId || offer.validUntil <= Date.now() || !card || !availableCard(card)) throw resetCardStale();
      const previous = attempts.get(offer.creditId);
      if (previous?.redeemed) throw resetCardStale();
      const idempotencyKey = previous?.idempotencyKey ?? randomUUID();
      attempts.set(offer.creditId, { idempotencyKey });
      let outcome;
      try {
        const response = await runtime.request('account/rateLimitResetCredit/consume', { creditId: offer.creditId, idempotencyKey }, 30_000);
        outcome = response?.outcome;
      } catch {
        if (isCurrent(offer)) void refreshLimits();
        throw resetResultUnknown();
      }
      if (!isCurrent(offer) || !resetOutcomes.has(outcome)) throw resetResultUnknown();
      if (outcome === 'reset' || outcome === 'alreadyRedeemed') attempts.set(offer.creditId, { idempotencyKey, redeemed: true });
      else attempts.delete(offer.creditId);
      for (const [id, candidate] of offers) if (candidate.creditId === offer.creditId) offers.delete(id);
      const snapshot = await refreshLimits();
      return { outcome, snapshot: isCurrent(offer) ? snapshot : null };
    } finally {
      resetting = false;
    }
  }

  function close() {
    stopAccountWatch?.();
    stopAccountWatch = undefined;
    invalidateCards();
  }

  return { listResetCards, resetCard, close };
}

export function createRateLimits(runtime, hub) {
  let state = idle, pending, generation = 0, stopHub, updatedAt = 0;
  const followers = new Set();

  function publish(next) {
    const patch = Object.fromEntries(Object.entries(next).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(state[key])));
    if (!Object.keys(patch).length) return;
    state = next;
    for (const output of followers) output.patch(RATE_LIMITS_SNAPSHOT, RATE_LIMITS_PATCH, patch);
  }

  function invalidate(next) {
    generation++;
    pending = undefined;
    updatedAt = 0;
    publish(next);
  }

  function read({ force = false } = {}) {
    stopHub ??= hub.subscribe(observe);
    if (pending) return pending.promise;
    if (!force && state.status === 'ready' && Date.now() - updatedAt < QUOTA_CACHE_MS) return Promise.resolve(state);
    const epoch = runtime.snapshot().epoch;
    const request = { generation, updates: new Map() };
    pending = request;
    request.promise = Promise.resolve()
      .then(() => runtime.request('account/rateLimits/read', { excludeResetCreditDetails: true }, 12_000))
      .then(response => {
        if (request.generation !== generation || epoch !== runtime.snapshot().epoch) throw unavailable();
        const next = readSnapshot(response, request.updates);
        updatedAt = Date.now();
        publish(next);
        return next;
      }).catch(() => {
        if (request.generation === generation && epoch === runtime.snapshot().epoch && state.status !== 'ready') {
          publish({ ...state, status: 'unavailable' });
        }
        throw unavailable();
      }).finally(() => {
        if (pending === request) pending = undefined;
      });
    return request.promise;
  }

  function observe({ method, params }) {
    if (method === 'account/updated' || method === 'runtime/changed') {
      const connected = runtime.snapshot().status === 'connected';
      invalidate(connected ? idle : { ...idle, status: 'unavailable' });
      if (connected && followers.size) void read().catch(() => {});
    } else if (method === 'account/rateLimits/updated' && params?.rateLimits) {
      const update = bucketOf(params.rateLimits);
      if (pending) pending.updates.set(update.id, mergeBucket(pending.updates.get(update.id), update));
      const buckets = new Map(state.buckets.map(bucket => [bucket.id, bucket]));
      const next = mergeBucket(buckets.get(update.id), update);
      if (next.primary || next.secondary || next.credits) {
        buckets.set(next.id, next);
        publish({ ...state, status: 'ready', buckets: [...buckets.values()] });
      }
    }
  }

  function follow(output, signal) {
    if (signal?.aborted) return;
    const first = !followers.size;
    followers.add(output);
    output.snapshot(RATE_LIMITS_SNAPSHOT, state);
    if (first) {
      if (runtime.snapshot().status === 'connected') void read().catch(() => {});
      else publish({ ...idle, status: 'unavailable' });
    }
    const stop = () => {
      if (!followers.delete(output)) return;
      signal?.removeEventListener('abort', stop);
    };
    signal?.addEventListener('abort', stop, { once: true });
    return stop;
  }

  const resetCards = createResetCards(runtime, hub, () => {
    invalidate(state);
    return read({ force: true }).catch(() => null);
  });
  function close() {
    stopHub?.();
    stopHub = undefined;
    followers.clear();
    invalidate(idle);
    resetCards.close();
  }
  return { ...resetCards, read, follow, close };
}
