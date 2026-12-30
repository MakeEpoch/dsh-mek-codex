import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { CODEX_ACCOUNT_COLORS, LOCAL_CODEX_ACCOUNT } from '../../shared/codex-accounts.js';
import { badRequest } from '../helpers.js';
import { executable } from './executable.js';

const run = promisify(execFile);
const providers = new Map([
  ['claude', { login: ['auth', 'login'], logout: ['auth', 'logout'], credential: ['.claude', '.credentials.json'] }],
  ['grok', { login: ['login', '--device-auth'], logout: ['logout'], credential: ['.grok', 'auth.json'] }],
  ['gemini', { login: [], credential: ['.gemini', 'oauth_creds.json'] }],
  ['opencode', { login: ['auth', 'login'], terminalLogout: ['auth', 'logout'], credential: ['.local', 'share', 'opencode', 'auth.json'] }],
  ['pi', { login: [], credential: ['.pi', 'agent', 'auth.json'] }],
]);
const allowedEnv = ['PATH', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'COLORTERM', 'TZ', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_EXTRA_CA_CERTS'];
const shellWord = value => "'" + String(value).replaceAll("'", "'\\''") + "'";

function environment(home, spec) {
  const env = {};
  for (const key of allowedEnv) {
    const value = spec.env?.[key] ?? process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return {
    ...env,
    HOME: home,
    XDG_DATA_HOME: join(home, '.local', 'share'),
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_STATE_HOME: join(home, '.local', 'state'),
    XDG_CACHE_HOME: join(home, '.cache'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
    GROK_HOME: join(home, '.grok'),
    GEMINI_CLI_HOME: home,
    PI_CODING_AGENT_DIR: join(home, '.pi', 'agent'),
    ...(spec.id === 'gemini' ? { NO_BROWSER: 'true' } : {}),
  };
}

function credentialFile(home, parts) {
  const file = join(home, ...parts);
  try {
    const stat = lstatSync(file);
    if (stat.isFile() && stat.size > 0 && realpathSync(file) === file) return file;
    throw badRequest('Agent 账号凭据路径已改变', 'invalid-agent-account-dir');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function hasOpenCodeAccount(home) {
  const path = credentialFile(home, ['.local', 'share', 'opencode', 'opencode.db']);
  if (!path) return false;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 100');
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='credential'").get()) return false;
    return Boolean(db.prepare('SELECT 1 FROM credential LIMIT 1').get());
  } finally { db.close(); }
}

function hasCredentials(spec, home, settings) {
  const file = credentialFile(home, settings.credential);
  if (spec.id !== 'opencode') return Boolean(file);
  if (file && Object.keys(JSON.parse(readFileSync(file, 'utf8'))).length) return true;
  return hasOpenCodeAccount(home);
}

function shellCommand(home, env, bin, args) {
  const assignments = Object.entries(env).filter(([key]) => !['LANG', 'LC_ALL', 'LC_CTYPE', 'TERM', 'COLORTERM'].includes(key))
    .map(([key, value]) => shellWord(key + '=' + value));
  return ['cd', shellWord(home), '&&', 'env', '-i', 'TERM=xterm-256color', ...assignments, shellWord(bin), ...args.map(shellWord)].join(' ');
}

export function createAgentAccounts(db, stateDir) {
  const root = join(realpathSync(stateDir), 'agent-accounts');
  const changing = new Set();
  db.exec(`CREATE TABLE IF NOT EXISTS agent_accounts (
    agent TEXT NOT NULL, id TEXT NOT NULL, label TEXT NOT NULL, color TEXT,
    enabled INTEGER NOT NULL, PRIMARY KEY (agent,id)
  )`);
  const insert = db.prepare('INSERT INTO agent_accounts(agent,id,label,color,enabled) VALUES(?,?,?,?,?)');
  const row = db.prepare('SELECT id,label,color,enabled FROM agent_accounts WHERE agent=? AND id=?');
  const list = db.prepare('SELECT id,label,color,enabled FROM agent_accounts WHERE agent=? ORDER BY rowid');
  const config = spec => process.platform === 'linux' && !spec.customACP ? providers.get(spec.id) : undefined;
  const setEnabled = db.prepare('UPDATE agent_accounts SET enabled=? WHERE agent=? AND id=?');
  const colorIds = CODEX_ACCOUNT_COLORS.map(entry => entry.id);

  function get(spec, id) {
    if (!config(spec) || typeof id !== 'string' || id === LOCAL_CODEX_ACCOUNT) {
      throw badRequest('本机默认账号受保护或该 Agent 未配置独立账号', 'protected-default-account');
    }
    const current = row.get(spec.id, id);
    if (!current) throw badRequest('找不到该 Agent 账号', 'unknown-agent-account');
    return current;
  }

  function home(spec, id) {
    const home = join(root, spec.id, id);
    if (realpathSync(home) !== home) throw badRequest('Agent 账号目录已改变', 'invalid-agent-account-dir');
    return home;
  }

  function create(spec, { label }) {
    if (!config(spec)) throw badRequest('此 Agent 使用宿主登录', 'agent-account-unsupported');
    if (!executable(spec.command)) throw badRequest('请先安装 Agent CLI');
    const name = typeof label === 'string' ? label.trim() : '';
    if (!name || name.length > 72 || /[\x00-\x1f\x7f]/.test(name)) throw badRequest('请输入有效的账号名称');
    const existing = list.all(spec.id);
    if (existing.some(item => item.id !== LOCAL_CODEX_ACCOUNT && item.label === name)) throw badRequest('该名称已被使用');
    if (existing.length >= 32) throw badRequest('已达到账号数量上限');
    const id = randomUUID();
    const agentRoot = join(root, spec.id);
    mkdirSync(agentRoot, { recursive: true, mode: 0o700 });
    if (realpathSync(agentRoot) !== agentRoot) throw badRequest('Agent 账号目录已改变', 'invalid-agent-account-dir');
    const dir = join(agentRoot, id);
    mkdirSync(dir, { mode: 0o700 });
    try { insert.run(spec.id, id, name, colorIds[(existing.filter(item => item.id !== LOCAL_CODEX_ACCOUNT).length + 1) % colorIds.length], 0); }
    catch (error) { rmSync(dir, { recursive: true, force: true }); throw error; }
    return { id };
  }

  function commands(spec, { accountId }) {
    get(spec, accountId);
    const settings = config(spec);
    const dir = home(spec, accountId);
    const env = environment(dir, spec);
    const bin = spec.id === 'pi'
      ? executable('pi', env.PATH) ?? executable(join(dirname(spec.command), 'pi'))
      : executable(spec.command);
    if (!bin) throw badRequest('请先安装 Agent CLI');
    return {
      login: shellCommand(dir, env, bin, settings.login),
      logout: settings.terminalLogout ? shellCommand(dir, env, bin, settings.terminalLogout) : null,
      hint: spec.id === 'pi' ? '打开 Pi 后运行 /login。'
        : spec.id === 'gemini' ? '打开 Gemini CLI 后按提示登录 Google。' : '',
    };
  }

  return {
    supports: spec => Boolean(config(spec)),
    list(spec) {
      const rows = list.all(spec.id);
      const base = rows.find(item => item.id === LOCAL_CODEX_ACCOUNT);
      return [{ id: LOCAL_CODEX_ACCOUNT, label: '本机默认', color: base?.color, protected: true, enabled: true },
        ...rows.filter(item => item.id !== LOCAL_CODEX_ACCOUNT).map(item => ({ ...item, enabled: item.enabled === 1 }))];
    },
    create,
    commands,
    color(spec, { accountId, color }) {
      if (accountId !== LOCAL_CODEX_ACCOUNT) get(spec, accountId);
      if (!colorIds.includes(color)) throw badRequest('请选择有效的颜色');
      db.prepare(`INSERT INTO agent_accounts(agent,id,label,color,enabled) VALUES(?,?,?,?,1)
        ON CONFLICT(agent,id) DO UPDATE SET color=excluded.color`).run(spec.id, accountId, '本机默认', color);
    },
    enable(spec, { accountId }) {
      get(spec, accountId);
      if (changing.has(accountId)) throw badRequest('账号正在退出');
      const dir = home(spec, accountId);
      if (!hasCredentials(spec, dir, config(spec))) {
        throw badRequest('未在此账号目录找到登录凭据，请运行页面给出的宿主命令完成登录', 'agent-account-signed-out');
      }
      setEnabled.run(1, spec.id, accountId);
    },
    sessionSpec(spec, id = LOCAL_CODEX_ACCOUNT) {
      if (id === LOCAL_CODEX_ACCOUNT) return spec;
      const current = get(spec, id);
      if (!current.enabled || changing.has(id)) throw badRequest('此账号已退出，请在 Agent 管理重新登录', 'agent-account-signed-out');
      return { ...spec, env: environment(home(spec, id), spec), isolatedEnv: true };
    },
    async logout(spec, { accountId, terminalDone }, release) {
      const current = get(spec, accountId);
      if (!current.enabled) return;
      if (changing.has(accountId)) throw badRequest('账号正在退出');
      const settings = config(spec);
      if (settings.terminalLogout && terminalDone !== true) throw badRequest('请先在宿主终端完成退出');
      const dir = home(spec, accountId);
      changing.add(accountId);
      try {
        if (settings.terminalLogout && hasCredentials(spec, dir, settings)) {
          throw badRequest('此 OpenCode 账号仍有已保存凭据，请完成终端退出后再确认', 'agent-logout-unconfirmed');
        }
        release();
        if (settings.logout) {
          try {
            await run(spec.command, settings.logout, { cwd: dir, env: environment(dir, spec), timeout: 15000, maxBuffer: 128 * 1024 });
          } catch { throw badRequest('原生 CLI 未确认退出，请在宿主检查登录状态', 'agent-logout-unconfirmed'); }
        } else if (!settings.terminalLogout) {
          const file = credentialFile(dir, settings.credential);
          if (file) unlinkSync(file);
        }
        setEnabled.run(0, spec.id, accountId);
      } finally { changing.delete(accountId); }
    },
  };
}
