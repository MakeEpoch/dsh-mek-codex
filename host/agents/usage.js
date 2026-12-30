import { DatabaseSync } from 'node:sqlite';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { findAgent } from './install.js';
import { readGrokUsage } from './grok-usage.js';
import { LOCAL_CODEX_ACCOUNT } from '../../shared/codex-accounts.js';
import { QUOTA_CACHE_MS } from '../../shared/rate-limits.js';

const run = promisify(execFile);
function windowRow(name, used, reset) {
  if (!Number.isFinite(used)) return [];
  const time = typeof reset === 'number' ? reset * 1000 : Date.parse(reset);
  return [
    {
      name: String(name).slice(0, 100),
      remaining: Math.round(Math.min(100, Math.max(0, 100 - used))),
      reset: time > 0 && time < 8.64e15 ? time : null,
    },
  ];
}
const fraction = (name, value, reset) => (Number.isFinite(value) ? windowRow(name, 100 * (1 - value), reset) : []);
export function quotaRows(id, data) {
  switch (id) {
    case 'codex':
      return (data.buckets || []).flatMap((b) =>
        [b.primary, b.secondary].flatMap((w, i) => {
          const m = w?.windowDurationMins;
          const label =
            m === 10080 ? '周额度' : m && m % 60 === 0 ? m / 60 + ' 小时' : m ? m + ' 分钟' : i ? '长期' : '短时';
          return windowRow([b.name || b.planType, label].filter(Boolean).join(' · '), w?.usedPercent, w?.resetsAt);
        }),
      );
    case 'agy': {
      const payload = data.command?.name === 'usage' && data.status === 'SUCCESS' ? data.command.data : data;
      return (payload.groups || []).flatMap((g) =>
        (g.buckets || []).flatMap((b) =>
          b.disabled
            ? []
            : fraction(
                [g.name, b.name || b.window || b.id].filter(Boolean).join(' · '),
                b.remaining_fraction,
                b.reset_time,
              ).map(row => typeof b.id === 'string' ? { ...row, bucketId: b.id.slice(0, 100) } : row),
        ),
      );
    }
    case 'gemini':
      return (Array.isArray(data) ? data : data.buckets || []).flatMap((b) =>
        fraction(b.modelId, b.remainingFraction, b.resetTime),
      );
    case 'claude':
      return Object.entries({
        five_hour: '5 小时',
        seven_day: '周额度',
        seven_day_opus: 'Opus · 周额度',
        seven_day_sonnet: 'Sonnet · 周额度',
      }).flatMap(([k, name]) => windowRow(name, data[k]?.utilization, data[k]?.resets_at));
    case 'opencode':
      return Object.entries({ rolling: 'Go · 滚动额度', weekly: 'Go · 周额度', monthly: 'Go · 月额度' }).flatMap(
        ([k, name]) => windowRow(name, data.usage?.[k]?.percent, data.usage?.[k]?.resetsAt),
      );
    case 'grok':
      return (data.windows || []).flatMap((window) => windowRow(window.name, window.used, window.reset));
    default:
      return [];
  }
}
const login = '请先在对应 Agent 中登录或刷新授权，然后再试。';
async function nativeFile(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return {};
  }
}
// No refresh, token persistence, account switching or configurable destinations.
// Native access tokens are only used with their provider on explicit request.
async function request(url, token, body, headers = {}) {
  if (!token) throw new Error('login');
  const result = await globalThis.fetch(url, {
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
  if (!result.ok) throw new Error([401, 403].includes(result.status) ? 'login' : 'unavailable');
  return result.json();
}
async function read(id, dir, config, codex, profile) {
  const env = profile?.isolatedEnv ? profile.env : { ...process.env, ...config.agents?.[id]?.env };
  const home = env.HOME || homedir();
  const agentConfig = profile ?? config.agents?.[id];
  if (id === 'codex') return codex();
  if (id === 'grok') return readGrokUsage({ dir, env, home, command: agentConfig?.command, isolatedEnv: profile?.isolatedEnv });
  if (id === 'agy') {
    const bin = findAgent(dir, id, agentConfig?.command);
    const { stdout } = await run(bin, ['usage', '--json'], {
      cwd: home,
      env,
      timeout: 15000,
      maxBuffer: 1024 * 1024,
    });
    return JSON.parse(stdout);
  }
  if (id === 'claude') {
    if (
      env.ANTHROPIC_BASE_URL || env.ANTHROPIC_API_KEY
    )
      throw new Error('custom');
    const root = env.CLAUDE_CONFIG_DIR || join(home, '.claude');
    const auth = await nativeFile(join(root, '.credentials.json'));
    const token =
      env.CLAUDE_CODE_OAUTH_TOKEN || auth.claudeAiOauth?.accessToken;
    return request('https://api.anthropic.com/api/oauth/usage', token, null, {
      'anthropic-beta': 'oauth-2025-04-20',
    });
  }
  if (id === 'gemini') {
    if (env.GEMINI_API_KEY || env.GOOGLE_API_KEY)
      throw new Error('custom');
    const token = (await nativeFile(join(env.GEMINI_CLI_HOME || home, '.gemini', 'oauth_creds.json'))).access_token;
    const base = 'https://cloudcode-pa.googleapis.com/v1internal:';
    const project =
      env.GOOGLE_CLOUD_PROJECT ||
      (await request(base + 'loadCodeAssist', token, { metadata: { ideType: 'GEMINI_CLI', pluginType: 'GEMINI' } }))
        .cloudaicompanionProject;
    if (!project) throw new Error('unavailable');
    return request(base + 'retrieveUserQuota', token, { project });
  }
  if (id === 'opencode') {
    const root = env.XDG_DATA_HOME || join(home, '.local/share');
    let db, entry;
    try {
      db = new DatabaseSync(join(root, 'opencode/opencode.db'), { readOnly: true });
      db.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON; PRAGMA busy_timeout = 100');
      const row = db
        .prepare(
          "SELECT value FROM credential WHERE integration_id = 'opencode-go' ORDER BY active DESC, time_created DESC, id DESC LIMIT 1",
        )
        .get();
      if (row) {
        const saved = JSON.parse(row.value);
        if (saved?.type === 'key' && saved.key) entry = { type: 'api', key: saved.key };
      }
    } catch {
      /* v1 has no credential table */
    } finally {
      db?.close();
    }
    entry ??= (await nativeFile(join(root, 'opencode/auth.json')))['opencode-go'];
    if (entry?.type !== 'api' || !entry.key) throw new Error('go');
    return request('https://opencode.ai/zen/go/v1/usage', entry.key);
  }
  throw new Error('custom');
}
export function createUsage(dir, config, registry, codex) {
  const cache = new Map();
  const usage = async ({ agentId, accountId = LOCAL_CODEX_ACCOUNT }) => {
    const engine = registry.get(agentId);
    const profile = accountId !== LOCAL_CODEX_ACCOUNT ? engine.service.accountSpec?.(accountId) : undefined;
    if (accountId !== LOCAL_CODEX_ACCOUNT && !profile) throw new Error('该 Agent 未配置独立账号');
    const key = agentId + ':' + accountId;
    const previous = cache.get(key);
    if (previous && previous.until > Date.now()) return previous.promise;
    const entry = { until: Infinity, promise: null };
    const promise = read(agentId, dir, config, codex, profile)
      .then((data) => {
        const rows = quotaRows(agentId, data);
        const credits = agentId === 'codex' ? data.buckets?.find((b) => b.credits)?.credits : null;
        const note = credits?.unlimited
          ? 'Credits 不限量'
          : credits?.balance
            ? 'Credits 余额：' + credits.balance
            : rows.length
              ? ''
              : '当前账号未返回可用额度';
        return { rows, at: Date.now(), note };
      })
      .catch((err) => {
        let note = '暂时无法读取额度，请检查网络或稍后重试';
        if (err.message === 'login' || /sign in|login|authentication required/i.test(err.stderr || '')) note = login;
        else if (err.message === 'cli') note = '请在 Grok 终端中运行 /usage 查看额度。';
        else if (err.message === 'go') note = '仅支持 OpenCode Go 的本地 API 配置，未检测到可查询的 Go 订阅。';
        else if (err.message === 'custom') note = '额度由实际模型供应商管理，请在供应商处查看。';
        return { rows: [], at: Date.now(), note };
      }).then(value => {
        entry.until = Date.now() + (value.rows.length ? QUOTA_CACHE_MS : 15_000);
        return value;
      });
    entry.promise = promise;
    cache.set(key, entry);
    return promise;
  };
  usage.invalidate = (agentId, accountId) => cache.delete(agentId + ':' + accountId);
  return usage;
}
