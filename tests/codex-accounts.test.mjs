import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { apply } from '../host/index.js';
import { threadTopic } from '../shared/thread-events.js';
import { RATE_LIMITS_TOPIC, accountRateLimitsTopic } from '../shared/rate-limits.js';

const loginIdentity = (email, usedPercent) => ({
  account: { type: 'chatgpt', email, workspaceName: 'Personal' },
  userId: email,
  usedPercent,
  tokens: { account_id: 'workspace-' + email, access_token: 'fixture-private-credential' },
});

test('Codex login reuses the account directory, and threads, quotas and events retain their account across restart', async t => {
  const root = mkdtempSync(join(tmpdir(), 'mek-accounts-test-'));
  const defaultHome = join(root, 'local');
  const accountHomes = join(root, 'accounts');
  const codexBin = join(root, 'codex');
  const previousHome = process.env.CODEX_HOME;
  const previousScope = process.env.MEK_PROCESS_SCOPE;
  process.env.CODEX_HOME = defaultHome;
  process.env.MEK_PROCESS_SCOPE = '0';
  mkdirSync(defaultHome);
  mkdirSync(accountHomes);
  copyFileSync(new URL('./codex-account-fixture.mjs', import.meta.url), codexBin);
  chmodSync(codexBin, 0o700);
  const localAuth = JSON.stringify(loginIdentity('local@example.test', 11));
  writeFileSync(join(defaultHome, 'auth.json'), localAuth, { mode: 0o600 });
  let host;
  t.after(async () => {
    try { await host?.close(); }
    finally {
      if (previousHome === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = previousHome;
      if (previousScope === undefined) delete process.env.MEK_PROCESS_SCOPE;
      else process.env.MEK_PROCESS_SCOPE = previousScope;
      rmSync(root, { recursive: true, force: true });
    }
  });

  const peer = { id: 'browser-one' };
  let rpcId = 0;
  function boot() {
    const routes = new Map(), families = new Map(), services = new Map(), disposers = [];
    let close;
    const events = { version: 1, register: () => () => {}, registerFamily(topic, open) { families.set(topic, open); return () => families.delete(topic); } };
    const effect = (start, label) => {
      const dispose = start();
      if (label === 'codex-panel: host') close = dispose;
      else disposers.push(dispose);
    };
    apply({
      connection: { fetch: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } } },
      effect,
      provide(name, value) { services.set(name, value); },
      inject(_services, install) { install({ get: () => events, effect }); },
    }, { stateDir: join(root, 'state'), codexBin, codexAccountsDir: accountHomes });
    const endpoint = 'dsh-mek-codex';
    async function rpc(method, payload = {}, caller = peer) {
      const response = await routes.get('/api/' + endpoint).fetch(new Request('http://localhost/api/' + endpoint, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'client-request', method: endpoint, rpcId: String(++rpcId), payload: { method, payload } }),
      }), caller);
      const { result } = await response.json();
      if (!result.ok) throw Object.assign(new Error(result.error.message), { code: result.error.code });
      return result.value;
    }
    return {
      rpc, families, services,
      async close() { for (const dispose of disposers) dispose?.(); await close(); },
    };
  }
  async function until(fn) {
    for (let i = 0; i < 60; i++) {
      const value = await fn();
      if (value) return value;
      await wait(50);
    }
    throw new Error('Timed out waiting for Codex');
  }
  async function signIn(email, percent, accountId, expected = 'linked') {
    writeFileSync(join(accountId === 'local' ? root : accountHomes, 'fixture-login.json'), JSON.stringify(loginIdentity(email, percent)));
    const attempt = await host.rpc('codex.login.start', accountId ? { accountId } : {});
    assert.equal(attempt.userCode, 'TEST-CODE');
    await assert.rejects(host.rpc('codex.login.status', attempt, { id: 'other-browser' }), { code: 'unknown-codex-login' });
    const status = await until(async () => {
      const value = await host.rpc('codex.login.status', { id: attempt.id });
      return value.status !== 'pending' && value;
    });
    assert.equal(status.status, expected, status.message);
    assert.doesNotMatch(JSON.stringify(status), /fixture-private-credential/);
    return status.account;
  }

  host = boot();
  await until(async () => (await host.rpc('health')).status === 'connected');
  const local = await host.rpc('start', { cwd: root });
  assert.equal(local.thread.id, 'fixture-1');
  assert.equal((await signIn('local@example.test', 99)).id, 'local');
  const first = await signIn('first@example.test', 24);
  assert.equal((await signIn('first@example.test', 25)).id, first.id);
  const second = await signIn('second@example.test', 37);
  assert.notEqual(first.id, second.id);
  assert.deepEqual(readdirSync(accountHomes).filter(name => name.startsWith('.login-')), []);
  assert.equal(statSync(join(accountHomes, first.id, 'auth.json')).mode & 0o777, 0o600);
  const start = await host.rpc('events', { timeoutMs: 0 });
  const one = await host.rpc('start', { cwd: root, accountId: first.id });
  const two = await host.rpc('start', { cwd: root, accountId: second.id });
  assert.notEqual(one.thread.id, two.thread.id);
  assert.equal(one.thread.title, 'first@example.test');
  assert.equal(two.thread.title, 'second@example.test');
  const firstSessions = join(accountHomes, first.id, 'sessions');
  const secondSessions = join(accountHomes, second.id, 'sessions');
  mkdirSync(firstSessions);
  mkdirSync(secondSessions);
  const firstRollout = join(firstSessions, 'rollout-fixture-1.jsonl');
  const secondRollout = join(secondSessions, 'rollout-fixture-1.jsonl');
  assert.deepEqual(await host.rpc('thread.handoffSource', { threadId: one.thread.id }), { path: null });
  writeFileSync(firstRollout, '{"type":"session_meta"}\n');
  symlinkSync(firstRollout, secondRollout);
  assert.deepEqual(await host.rpc('thread.handoffSource', { threadId: one.thread.id }), { path: firstRollout, cwd: root });
  assert.deepEqual(await host.rpc('thread.handoffSource', { threadId: two.thread.id }), { path: null });
  const eventResult = await host.rpc('events', { since: start.lastSeq, streamId: start.streamId, timeoutMs: 0 });
  assert.equal(eventResult.presence[one.thread.id].owned, true);
  assert.equal(eventResult.presence[two.thread.id].owned, true);
  assert.deepEqual((await host.rpc('list')).data.map(thread => thread.id).sort(), [local.thread.id, one.thread.id, two.thread.id].sort());
  assert.equal((await host.rpc('rate-limits.read', { accountId: first.id })).buckets[0].primary.usedPercent, 25);
  assert.equal((await host.rpc('rate-limits.read', { accountId: second.id })).buckets[0].primary.usedPercent, 37);
  assert.equal((await host.rpc('rate-limits.read')).buckets[0].primary.usedPercent, 11);
  const [defaultAccount] = await host.rpc('codex.accounts');
  assert.equal(defaultAccount.signedIn, true);
  assert.match(defaultAccount.loginLabel, /local@example\.test/);
  const quotaUpdates = [];
  const quotaSignal = new AbortController();
  const stopQuota = await host.families.get(RATE_LIMITS_TOPIC)({
    snapshot: (_event, data) => quotaUpdates.push(data), patch: (_base, _event, data) => quotaUpdates.push(data),
  }, { topic: accountRateLimitsTopic(first.id), signal: quotaSignal.signal, peer });
  try {
    const quota = await until(() => quotaUpdates.find(data => data.buckets?.length));
    assert.equal(quota.buckets[0].primary.usedPercent, 25);
  } finally { quotaSignal.abort(); stopQuota?.(); }
  await assert.rejects(host.rpc('file.preview', { threadId: local.thread.id, href: join(accountHomes, first.id, 'auth.json') }), { code: 'outside-workspace' });
  await host.close();
  host = boot();

  await until(async () => (await host.rpc('health')).status === 'connected');
  assert.equal((await host.rpc('read', { threadId: one.thread.id })).title, 'first@example.test');
  assert.equal((await host.rpc('read', { threadId: two.thread.id })).title, 'second@example.test');
  assert.equal((await host.rpc('read', { threadId: local.thread.id })).title, 'local@example.test');
  const bridge = host.services.get('mekCodexBridge');
  const agents = host.services.get('mekAgentBridge');
  const target = { threadId: one.thread.id };
  assert.deepEqual((await bridge.list()).threads.map(row => row.threadId).sort(), [local.thread.id, one.thread.id, two.thread.id].sort());
  assert.equal((await bridge.status(target)).owned, false);
  assert.deepEqual(await agents.attach({ ...target, agentId: 'codex' }), { ...target, agentId: 'codex', owned: true });
  assert.equal((await bridge.status({ threadId: two.thread.id })).owned, false);
  assert.equal((await bridge.status({ threadId: local.thread.id })).owned, false);
  const notices = [];
  const stopFollowing = await agents.follow({ ...target, agentId: 'codex' }, update => notices.push(update));
  try {
    const send = { ...target, requestId: 'main-bot-request', text: 'Run in the first account' };
    const accepted = await bridge.send(send);
    assert.equal(accepted.threadId, target.threadId);
    assert.equal(accepted.status, 'accepted');
    assert.deepEqual(await bridge.send(send), accepted);
    assert.equal((await bridge.status(send)).receipt.turnId, accepted.turnId);
    const finished = await until(() => notices.find(notice => notice.state === 'completed'));
    assert.equal(finished.progress, 'Completed by first@example.test');
    assert.equal(finished.turnId, accepted.turnId);
    assert.ok(notices.some(notice => notice.state === 'running'));
    assert.ok(notices.every(notice => notice.threadId === target.threadId));
    const turn = await agents.readTurn({ ...target, turnId: accepted.turnId, agentId: 'codex' });
    assert.equal(turn.threadId, target.threadId);
    assert.equal(turn.text, 'Completed by first@example.test');
    assert.equal((await bridge.history(target)).threadId, target.threadId);
    assert.equal((await bridge.history({ threadId: local.thread.id })).turns.length, 0);
    assert.equal((await bridge.history({ threadId: two.thread.id })).turns.length, 0);
  } finally { stopFollowing(); }
  const frames = [];
  const unsub = await host.families.get('codex.thread')({
    snapshot: (event, data) => frames.push([event, data]), emit: (event, data) => frames.push([event, data]),
  }, { topic: threadTopic(one.thread.id), signal: new AbortController().signal, peer });
  try {
    const snapshot = await until(() => frames.find(([event]) => event === 'thread'));
    assert.equal(snapshot[1].thread.id, one.thread.id);
  } finally { unsub(); }
  await host.rpc('archive', { threadId: one.thread.id });
  assert.deepEqual((await host.rpc('list', { archived: true })).data.map(thread => thread.id), [one.thread.id]);
  assert.equal(readFileSync(join(defaultHome, 'auth.json'), 'utf8'), localAuth);

  await host.rpc('codex.accounts.color', { accountId: 'local', color: 'amber' });
  await host.rpc('codex.accounts.color', { accountId: first.id, color: 'rose' });
  await assert.rejects(host.rpc('codex.accounts.color', { accountId: first.id, color: '#ff0044' }), { code: 'invalid-codex-account-color' });
  assert.deepEqual(await host.rpc('codex.accounts.logout', { accountId: first.id }), { id: first.id, signedIn: false });
  assert.equal(existsSync(join(accountHomes, first.id, 'auth.json')), false);
  assert.equal(existsSync(join(accountHomes, first.id, 'fixture-threads.json')), true);
  assert.equal((await host.rpc('codex.accounts')).find(row => row.id === first.id).signedIn, false);
  assert.equal((await host.rpc('codex.accounts')).find(row => row.id === second.id).signedIn, true);
  assert.deepEqual((await host.rpc('list', { archived: true })).data, []);
  await assert.rejects(host.rpc('rate-limits.read', { accountId: first.id }), { code: 'codex-account-signed-out' });
  await assert.rejects(bridge.status(target), { code: 'codex-account-signed-out' });
  await assert.rejects(bridge.follow(target, () => {}), { code: 'codex-account-signed-out' });

  await host.close();
  host = boot();
  await until(async () => (await host.rpc('health')).status === 'connected');
  const afterRestart = await host.rpc('codex.accounts');
  assert.equal(afterRestart.find(row => row.id === first.id).color, 'rose');
  assert.equal(afterRestart.find(row => row.id === 'local').color, 'amber');
  assert.equal(afterRestart.find(row => row.id === first.id).signedIn, false);
  await signIn('unexpected@example.test', 30, first.id, 'failed');
  assert.equal(existsSync(join(accountHomes, first.id, 'auth.json')), false);
  assert.equal((await signIn('first@example.test', 26, first.id)).id, first.id);
  assert.equal((await host.rpc('read', { threadId: one.thread.id })).title, 'first@example.test');
  assert.equal((await host.rpc('codex.accounts')).find(row => row.id === first.id).color, 'rose');

  await assert.rejects(host.rpc('codex.accounts.logout', { accountId: 'local' }), { code: 'protected-default-account' });
  assert.equal((await host.rpc('codex.accounts'))[0].signedIn, true);
  assert.equal((await host.rpc('codex.accounts')).find(row => row.id === second.id).signedIn, true);
});
