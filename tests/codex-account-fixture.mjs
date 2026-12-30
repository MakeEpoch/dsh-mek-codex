#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const home = process.env.CODEX_HOME;
const auth = join(home, 'auth.json');
const db = join(home, 'fixture-threads.json');
const read = (file, fallback) => {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
};
let identity = read(auth, null);
let threads = read(db, []);
const output = value => process.stdout.write(JSON.stringify(value) + '\n');
const notify = (method, params) => output({ method, params });

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params = {} } = JSON.parse(line);
  if (id == null) continue;
  let result = {};
  switch (method) {
    case 'initialize':
      result = { userAgent: 'codex/0.177.3', codexHome: home };
      break;
    case 'account/login/start': {
      const loginId = 'fixture-login';
      const fixtureIdentity = read(join(home, '..', 'fixture-login.json'), null);
      result = { type: params.type, loginId, verificationUrl: 'https://auth.openai.com/codex/device', userCode: 'TEST-CODE' };
      if (fixtureIdentity) setTimeout(() => {
        identity = fixtureIdentity;
        writeFileSync(auth, JSON.stringify(identity), { mode: 0o600 });
        notify('account/login/completed', { loginId, success: true });
      }, 100);
      break;
    }
    case 'account/logout':
      identity = null;
      rmSync(auth, { force: true });
      notify('account/updated', { authMode: null });
      break;
    case 'account/login/cancel':
      result = { status: 'canceled' };
      break;
    case 'account/read':
      result = { account: identity?.account ?? null, userId: identity?.userId ?? null };
      break;
    case 'account/rateLimits/read':
      result = { rateLimits: { primary: { usedPercent: identity?.usedPercent } } };
      break;
    case 'threadSection/list':
    case 'project/list':
      result = { data: [] };
      break;
    case 'thread/turns/list':
      result = { data: [...(threads.find(thread => thread.id === params.threadId)?.turns ?? [])].reverse() };
      break;
    case 'thread/list':
      result = { data: threads.filter(thread => Boolean(thread.archived) === Boolean(params.archived)) };
      break;
    case 'thread/start': {
      const now = Math.floor(Date.now() / 1000);
      const thread = { id: 'fixture-' + (threads.length + 1), cwd: params.cwd, name: identity?.account.email, source: 'appServer',
        createdAt: now, updatedAt: now, status: { type: 'idle' }, turns: [] };
      thread.path = join(home, 'sessions', 'rollout-' + thread.id + '.jsonl');
      threads.push(thread);
      writeFileSync(db, JSON.stringify(threads));
      result = { thread };
      break;
    }
    case 'thread/archive':
      threads.find(thread => thread.id === params.threadId).archived = true;
      writeFileSync(db, JSON.stringify(threads));
      break;
    case 'thread/read':
    case 'thread/resume': {
      const thread = threads.find(thread => thread.id === params.threadId);
      if (!thread) { output({ id, error: { code: -32602, message: 'fixture thread missing' } }); continue; }
      result = { thread };
      break;
    }
    case 'turn/start': {
      const thread = threads.find(thread => thread.id === params.threadId);
      const turn = { id: 'fixture-turn-' + (thread.turns.length + 1), status: 'inProgress', items: [] };
      thread.turns.push(turn);
      notify('turn/started', { threadId: thread.id, turn });
      setTimeout(() => {
        const item = { id: 'result', type: 'agentMessage', text: 'Completed by ' + identity.account.email };
        turn.items.push(item);
        notify('item/completed', { threadId: thread.id, turnId: turn.id, item });
        turn.status = 'completed';
        writeFileSync(db, JSON.stringify(threads));
        notify('turn/completed', { threadId: thread.id, turn });
      }, 300);
      result = { turn };
      break;
    }
    default:
      output({ id, error: { code: -32601, message: method } });
      continue;
  }
  output({ id, result });
}
