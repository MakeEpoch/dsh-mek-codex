import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRegistry } from '../host/agents/registry.js';
import { quotaRows, createUsage } from '../host/agents/usage.js';
import { mapGrokBilling } from '../host/agents/grok-usage.js';

const END = '2026-12-25T15:30:01.507+00:00';
const START = '2026-12-18T15:30:01.507+00:00';
const PERIOD = {
  currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', start: START, end: END },
  billingPeriodStart: START,
  billingPeriodEnd: END,
};
const SECRET = 'secret-token-value';

function weeklyConfig(extra = {}) {
  return { config: { ...PERIOD, ...extra } };
}
function registry() {
  const agents = createRegistry();
  agents.register({ id: 'grok', name: 'Grok', health: () => ({ available: true }) });
  return agents;
}
function authFile(dir, body) {
  writeFileSync(join(dir, 'auth.json'), JSON.stringify(body));
}
function xaiAuth(dir, extra = {}) {
  authFile(dir, {
    'https://auth.x.ai::test': { key: SECRET, user_id: 'user-1', expires_at: '2099-01-01T00:00:00.000Z', ...extra },
  });
}

test('Grok billing maps weekly credits, omitted zero, and monthly included usage', () => {
  const live = mapGrokBilling(weeklyConfig({ creditUsagePercent: 1, prepaidBalance: { val: 0 } }));
  assert.equal(live.fallback, false);
  assert.deepEqual(quotaRows('grok', { windows: live.windows }), [{ name: '周额度', remaining: 99, reset: Date.parse(END) }]);

  const reset = mapGrokBilling(weeklyConfig({ onDemandCap: { val: 0 }, onDemandUsed: { val: 0 }, subscriptionTier: 'SuperGrok' }));
  assert.equal(reset.windows[0].used, 0);
  assert.equal(quotaRows('grok', { windows: reset.windows })[0].remaining, 100);

  const omitted = mapGrokBilling(weeklyConfig({ prepaidBalance: { val: 0 } }));
  assert.equal(omitted.fallback, true);
  const recovered = mapGrokBilling(weeklyConfig({ prepaidBalance: { val: 0 } }), {
    config: { onDemandCap: { val: 0 }, used: { val: 0 } },
  });
  assert.deepEqual(recovered.windows.map((window) => window.name + window.used), ['周额度0']);

  const monthly = mapGrokBilling({ creditUsagePercent: undefined, monthlyLimit: { val: '150000' }, used: { val: 837 } });
  assert.equal(monthly.windows[0].name, '月额度');
  assert.equal(quotaRows('grok', { windows: monthly.windows })[0].remaining, 99);

  const free = mapGrokBilling(weeklyConfig({ subscriptionTier: 'free', prepaidBalance: { val: 0 } }), { config: {} });
  assert.deepEqual(free.windows, []);
  assert.equal(mapGrokBilling({ creditUsagePercent: 55, billingPeriodEnd: END }).windows[0].used, 55);
});

test('Grok quota reads the official billing host and never returns the access token', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mek-grok-usage-'));
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, authorization: options.headers.Authorization, user: options.headers['x-userid'] });
    assert.equal(options.redirect, 'error');
    return new Response(JSON.stringify(weeklyConfig({ creditUsagePercent: 1, prepaidBalance: { val: 0 } })), { status: 200 });
  };
  try {
    xaiAuth(dir);
    const read = createUsage(dir, { agents: { grok: { env: { HOME: dir, GROK_HOME: dir } } } }, registry());
    const value = await read({ agentId: 'grok' });
    assert.deepEqual(value.rows, [{ name: '周额度', remaining: 99, reset: Date.parse(END) }]);
    assert.equal(value.note, '');
    assert.deepEqual(calls.map((call) => call.url), ['https://cli-chat-proxy.grok.com/v1/billing?format=credits']);
    assert.equal(calls[0].authorization, 'Bearer ' + SECRET);
    assert.equal(calls[0].user, 'user-1');
    assert.doesNotMatch(JSON.stringify(value), new RegExp(SECRET));
  } finally {
    globalThis.fetch = original;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Grok quota reports login, provider-managed limits, and the terminal fallback without secrets', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mek-grok-usage-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const config = { agents: { grok: { env: { HOME: dir, GROK_HOME: dir } } } };

  globalThis.fetch = async () => new Response('no', { status: 401 });
  xaiAuth(dir);
  const denied = await createUsage(dir, config, registry())({ agentId: 'grok' });
  assert.match(denied.note, /登录/);
  assert.doesNotMatch(JSON.stringify(denied), new RegExp(SECRET));

  globalThis.fetch = async () => {
    throw new Error('network down ' + SECRET);
  };
  const offline = await createUsage(dir, config, registry())({ agentId: 'grok' });
  assert.match(offline.note, /稍后重试/);
  assert.doesNotMatch(offline.note, /secret-token|\/usage/);

  const missing = await createUsage(dir, { agents: { grok: { env: { HOME: dir, GROK_HOME: join(dir, 'absent') } } } }, registry())({
    agentId: 'grok',
  });
  assert.match(missing.note, /登录/);

  const bin = join(dir, 'grok');
  authFile(dir, { 'cursor::session': { key: SECRET, user_id: 'cursor-user', expires_at: '2099-01-01T00:00:00.000Z' } });
  writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' '{"status":"ok","period":"weekly","usedPercent":12,"resetsAt":"${END}"}'\n`, {
    mode: 0o700,
  });
  let fetched = false;
  globalThis.fetch = async () => {
    fetched = true;
    return new Response('{}', { status: 500 });
  };
  const cursor = await createUsage(dir, { agents: { grok: { command: bin, env: config.agents.grok.env } } }, registry())({
    agentId: 'grok',
  });
  assert.equal(fetched, false);
  assert.equal(cursor.rows[0].remaining, 88);
  assert.equal(cursor.note, '');

  writeFileSync(
    bin,
    `#!/bin/sh\necho '${SECRET}' >&2\necho "Error: grok usage can't show your plan's usage here yet" >&2\nexit 1\n`,
    { mode: 0o700 },
  );
  const shell = await createUsage(dir, { agents: { grok: { command: bin, env: config.agents.grok.env } } }, registry())({
    agentId: 'grok',
  });
  assert.match(shell.note, /\/usage/);
  assert.doesNotMatch(JSON.stringify(shell), new RegExp(SECRET));

  writeFileSync(bin, "#!/bin/sh\nprintf '%s\\n' 'Usage limits are managed by your team.'\n", { mode: 0o700 });
  const managed = await createUsage(dir, { agents: { grok: { command: bin, env: config.agents.grok.env } } }, registry())({
    agentId: 'grok',
  });
  assert.match(managed.note, /供应商/);
});
