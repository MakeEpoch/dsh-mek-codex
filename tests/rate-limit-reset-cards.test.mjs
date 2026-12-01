import assert from 'node:assert/strict';
import test from 'node:test';
import { EventHub } from '../host/events.js';
import { createRateLimits } from '../host/rate-limits.js';
import { RATE_LIMITS_PATCH, RATE_LIMITS_SNAPSHOT } from '../shared/rate-limits.js';

const credit = {
  id: 'native-reset-credit',
  title: 'Weekly reset',
  description: 'Reset an eligible Codex window',
  status: 'available',
  resetType: 'codexRateLimits',
  grantedAt: 1_700_000_000,
  expiresAt: null,
};

function setup(t) {
  const hub = new EventHub();
  const calls = [];
  let cards = [credit];
  let epoch = 1;
  let accountId = null;
  let detailCount = 3;
  let onConsume = async () => ({ outcome: 'reset' });
  let onDetails = async () => cards;
  const runtime = {
    snapshot: () => ({ status: 'connected', epoch }),
    request: async (method, params) => {
      calls.push({ method, params });
      if (method === 'account/rateLimitResetCredit/consume') return onConsume(params);
      assert.equal(method, 'account/rateLimits/read');
      const credits = params.excludeResetCreditDetails ? null : await onDetails();
      return { accountId, rateLimitResetCredits: { availableCount: detailCount, credits } };
    },
  };
  const service = createRateLimits(runtime, hub);
  t.after(service.close);
  return {
    calls, hub, service,
    setCards(next) { cards = next; },
    setDetails(next) { onDetails = next; },
    setConsume(next) { onConsume = next; },
    setCount(next) { detailCount = next; },
    setAccountId(next) { accountId = next; },
    nextEpoch() { epoch++; },
    consumeCalls: () => calls.filter(call => call.method === 'account/rateLimitResetCredit/consume'),
  };
}

test('background quota omits card details and explicit card offers never expose native IDs', async t => {
  const fixture = setup(t);
  const { calls, service, consumeCalls } = fixture;
  await service.read();
  assert.deepEqual(calls[0].params, { excludeResetCreditDetails: true });
  fixture.setCards([
    credit,
    { ...credit, id: 'expired-card', expiresAt: 1_700_000_000 },
    { ...credit, id: 'unknown-card', resetType: 'unknown' },
  ]);
  const result = await service.listResetCards();
  assert.deepEqual(calls[1].params, { excludeResetCreditDetails: false });
  assert.equal(result.availableCount, 3);
  assert.equal(result.cards.length, 3);
  const [card, expired, unsupported] = result.cards;
  assert.equal(card.title, credit.title);
  assert.equal(card.canRedeem, true);
  assert.equal(expired.canRedeem, false);
  assert.equal(unsupported.canRedeem, false);
  assert.doesNotMatch(JSON.stringify(result), /native-reset-credit|expired-card|unknown-card/);
  await assert.rejects(service.resetCard({ cardId: card.id }), { code: 'reset-not-confirmed' });
  await assert.rejects(service.resetCard({ confirmed: true }), { code: 'reset-card-stale' });
  await assert.rejects(service.resetCard({ cardId: credit.id, confirmed: true }), { code: 'reset-card-stale' });
  await assert.rejects(service.resetCard({ cardId: expired.id, confirmed: true }), { code: 'reset-card-stale' });
  assert.equal(consumeCalls().length, 0);
  fixture.setCards(null);
  assert.deepEqual(await service.listResetCards(), { availableCount: 3, cards: null });
  fixture.setCards([]);
  fixture.setCount(0);
  assert.deepEqual(await service.listResetCards(), { availableCount: 0, cards: [] });
});

test('the explicit reset sends the verified native ID only once and refreshes shared quotas', async t => {
  const fixture = setup(t);
  const { service, consumeCalls } = fixture;
  const patches = [];
  const stop = service.follow({ snapshot() {}, patch: (...values) => patches.push(values) });
  t.after(stop);
  await service.read();
  const first = (await service.listResetCards()).cards[0];
  const second = (await service.listResetCards()).cards[0];
  let finish;
  fixture.setConsume(() => new Promise(resolve => { finish = resolve; }));
  const action = service.resetCard({ cardId: first.id, confirmed: true });
  await assert.rejects(service.resetCard({ cardId: second.id, confirmed: true }), { code: 'reset-in-progress' });
  assert.equal(consumeCalls().length, 1);
  assert.equal(consumeCalls()[0].params.creditId, credit.id);
  assert.match(consumeCalls()[0].params.idempotencyKey, /^[0-9a-f-]+$/);
  fixture.setCount(2);
  finish({ outcome: 'reset' });
  assert.equal((await action).snapshot.resetCredits, 2);
  assert.deepEqual(patches.at(-1), [RATE_LIMITS_SNAPSHOT, RATE_LIMITS_PATCH, { resetCredits: 2 }]);
  await assert.rejects(service.resetCard({ cardId: first.id, confirmed: true }), { code: 'reset-card-stale' });
  await assert.rejects(service.resetCard({ cardId: second.id, confirmed: true }), { code: 'reset-card-stale' });
  assert.equal(consumeCalls().length, 1);
});

test('fresh validation checks availability and rejects credentials changed during validation', async t => {
  const fixture = setup(t);
  const { service, hub, consumeCalls } = fixture;
  const first = (await service.listResetCards()).cards[0];
  fixture.setCards([{ ...credit, status: 'redeemed' }]);
  await assert.rejects(service.resetCard({ cardId: first.id, confirmed: true }), { code: 'reset-card-stale' });
  fixture.setCards([credit]);
  const second = (await service.listResetCards()).cards[0];
  let finishDetails;
  fixture.setDetails(() => new Promise(resolve => { finishDetails = resolve; }));
  const pending = service.resetCard({ cardId: second.id, confirmed: true });
  hub.push('account/updated', { authMode: 'chatgpt' });
  finishDetails([credit]);
  await assert.rejects(pending, { code: 'reset-card-stale' });
  await assert.rejects(service.resetCard({ cardId: second.id, confirmed: true }), { code: 'reset-card-stale' });
  fixture.setDetails(async () => [credit]);
  const third = (await service.listResetCards()).cards[0];
  fixture.nextEpoch();
  await assert.rejects(service.resetCard({ cardId: third.id, confirmed: true }), { code: 'reset-card-stale' });
  assert.equal(consumeCalls().length, 0);
});

test('an uncertain reset never auto-retries and a later explicit attempt reuses its idempotency key', async t => {
  const fixture = setup(t);
  const { service, consumeCalls } = fixture;
  const first = (await service.listResetCards()).cards[0];
  fixture.setConsume(() => { throw Error('connection lost'); });
  await assert.rejects(service.resetCard({ cardId: first.id, confirmed: true }), { code: 'reset-result-unknown' });
  assert.equal(consumeCalls().length, 1);
  fixture.setConsume(() => ({ outcome: 'alreadyRedeemed' }));
  const retry = (await service.listResetCards()).cards[0];
  const result = await service.resetCard({ cardId: retry.id, confirmed: true });
  assert.equal(result.outcome, 'alreadyRedeemed');
  assert.deepEqual(consumeCalls().map(call => call.params), [consumeCalls()[0].params, consumeCalls()[0].params]);
});

test('a silent account change invalidates an offered card even when the native credit ID still matches', async t => {
  const fixture = setup(t);
  const { service, consumeCalls } = fixture;
  fixture.setAccountId('account-a');
  const first = await service.listResetCards();
  assert.doesNotMatch(JSON.stringify(first), /account-a/);
  fixture.setAccountId('account-b');
  await assert.rejects(service.resetCard({ cardId: first.cards[0].id, confirmed: true }), { code: 'reset-card-stale' });
  assert.equal(consumeCalls().length, 0);
  const second = await service.listResetCards();
  assert.equal(second.cards[0].canRedeem, true);
  assert.doesNotMatch(JSON.stringify(second), /account-b/);
});
