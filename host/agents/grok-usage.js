import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { findAgent } from './install.js';

const run = promisify(execFile);
// Grok CLI owns login and token refresh. Quota reads auth.json and this fixed host only.
const CREDITS_URL = 'https://cli-chat-proxy.grok.com/v1/billing?format=credits';
const BILLING_URL = 'https://cli-chat-proxy.grok.com/v1/billing';
const PREFERRED = 'https://auth.x.ai';
const CURSOR_KEY = 'cursor::session';
const SKEW_MS = 5 * 60 * 1000;
const FIELDS = [
  'creditUsagePercent',
  'currentPeriod',
  'billingPeriodStart',
  'billingPeriodEnd',
  'subscriptionTier',
  'monthlyLimit',
  'used',
  'onDemandCap',
  'onDemandUsed',
  'prepaidBalance',
];

function grokHome(env, home) {
  const override = env.GROK_HOME || process.env.GROK_HOME;
  if (typeof override === 'string' && isAbsolute(override) && !override.includes('\0')) return resolve(override);
  return join(home, '.grok');
}
function tokenFresh(iso) {
  if (!iso) return true;
  const time = Date.parse(iso);
  return !Number.isFinite(time) || time - Date.now() > SKEW_MS;
}
function sessionFrom(entry) {
  if (!entry || typeof entry.key !== 'string' || !entry.key) return null;
  return {
    token: entry.key,
    userId: typeof entry.user_id === 'string' ? entry.user_id : '',
    fresh: tokenFresh(entry.expires_at),
  };
}
function selectSession(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  let preferred = null;
  let preferredFresh = null;
  let fallback = null;
  let cursor = null;
  for (const [key, entry] of Object.entries(parsed)) {
    const session = sessionFrom(entry);
    if (!session) continue;
    if (key === CURSOR_KEY) {
      cursor = session;
      continue;
    }
    const preferredKey = key === PREFERRED || key.startsWith(PREFERRED + '::');
    if (preferredKey) {
      if (session.fresh && !preferredFresh) preferredFresh = session;
      preferred ??= session;
      continue;
    }
    fallback ??= session;
  }
  if (preferredFresh) return { session: preferredFresh, cursor: false };
  if (preferred) {
    if (!preferred.fresh && cursor?.fresh) return { session: cursor, cursor: true };
    return { session: preferred, cursor: false };
  }
  if (fallback) return { session: fallback, cursor: false };
  if (cursor) return { session: cursor, cursor: true };
  return null;
}
function configOf(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  if (data.config && typeof data.config === 'object') return data.config;
  return FIELDS.some((field) => data[field] !== undefined) ? data : null;
}
function money(value) {
  const raw = value?.val;
  const num = typeof raw === 'string' ? Number.parseFloat(raw) : raw;
  return typeof num === 'number' && Number.isFinite(num) ? num : null;
}
function sameTime(left, right) {
  const a = left ? Date.parse(left) : NaN;
  const b = right ? Date.parse(right) : NaN;
  return Number.isFinite(a) && a === b;
}
function confirmedWeekly(config) {
  const period = config.currentPeriod;
  return (
    period?.type === 'USAGE_PERIOD_TYPE_WEEKLY' &&
    sameTime(period.start, config.billingPeriodStart) &&
    sameTime(period.end, config.billingPeriodEnd)
  );
}
function scalars(config) {
  return [config.onDemandCap, config.onDemandUsed, config.prepaidBalance, config.monthlyLimit, config.used];
}
function positiveSpend(config) {
  return [config.onDemandUsed, config.used].some((value) => (money(value) ?? 0) > 0);
}
function omittedUnreported(config) {
  // A strict zero cap is a real cap. A lone prepaid zero is not a usage percentage.
  if (money(config.onDemandCap) === 0 && Number(config.onDemandCap?.val) === 0) return positiveSpend(config);
  return scalars(config).some((value) => money(value) === 0);
}
function freeTier(tier) {
  return /^(?:subscription_tier_)?free$/i.test(String(tier || '').trim());
}
function weeklyPercent(config) {
  const reported = config.creditUsagePercent;
  if (typeof reported === 'number' && Number.isFinite(reported)) return reported;
  if (reported !== undefined) return null;
  if (freeTier(config.subscriptionTier) || omittedUnreported(config) || monthlyPercent(config) !== null) return null;
  return confirmedWeekly(config) ? 0 : null;
}
function monthlyPercent(config) {
  const limit = money(config.monthlyLimit);
  const used = money(config.used);
  if (limit === null || used === null || limit <= 0) return null;
  return Math.min(100, Math.max(0, (used / limit) * 100));
}
function tierOf(config) {
  return typeof config?.subscriptionTier === 'string' ? config.subscriptionTier.trim() : '';
}
function row(name, used, config) {
  return {
    name,
    used: Math.min(100, Math.max(0, used)),
    reset: config.currentPeriod?.end || config.billingPeriodEnd || null,
  };
}
// credits view first; the default billing view supplies monthly budgets and a zero weekly cap.
export function mapGrokBilling(creditsBody, billingBody) {
  const credits = configOf(creditsBody);
  if (!credits) return { windows: [], fallback: false };
  const explicit = typeof credits.creditUsagePercent === 'number' && Number.isFinite(credits.creditUsagePercent);
  const tier = tierOf(credits);
  const weekly = explicit || tier ? weeklyPercent(credits) : null;
  if (weekly !== null) return { windows: [row('周额度', weekly, credits)], fallback: false };
  const included = monthlyPercent(credits);
  if (included !== null) return { windows: [row('月额度', included, credits)], fallback: false };
  if (billingBody === undefined) return { windows: [], fallback: true };
  const billing = configOf(billingBody) || {};
  const monthly = monthlyPercent(billing);
  const effectiveTier = tier || tierOf(billing);
  const effective = { onDemandCap: billing.onDemandCap, used: billing.used, ...credits };
  if (effectiveTier) effective.subscriptionTier = effectiveTier;
  const zero = monthly !== null || positiveSpend(billing) ? null : weeklyPercent(effective);
  const windows = [];
  if (zero !== null) windows.push(row('周额度', zero, credits));
  if (monthly !== null) windows.push(row('月额度', monthly, billing));
  return { windows, fallback: false };
}
async function billing(url, session) {
  const result = await globalThis.fetch(url, {
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(10000),
    headers: {
      Authorization: 'Bearer ' + session.token,
      'X-XAI-Token-Auth': 'xai-grok-cli',
      Accept: 'application/json',
      ...(session.userId ? { 'x-userid': session.userId } : {}),
    },
  });
  if (!result.ok) throw new Error([401, 403].includes(result.status) ? 'login' : 'unavailable');
  return result.json();
}
function parseCli(stdout) {
  const trimmed = String(stdout || '').trim();
  if (/managed by your team/i.test(trimmed) && !trimmed.includes('{')) throw new Error('custom');
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('unavailable');
  let data;
  try {
    data = JSON.parse(trimmed.slice(start, end + 1));
  } catch {
    throw new Error('unavailable');
  }
  if (data?.status !== 'ok' || typeof data.usedPercent !== 'number' || !Number.isFinite(data.usedPercent))
    throw new Error('unavailable');
  const monthly = String(data.period || '').trim().toLowerCase() === 'monthly';
  return [
    {
      name: monthly ? '月额度' : '周额度',
      used: Math.min(100, Math.max(0, data.usedPercent)),
      reset: typeof data.resetsAt === 'string' ? data.resetsAt : null,
    },
  ];
}
async function readCli({ dir, env, home, command, isolatedEnv }) {
  const bin = findAgent(dir, 'grok', command);
  if (!bin) throw new Error('cli');
  try {
    const { stdout } = await run(bin, ['usage', '--json'], {
      cwd: home,
      env: isolatedEnv ? env : { ...process.env, ...env },
      timeout: 15000,
      maxBuffer: 1024 * 1024,
    });
    return parseCli(stdout);
  } catch (err) {
    if (err.message === 'custom' || err.message === 'unavailable' || err.message === 'cli') throw err;
    const text = `${err.stderr || ''}\n${err.stdout || ''}`;
    if (/not signed in|authentication required|please sign in/i.test(text)) throw new Error('login');
    if (/managed by your team/i.test(text)) throw new Error('custom');
    if (/can't show your plan's usage|unknown command|unrecognized|not available/i.test(text)) throw new Error('cli');
    throw new Error('unavailable');
  }
}
export async function readGrokUsage({ dir, env = {}, home, command, isolatedEnv } = {}) {
  let parsed;
  try {
    parsed = JSON.parse(await readFile(join(grokHome(env, home), 'auth.json'), 'utf8'));
  } catch (err) {
    throw new Error(err?.code === 'ENOENT' || err?.code === 'ENOTDIR' ? 'login' : 'unavailable');
  }
  const picked = selectSession(parsed);
  if (!picked) throw new Error('login');
  if (picked.cursor) return { windows: await readCli({ dir, env, home, command, isolatedEnv }) };
  const credits = await billing(CREDITS_URL, picked.session);
  const mapped = mapGrokBilling(credits);
  if (!mapped.fallback) return { windows: mapped.windows };
  const fallback = await billing(BILLING_URL, picked.session);
  return { windows: mapGrokBilling(credits, fallback).windows };
}
