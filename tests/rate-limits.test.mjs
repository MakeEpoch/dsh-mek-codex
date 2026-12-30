import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { RateLimits } from '../client/components/rate-limits.js';
import { EventHub } from '../host/events.js';
import { createRateLimits } from '../host/rate-limits.js';
import { RATE_LIMITS_PATCH, RATE_LIMITS_SNAPSHOT, RATE_LIMITS_TOPIC, accountRateLimitsTopic } from '../shared/rate-limits.js';

const h = React.createElement;
const primary = { usedPercent: 24, windowDurationMins: 300, resetsAt: 1_796_000_000 };
const weekly = { usedPercent: 42, windowDurationMins: 10_080, resetsAt: 1_796_600_000 };
const credits = { balance: '12.5', unlimited: false, hasCredits: true };
const snapshot = { status: 'ready', buckets: [{ id: 'codex', name: null, planType: 'pro', primary, secondary: weekly, credits }], resetCredits: 1 };

function channel() {
  const updates = [];
  return { updates, snapshot: (...args) => updates.push(args), patch: (...args) => updates.push(args) };
}

test('one read serves concurrent MEK followers and merges sparse updates while preserving account privacy', async () => {
  const hub = new EventHub();
  let resolve, requests = 0;
  const runtime = {
    snapshot: () => ({ status: 'connected', epoch: 1 }),
    request: async (method, params) => {
      assert.equal(method, 'account/rateLimits/read');
      assert.equal(params.excludeResetCreditDetails, true);
      requests++;
      return new Promise(done => { resolve = done; });
    },
  };
  const service = createRateLimits(runtime, hub);
  const one = channel(), two = channel();
  const signal = new AbortController();
  service.follow(one, signal.signal);
  const stop = service.follow(two);
  const read = service.read();
  await Promise.resolve();
  assert.equal(requests, 1);
  assert.equal(hub.listeners.size, 1);
  hub.push('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: { usedPercent: 27 }, credits: null } });
  resolve({
    accountId: 'not-for-the-browser',
    rateLimits: { limitId: 'codex', primary, secondary: weekly, credits, planType: 'pro' },
    rateLimitsByLimitId: { codex: { limitId: 'codex', secondary: weekly } },
    rateLimitResetCredits: { availableCount: 1, credits: [{ id: 'not-for-the-browser' }] },
  });
  const value = await read;
  assert.deepEqual(value, { ...snapshot, buckets: [{ ...snapshot.buckets[0], primary: { ...primary, usedPercent: 27 } }] });
  assert.match(JSON.stringify(one.updates), /rate-limits-updated/);
  assert.doesNotMatch(JSON.stringify(one.updates), /not-for-the-browser|accountId/);
  assert.deepEqual(one.updates, two.updates);
  hub.push('account/rateLimits/updated', { rateLimits: { limitId: 'codex', primary: { usedPercent: 36, resetsAt: null }, credits: { balance: null, hasCredits: false } } });
  assert.deepEqual(one.updates.at(-1), [RATE_LIMITS_SNAPSHOT, RATE_LIMITS_PATCH, { buckets: [{
    ...snapshot.buckets[0], primary: { ...primary, usedPercent: 36 }, credits: { ...credits, hasCredits: false },
  }] }]);
  signal.abort();
  stop();
  const reopened = channel();
  const stopReopened = service.follow(reopened);
  assert.equal(reopened.updates[0][1].buckets[0].primary.usedPercent, 36);
  assert.equal(requests, 1);
  stopReopened();
  hub.push('account/updated');
  const afterAccountChange = channel();
  service.follow(afterAccountChange);
  assert.equal(afterAccountChange.updates[0][1].status, 'loading');
  await Promise.resolve();
  assert.equal(requests, 2);
  resolve({ rateLimits: { secondary: weekly } });
  await service.read();
  service.close();
  assert.equal(hub.listeners.size, 0);
});

test('credential changes clear the display and prevent an older in-flight response from restoring it', async () => {
  const hub = new EventHub();
  const requests = [];
  const runtime = { snapshot: () => ({ status: 'connected', epoch: 1 }), request: () => new Promise(done => requests.push(done)) };
  const service = createRateLimits(runtime, hub), output = channel();
  const stop = service.follow(output);
  const discarded = service.read();
  await Promise.resolve();
  hub.push('account/updated');
  const current = service.read();
  await Promise.resolve();
  assert.equal(requests.length, 2);
  requests[0]({ rateLimits: { limitId: 'codex', primary } });
  requests[1]({ rateLimits: { limitId: 'codex', secondary: weekly } });
  await assert.rejects(discarded, error => error.code === 'rate-limits-unavailable');
  assert.deepEqual((await current).buckets[0], { id: 'codex', name: null, planType: null, primary: null, secondary: weekly, credits: null });
  assert.doesNotMatch(JSON.stringify(output.updates), /"usedPercent":24/);
  stop();
});

async function render(t, props) {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import('react-dom/client');
  const node = document.getElementById('root');
  const root = createRoot(node);
  t.after(async () => { await act(async () => root.unmount()); dom.window.close(); });
  await act(async () => root.render(h(RateLimits, props)));
  return node;
}

test('shared quota shows the weekly ring, renders both windows and responds without browser polling', async t => {
  let listener, reads = 0, stopped = 0;
  const node = await render(t, {
    connected: true,
    client: { rateLimits: async () => { reads++; return snapshot; } },
    sharedEvents: { subscribe(topic, handler) { assert.equal(topic, RATE_LIMITS_TOPIC); listener = handler; return () => { stopped++; }; } },
  });
  await act(async () => listener(RATE_LIMITS_SNAPSHOT, snapshot));
  assert.equal(node.querySelector('summary').getAttribute('aria-label'), 'Codex 额度，周额度剩余 58%');
  assert.equal(node.querySelector('summary').textContent, '58');
  const progress = node.querySelector('.cp-quota-ring.connected .cp-quota-progress');
  assert.equal(progress.getAttribute('stroke-dasharray'), '58 100');
  assert.equal(progress.getAttribute('stroke-linecap'), 'round');
  assert.equal(node.querySelector('[aria-label="5 小时额度剩余比例"]').getAttribute('aria-valuenow'), '76');
  assert.match(node.textContent, /Credits12.5/);
  assert.match(node.textContent, /Pro 计划/);
  assert.match(node.textContent, /可用额度重置次数1/);
  await act(async () => listener(RATE_LIMITS_PATCH, { buckets: [{ ...snapshot.buckets[0], secondary: { ...weekly, usedPercent: 55 } }] }));
  assert.equal(node.querySelector('summary').getAttribute('aria-label'), 'Codex 额度，周额度剩余 45%');
  assert.equal(reads, 0);
  await act(async () => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new window.Event('visibilitychange'));
  });
  assert.equal(stopped, 1);
});

test('without shared events the panel reads once on connection and displays a manual retry on failure', async t => {
  let reads = 0;
  const node = await render(t, {
    connected: true,
    client: { rateLimits: async () => { if (++reads === 1) throw new Error('unavailable'); return snapshot; } },
  });
  assert.equal(reads, 1);
  await act(async () => {
    node.querySelector('details').open = true;
    await new Promise(resolve => setTimeout(resolve, 10));
  });
  assert.equal(reads, 1);
  assert.match(node.textContent, /暂时无法读取 Codex 额度/);
  await act(async () => node.querySelector('button').click());
  assert.equal(reads, 2);
  assert.equal(node.querySelector('summary').textContent, '58');
});

test('an additional account uses its own quota topic and identity in the footer', async t => {
  const account = { id: '1e7a120b-32ce-4f5b-b167-e0d2bda23405', label: 'extra@example.test', color: 'rose' };
  let listener, reads = 0;
  const node = await render(t, {
    connected: true, compact: true, account,
    client: { rateLimits: async () => { reads++; return snapshot; } },
    sharedEvents: { topicFamilies: true, subscribe(topic, handler) {
      assert.equal(topic, accountRateLimitsTopic(account.id));
      listener = handler;
      return () => {};
    } },
  });
  await act(async () => listener(RATE_LIMITS_SNAPSHOT, snapshot));
  const summary = node.querySelector('summary');
  assert.equal(summary.getAttribute('aria-label'), 'Codex 额度 · extra@example.test · 5 小时额度剩余 76% · 周额度剩余 58%');
  assert.equal(summary.dataset.accountColor, 'rose');
  assert.equal(summary.textContent, '76/58');
  assert.match(node.querySelector('.cp-usage-detail').textContent, /extra@example\.test/);
  assert.equal(reads, 0);
  assert.equal(node.querySelector('.cp-quota-card-use'), null);
  await act(async () => listener(RATE_LIMITS_SNAPSHOT, { ...snapshot, buckets: [{ ...snapshot.buckets[0], primary: null }] }));
  assert.equal(summary.textContent, '58');
});

test('opening the reset-card view is read-only and explicit confirmation uses only the selected mock card', async t => {
  let listener, listReads = 0;
  const consumed = [];
  const node = await render(t, {
    connected: true,
    client: {
      rateLimits: async () => snapshot,
      rateLimitResetCards: async () => {
        listReads++;
        return { availableCount: 2, cards: [
          { id: 'mock-weekly', title: 'Full reset', description: "You've been granted one free rate limit reset.", expiresAt: 1796146800, canRedeem: true },
          { id: 'mock-expired', title: '已过期', canRedeem: false },
        ] };
      },
      consumeRateLimitResetCard: async id => {
        consumed.push(id);
        return { outcome: 'reset', snapshot: { ...snapshot, resetCredits: 1 } };
      },
    },
    sharedEvents: { subscribe(_topic, handler) { listener = handler; return () => {}; } },
  });
  await act(async () => listener(RATE_LIMITS_SNAPSHOT, { ...snapshot, resetCredits: 2 }));
  assert.equal(listReads, 0);
  await act(async () => node.querySelector('summary').click());
  await act(async () => node.querySelector('.cp-quota-card-entry').click());
  assert.equal(listReads, 1);
  assert.match(node.querySelector('.cp-quota-card time').textContent, /将于 \d+月\d+日 .*到期/);
  assert.match(node.querySelector('.cp-quota-card strong').textContent, /完全重置/);
  assert.doesNotMatch(node.querySelector('.cp-quota-card').textContent, /free rate limit reset/);
  const [weekly, expired] = node.querySelectorAll('.cp-quota-card-use');
  assert.equal(expired.disabled, true);
  await act(async () => weekly.click());
  assert.deepEqual(consumed, []);
  const button = label => [...node.querySelectorAll('button')].find(button => button.textContent === label);
  await act(async () => button('取消').click());
  assert.deepEqual(consumed, []);
  await act(async () => node.querySelector('.cp-quota-card-use').click());
  await act(async () => button('确认重置').click());
  assert.deepEqual(consumed, ['mock-weekly']);
  assert.match(node.textContent, /额度已重置/);
  await act(async () => button('返回额度').click());
  assert.match(node.querySelector('.cp-quota-card-entry').textContent, /次数1$/);
  await act(async () => document.body.click());
  assert.equal(node.querySelector('details').open, false);
});
