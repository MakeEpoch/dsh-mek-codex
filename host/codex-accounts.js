import { randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ACCOUNT_ID, CODEX_ACCOUNT_COLORS, LOCAL_CODEX_ACCOUNT } from '../shared/codex-accounts.js';
import { EventHub } from './events.js';
import { badRequest } from './helpers.js';
import { CodexRuntime } from './runtime.js';

const HOME_CONFIG = 'cli_auth_credentials_store = "file"\n';
const LOGIN_TIMEOUT = 10 * 60_000;
const LOCAL = { id: LOCAL_CODEX_ACCOUNT, label: '本机默认' };

function within(root, path) {
  const part = relative(root, path);
  return !part || (!isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep));
}

function canonical(path) {
  try { return realpathSync(path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const parent = resolve(path, '..');
    if (parent === path) throw error;
    return join(canonical(parent), relative(parent, path));
  }
}

function identity(result, workspaceId) {
  const { account, userId } = result ?? {};
  if (account?.type !== 'chatgpt' || !(userId || account.email)) return null;
  return {
    userId: userId || null,
    email: account.email?.trim().toLowerCase() || null,
    workspace: account.workspaceName || null,
    workspaceId: workspaceId || null,
  };
}

function sameAccount(left, right) {
  if (!left || !right) return false;
  const sameUser = left.userId && right.userId ? left.userId === right.userId : left.email && left.email === right.email;
  return sameUser && (left.workspaceId && right.workspaceId
    ? left.workspaceId === right.workspaceId : left.workspace === right.workspace);
}

function labelOf({ email, workspace }) {
  return workspace && email ? `${email} · ${workspace}` : email || workspace || 'ChatGPT';
}

function readCredential(home) {
  const file = join(home, 'auth.json');
  const info = lstatSync(file);
  if (!info.isFile() || info.size > 1024 * 1024) throw badRequest('Codex 没有保存有效的本地登录凭据');
  const credential = readFileSync(file);
  return { credential, workspaceId: JSON.parse(credential).tokens?.account_id };
}

export function createCodexAccounts(config, stateDir, local, createAdapter) {
  const configuredRoot = config.codexAccountsDir || join(stateDir, 'codex-accounts');
  const root = resolve(configuredRoot);
  const rows = new Map(), attempts = new Map();
  const colorsFile = join(stateDir, 'codex-account-colors.json');
  let accountLinked;
  let scanned = false, closed = false, rootPath;

  function init() {
    if (scanned) return;
    if (!isAbsolute(configuredRoot)) throw badRequest('codexAccountsDir 必须是绝对路径');
    const path = canonical(root);
    const defaultHome = canonical(resolve(process.env.CODEX_HOME || join(homedir(), '.codex')));
    const standardHome = canonical(join(homedir(), '.codex'));
    if ([defaultHome, standardHome].some(home => within(home, path) || within(path, home))) {
      throw badRequest('新增 Codex 账号目录必须与本机默认目录分开');
    }
    rootPath = path;
    try {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        if (!entry.isDirectory() || !ACCOUNT_ID.test(entry.name)) continue;
        const home = join(path, entry.name);
        try {
          const info = lstatSync(join(home, 'account.json'));
          if (!info.isFile() || info.size > 16 * 1024) continue;
          const saved = JSON.parse(readFileSync(join(home, 'account.json'), 'utf8'));
          if (saved.id === entry.name && (saved.identity?.userId || saved.identity?.email)) rows.set(saved.id, { ...saved, home });
        } catch { /* Only account homes provisioned by this installation are loaded. */ }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    scanned = true;
  }

  function colorPreferences() {
    try { return JSON.parse(readFileSync(colorsFile, 'utf8')); }
    catch (error) {
      if (error.code === 'ENOENT') return {};
      throw error;
    }
  }

  function selectedColor(preferences, id, index = 0) {
    return CODEX_ACCOUNT_COLORS.find(color => color.id === preferences?.[id])?.id
      ?? CODEX_ACCOUNT_COLORS[index % CODEX_ACCOUNT_COLORS.length].id;
  }

  function saveColor({ accountId, color }) {
    init();
    if ((accountId !== LOCAL_CODEX_ACCOUNT && !rows.has(accountId)) || !CODEX_ACCOUNT_COLORS.some(option => option.id === color)) {
      throw badRequest('请选择有效的账号和颜色', 'invalid-codex-account-color');
    }
    const preferences = { ...colorPreferences(), [accountId]: color };
    const temporary = colorsFile + '.' + randomUUID();
    try {
      writeFileSync(temporary, JSON.stringify(preferences), { mode: 0o600, flag: 'wx' });
      renameSync(temporary, colorsFile);
    } finally { rmSync(temporary, { force: true }); }
    return { id: accountId, color };
  }

  function hasCredential(row) {
    try { return lstatSync(join(row.home, 'auth.json')).isFile(); }
    catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  }

  function availableIds() {
    init();
    return [...rows.values()].filter(hasCredential).map(row => row.id);
  }

  async function accounts() {
    init();
    let localAccount = LOCAL;
    if (local.runtime.state.status === 'connected') {
      const result = await local.runtime.request('account/read', { refreshToken: false }).catch(() => null);
      if (result) {
        const account = result.account;
        const loginLabel = account?.type === 'chatgpt'
          ? labelOf({ email: account.email, workspace: account.workspaceName })
          : account?.type === 'apiKey' ? 'API 密钥' : account?.type === 'amazonBedrock' ? 'Amazon Bedrock' : null;
        localAccount = { ...LOCAL, signedIn: Boolean(account), loginLabel };
      }
    }
    const colors = colorPreferences();
    const sortedIds = [...rows.keys()].sort();
    return [{ ...localAccount, color: selectedColor(colors, LOCAL_CODEX_ACCOUNT) }, ...[...rows.values()].map(row => ({
      id: row.id, label: labelOf(row.identity), connected: row.adapter?.runtime.state.status === 'connected',
      signedIn: hasCredential(row), color: selectedColor(colors, row.id, sortedIds.indexOf(row.id) + 1),
    }))];
  }

  function adapter(id) {
    if (id === LOCAL_CODEX_ACCOUNT || id === undefined) return local;
    init();
    const row = rows.get(id);
    if (!row) throw badRequest('Codex 账号不存在，请刷新账号列表', 'unknown-codex-account');
    if (row.reconnecting) throw badRequest('Codex 账号状态正在更新，请稍后重试', 'codex-account-reconnecting');
    if (lstatSync(row.home).isSymbolicLink() || realpathSync(row.home) !== row.home) {
      throw badRequest('Codex 账号目录已改变', 'invalid-codex-home');
    }
    if (!row.adapter) row.adapter = createAdapter(row);
    return row.adapter;
  }

  async function verify(id, engine) {
    const row = rows.get(id);
    const epoch = engine.runtime.state.epoch;
    if (!hasCredential(row)) throw badRequest('此 Codex 账号已退出，请重新登录', 'codex-account-signed-out');
    if (row.verifiedEpoch === epoch) return;
    const result = await engine.runtime.request('account/read', { refreshToken: false });
    const workspaceId = readCredential(row.home).workspaceId;
    if (!sameAccount(row.identity, identity(result, workspaceId))) {
      throw badRequest('该 Codex 目录的登录已变更，请使用原账号重新登录', 'codex-account-mismatch');
    }
    row.verifiedEpoch = epoch;
  }

  async function logout({ accountId }) {
    if (closed || typeof accountId !== 'string') throw badRequest('请选择要退出的 Codex 账号');
    if ([...attempts.values()].some(item => item.status.status === 'pending')) {
      throw badRequest('请先完成或取消正在进行的登录');
    }
    if (accountId === LOCAL_CODEX_ACCOUNT) throw badRequest('本机默认账号受保护', 'protected-default-account');
    const engine = adapter(accountId);
    const row = rows.get(accountId);
    if (!hasCredential(row)) return { id: accountId, signedIn: false };
    if (engine.inflight || engine.handlers.health().activeTurns || engine.runtime.approvals?.pending.size) {
      throw badRequest('此账号仍有任务或审批在处理，请结束后再退出', 'codex-account-busy');
    }
    row.reconnecting = true;
    try {
      if (engine.runtime.state.status !== 'connected') await engine.start();
      await verify(accountId, engine);
      await engine.runtime.request('account/logout');
      row.verifiedEpoch = undefined;
      const result = await engine.runtime.request('account/read', { refreshToken: false });
      if (result.account || hasCredential(row)) {
        throw badRequest('Codex 仍报告账号已登录，请检查宿主的凭据配置', 'codex-logout-unconfirmed');
      }
      return { id: accountId, signedIn: false };
    } finally { row.reconnecting = false; }
  }

  function setStatus(attempt, status) {
    attempt.status = status;
    for (const listener of attempt.listeners) listener(status);
  }

  async function dispose(attempt, status) {
    attempt.stopEvents?.();
    clearTimeout(attempt.timer);
    if (attempt.home) {
      await attempt.runtime.stop({ silent: true });
      rmSync(attempt.home, { recursive: true, force: true });
    } else if (attempt.loginId && status.status !== 'linked') {
      await attempt.runtime.request('account/login/cancel', { loginId: attempt.loginId }).catch(() => {});
    }
  }

  function finish(attempt, status) {
    if (attempt.finalizing) return attempt.finalizing;
    attempt.finalizing = (async () => {
      try { await dispose(attempt, status); }
      catch { status = { status: 'failed', message: '临时登录目录清理失败，请检查 DSH 目录权限。' }; }
      finally {
        setStatus(attempt, status);
        if (status.status === 'linked') accountLinked?.(status.account.id);
        if (!closed) {
          attempt.timer = setTimeout(() => attempts.delete(attempt.id), LOGIN_TIMEOUT);
          attempt.timer.unref?.();
        }
      }
    })();
    return attempt.finalizing;
  }

  async function adopt(attempt) {
    try {
      const result = await attempt.runtime.request('account/read', { refreshToken: false });
      if (!attempt.home) {
        if (!result?.account) throw badRequest('Codex 未确认本机登录');
        await finish(attempt, { status: 'linked', account: (await accounts())[0] });
        return;
      }
      const { credential, workspaceId } = readCredential(attempt.home);
      const signedIn = identity(result, workspaceId);
      if (!signedIn) throw badRequest('Codex 无法识别已登录的 ChatGPT 账号');
      const target = rows.get(attempt.accountId);
      if (target && !sameAccount(target.identity, signedIn)) {
        await finish(attempt, { status: 'failed', message: '请用原来的 ChatGPT 账号完成登录。' });
        return;
      }
      await local.runtime.lifecycle;
      const defaultResult = local.runtime.state.status === 'connected'
        ? await local.runtime.request('account/read', { refreshToken: false }).catch(() => null) : null;
      if (closed) return;
      if (!target && sameAccount(signedIn, identity(defaultResult))) {
        await finish(attempt, { status: 'linked', account: LOCAL });
        return;
      }
      const existing = target ?? [...rows.values()].find(row => sameAccount(signedIn, row.identity));
      if (existing) {
        const engine = existing.adapter;
        const inUse = engine?.runtime.owns.size || engine?.inflight;
        if (!inUse) {
          existing.reconnecting = true;
          try {
            if (lstatSync(existing.home).isSymbolicLink() || realpathSync(existing.home) !== existing.home) {
              throw badRequest('Codex 账号目录已改变');
            }
            await engine?.runtime.stop();
            existing.verifiedEpoch = undefined;
            const temporary = join(attempt.home, 'replacement-auth.json');
            writeFileSync(temporary, credential, { mode: 0o600, flag: 'wx' });
            renameSync(temporary, join(existing.home, 'auth.json'));
          } finally { existing.reconnecting = false; }
        }
        await finish(attempt, {
          status: 'linked', account: { id: existing.id, label: labelOf(existing.identity) },
          ...(inUse ? { message: '已匹配现有账号。此账号有会话正在使用，释放会话后可重新登录并更新凭据。' } : {}),
        });
        return;
      }
      const id = randomUUID();
      const home = join(rootPath, id);
      const ready = join(attempt.home, 'ready');
      mkdirSync(ready, { mode: 0o700 });
      writeFileSync(join(ready, 'auth.json'), credential, { mode: 0o600, flag: 'wx' });
      writeFileSync(join(ready, 'config.toml'), HOME_CONFIG, { mode: 0o600, flag: 'wx' });
      writeFileSync(join(ready, 'account.json'), JSON.stringify({ id, identity: signedIn }), { mode: 0o600, flag: 'wx' });
      renameSync(ready, home);
      rows.set(id, { id, identity: signedIn, home });
      await finish(attempt, { status: 'linked', account: { id, label: labelOf(signedIn) } });
    } catch {
      await finish(attempt, { status: 'failed', message: '无法保存此 Codex 登录，请核对账号目录、凭据存储设置后重试。' });
    }
  }

  function findAttempt(id, peer) {
    const attempt = attempts.get(id);
    if (!attempt || attempt.peerId !== peer?.id) throw badRequest('登录请求已失效，请重新开始', 'unknown-codex-login');
    return attempt;
  }

  async function login({ accountId } = {}, peer) {
    init();
    if (closed) throw badRequest('Codex 插件正在退出');
    if ([...attempts.values()].some(item => item.status.status === 'pending')) {
      throw badRequest('已有 Codex 登录正在进行，请先完成或取消');
    }
    if ([...rows.values()].some(row => row.reconnecting)) {
      throw badRequest('账号状态正在更新，请稍后再登录');
    }
    const isLocal = accountId === LOCAL_CODEX_ACCOUNT;
    if (accountId && !isLocal && !rows.has(accountId)) throw badRequest('Codex 账号不存在');
    let home;
    if (!isLocal) {
      mkdirSync(rootPath, { recursive: true, mode: 0o700 });
      if (realpathSync(rootPath) !== rootPath) throw badRequest('Codex 账号目录已改变');
      home = mkdtempSync(join(rootPath, '.login-'));
    }
    const id = randomUUID();
    const hub = isLocal ? local.hub : new EventHub();
    const runtime = isLocal ? local.runtime : new CodexRuntime(null, { codexBin: config.codexBin, installDir: stateDir, codexHome: home }, hub);
    const attempt = { id, accountId, home, runtime, peerId: peer?.id, status: { status: 'pending' }, listeners: new Set() };
    attempts.set(id, attempt);
    try {
      if (isLocal && (await accounts())[0]?.signedIn) throw badRequest('请先退出已登录的本机账号');
      if (home) {
        chmodSync(home, 0o700);
        writeFileSync(join(home, 'config.toml'), HOME_CONFIG, { mode: 0o600, flag: 'wx' });
      }
      await runtime.start();
      const response = await runtime.request('account/login/start', { type: 'chatgptDeviceCode' }, 45_000);
      const url = new URL(response.verificationUrl);
      if (response.type !== 'chatgptDeviceCode' || !response.loginId || !response.userCode || url.protocol !== 'https:') {
        throw badRequest('Codex 未返回可用的设备登录');
      }
      attempt.loginId = response.loginId;
      const complete = (method, params) => {
        if (method !== 'account/login/completed' || params.loginId !== attempt.loginId || attempt.finalizing || attempt.adopting) return;
        if (params.success) attempt.adopting = adopt(attempt);
        else void finish(attempt, { status: 'failed', message: 'Codex 登录未完成，请确认 ChatGPT 账号允许设备码登录后重试。' });
      };
      attempt.stopEvents = hub.subscribe(({ method, params }) => complete(method, params));
      for (const { method, params } of hub.eventsSince(0)) complete(method, params);
      attempt.timer = setTimeout(() => {
        if (!attempt.adopting) void finish(attempt, { status: 'failed', message: '设备登录已超时，请重新开始。' });
      }, LOGIN_TIMEOUT);
      attempt.timer.unref?.();
      return { id, verificationUrl: url.href, userCode: response.userCode };
    } catch {
      await finish(attempt, { status: 'failed' });
      throw badRequest('无法启动 Codex 设备登录。请检查宿主机网络、Codex 版本和 ChatGPT 设备码登录设置。', 'codex-login-failed');
    }
  }

  return {
    accounts, adapter, verify, login, logout, saveColor, availableIds,
    onLinked(listener) { accountLinked = listener; },
    entries: () => {
      try { init(); }
      catch { return []; }
      return [...rows.values()];
    },
    status: ({ id }, peer) => findAttempt(id, peer).status,
    async cancel({ id }, peer) {
      const attempt = findAttempt(id, peer);
      if (attempt.adopting) await attempt.adopting;
      else if (attempt.status.status === 'pending') await finish(attempt, { status: 'cancelled' });
      return attempt.status;
    },
    follow(id, peer, output) {
      const attempt = findAttempt(id, peer);
      const send = status => output.snapshot('status', status);
      send(attempt.status);
      attempt.listeners.add(send);
      return () => attempt.listeners.delete(send);
    },
    async close() {
      closed = true;
      await Promise.allSettled([...attempts.values()].map(async attempt => {
        if (attempt.adopting) await attempt.adopting;
        await finish(attempt, { status: 'cancelled' });
        clearTimeout(attempt.timer);
      }));
      attempts.clear();
      await Promise.allSettled([...rows.values()].map(row => row.adapter?.close()));
    },
  };
}
