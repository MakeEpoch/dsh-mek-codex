import { findAgent, managedBin } from './install.js';
import { executable as installed } from './executable.js';
import { discover, importTurns, directories, historySpec } from './history.js';
import { randomUUID } from 'node:crypto';
import { chmodSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { badRequest } from '../helpers.js';
import { acp, claude } from './protocols.js';

import { checkOption, claudeControls } from './controls.js';
import { readImages } from './attachments.js';
import { createAgentAccounts } from './accounts.js';
import { LOCAL_CODEX_ACCOUNT } from '../../shared/codex-accounts.js';

const builtins = [
  { id: 'claude', name: 'Claude Code', command: 'claude', args: [] },
  { id: 'grok', name: 'Grok', command: 'grok', args: ['agent', '--no-leader', 'stdio'] },
  { id: 'agy', name: 'Antigravity (agy)', command: 'agy', args: ['acp'] },
  { id: 'opencode', name: 'OpenCode', command: 'opencode', args: ['acp'] },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini', args: ['--acp'] },
  { id: 'pi', name: 'Pi', command: 'pi-acp', args: [] },
];

function directoryMissing(path) {
  try {
    return !statSync(path).isDirectory();
  } catch {
    return true;
  }
}

export function createSessions(registry, dir, config = {}, projects) {
  const db = new DatabaseSync(join(dir, 'agents.sqlite'));
  chmodSync(join(dir, 'agents.sqlite'), 0o600);
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runs (session TEXT, request TEXT, id TEXT PRIMARY KEY, data TEXT NOT NULL, UNIQUE(session, request));
    CREATE TABLE IF NOT EXISTS agent_settings (agent TEXT PRIMARY KEY, enabled INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS by_session ON runs(session);
    UPDATE runs SET data=json_set(data,'$.status','unknown') WHERE json_extract(data,'$.status')='running';`);
  const sessions = new Map(
    db
      .prepare('SELECT * FROM sessions')
      .all()
      .map((row) => [row.id, JSON.parse(row.data)]),
  );
  const accounts = createAgentAccounts(db, dir);
  const claudeCommands = new Map();
  const live = new Map(),
    listeners = new Set();
  let closed = false;
  const read = (row) => row && JSON.parse(row.data);
  const notify = (id) => {
    for (const fn of listeners) {
      try {
        fn(id);
      } catch {
        /* disconnected subscriber, never fail the writer */
      }
    }
  };
  function save(s, run, imports = []) {
    if (closed) return;
    db.exec('BEGIN');
    try {
      db.prepare('INSERT OR REPLACE INTO sessions VALUES(?,?)').run(s.id, JSON.stringify(s));
      for (const run of imports)
        db.prepare('INSERT INTO runs(session,request,id,data) VALUES(?,?,?,?)').run(
          s.id,
          run.requestId,
          run.turnId,
          JSON.stringify(run),
        );
      if (run)
        db.prepare(
          'INSERT INTO runs(session,request,id,data) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
        ).run(s.id, run.requestId, run.turnId, JSON.stringify(run));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    sessions.set(s.id, s);
    notify(s.id);
  }
  function find({ threadId, agentId }) {
    const s = sessions.get(threadId);
    if (!s || s.agentId !== agentId || closed) throw badRequest('会话不存在');
    return s;
  }
  function agentEnabled(agentId) {
    const row = db.prepare('SELECT enabled FROM agent_settings WHERE agent=?').get(agentId);
    return row ? row.enabled === 1 : false;
  }
  function setAgentEnabled(agentId, enabled) {
    registry.get(agentId);
    db.prepare('INSERT INTO agent_settings(agent, enabled) VALUES(?, ?) ON CONFLICT(agent) DO UPDATE SET enabled=excluded.enabled')
      .run(agentId, enabled ? 1 : 0);
    return { agentId, enabled: Boolean(enabled) };
  }
  function summary(s) {
    const conn = live.get(s.id);
    const status = conn?.pending
      ? 'waiting-approval'
      : conn?.run
        ? 'running'
        : s.status === 'running'
          ? 'unknown'
          : s.status;
    const { nativeId, choices, queue, ...row } = s;
    return {
      ...row,
      projectId: projects ? projects.resolve(s) : row.projectId,
      status,
      owned: Boolean(conn?.ready),
      configuring: !!conn?.configuring,
      queueCount: queue?.length || 0,
      running: Boolean(conn?.run),
      readState: { firstUnread: s.unread },
    };
  }
  function history(s, cursor, limit = 10) {
    const rows = db
      .prepare('SELECT rowid,data FROM runs WHERE session=? AND rowid<? ORDER BY rowid DESC LIMIT ?')
      .all(s.id, Number(cursor) || Number.MAX_SAFE_INTEGER, limit + 1);
    const current = live.get(s.id)?.run;
    return {
      turns: rows.slice(0, limit).map((row) => {
        const run = read(row);
        return run.turnId === current?.turnId ? current : run;
      }),
      nextCursor: rows.length > limit ? String(rows[limit - 1].rowid) : null,
    };
  }
  function release(s, publish = true) {
    const conn = live.get(s.id);
    if (!conn) return;
    live.delete(s.id);
    clearTimeout(conn.timer);
    clearTimeout(conn.pending?.timer);
    clearTimeout(conn.cancelTimer);
    conn.proc?.close();
    if (publish) notify(s.id);
  }
  function finish(s, conn, status, error) {
    if (live.get(s.id) !== conn || !conn.run) return;
    const run = conn.run;
    conn.run = null;
    clearTimeout(conn.cancelTimer);
    clearTimeout(conn.timer);
    conn.cancelTimer = conn.timer = undefined;
    clearTimeout(conn.pending?.timer);
    conn.pending = null;
    Object.assign(run, { status, error: error?.message?.slice(0, 2000) });
    Object.assign(s, { status, updatedAt: Date.now() / 1000, unread: true });
    if (s.agentId === 'claude' || status === 'unknown') release(s, false);
    save(s, run);
    // Only a confirmed successful turn may advance its own queue. Restart,
    // stop, unknown delivery and a failed turn all require manual resumption.
    if (status === 'completed' && !conn.stopping && s.queue?.length && !closed) {
      void registry
        .get(s.agentId)
        .service.resumeQueue({ threadId: s.id, requestId: s.queue[0].requestId })
        .catch((error) => {
          if (!closed && s.queue?.length) {
            s.queueError = error.message;
            save(s);
          }
        });
    }
  }
  function answer(s, key, value) {
    const conn = live.get(s.id);
    const pending = conn?.pending;
    if (!pending || key !== pending.key || (value != null && !pending.choices.some((o) => o.id === value)))
      throw badRequest('审批已失效或选项无效');
    clearTimeout(pending.timer);
    conn.pending = null;
    try {
      pending.reply(value);
    } catch (error) {
      finish(s, conn, 'unknown', error);
      return;
    }
    notify(s.id);
  }
  async function attach(s, spec) {
    if (s.archived || closed) throw badRequest('已归档或已关闭');
    const runtimeSpec = accounts.sessionSpec(spec, s.accountId);
    const previous = live.get(s.id);
    if (previous?.ready) return previous;
    if (s.nativeId && s.resumable === false) throw badRequest('此 ACP 无法恢复原会话，请使用接力新建聊天');
    if (previous) throw badRequest('正在连接');
    const conn = { models: [] };
    live.set(s.id, conn);
    const valid = () => live.get(s.id) === conn;
    function flush() {
      if (!conn.timer)
        conn.timer = setTimeout(() => {
          conn.timer = null;
          if (valid() && conn.run) save(s, conn.run);
        }, 350);
    }
    const events = {
      started() {
        if (valid()) {
          s.started = true;
          save(s);
        }
      },
      controls(controls) {
        if (!valid()) return;
        conn.controls = controls;
        const model = controls.find((c) => c.category === 'model');
        conn.models = model?.options.map((o) => o.value) || [];
        conn.model = model?.current;
        conn.controlVersion = randomUUID();
        if (conn.ready) notify(s.id);
      },
      commands(values) {
        if (!valid() || !Array.isArray(values)) return;
        conn.commands = values
          .filter((v) => typeof v?.name === 'string' && !/[\r\n]/.test(v.name))
          .slice(0, 1000)
          .map((v) => ({ name: v.name.slice(0, 150), description: String(v.description || '').slice(0, 300) }));
        if (s.agentId === 'claude') claudeCommands.set(s.id, conn.commands);
        conn.controlVersion = randomUUID();
        if (conn.ready) notify(s.id);
      },
      usage(used, size) {
        if (!valid() || !Number.isFinite(used) || used < 0 || !Number.isFinite(size) || size <= 0) return;
        conn.usage = { used, size };
        if (conn.ready) notify(s.id);
      },
      plan(entries) {
        if (!valid() || !conn.run || !Array.isArray(entries)) return;
        conn.run.plan = entries
          .slice(0, 100)
          .map((e) => ({ text: String(e.content).slice(0, 1000), status: e.status }));
        flush();
      },
      text(value) {
        if (valid() && conn.run && value) {
          conn.run.text += value;
          flush();
        }
      },
      tool(value, id, status, content) {
        if (!valid() || !conn.run) return;
        const tools = conn.run.tools;
        const previous = id && tools.find((t) => t.id === id);
        const item = previous || { id, name: '工具' };
        if (value) item.name = String(value).slice(0, 500);
        if (status) item.status = status;
        if (Array.isArray(content)) {
          const output = content
            .map((v) => (v.type === 'diff' ? v.path : v.content?.text))
            .filter(Boolean)
            .join('\n');
          if (output) item.output = output.slice(0, 4000);
        }
        if (!previous) tools.push(item);
        flush();
      },
      ask(title, choices, reply) {
        if (!valid() || !conn.run || conn.pending || !choices.length) return reply(null);
        const key = randomUUID();
        const timer = setTimeout(() => {
          if (valid() && conn.pending?.key === key) answer(s, key, null);
        }, 300000);
        conn.pending = { key, title, choices, reply, timer };
        notify(s.id);
      },
      closed(err) {
        if (!valid()) return;
        if (conn.run) finish(s, conn, 'unknown', err);
        else release(s);
      },
    };
    try {
      conn.proc = (s.agentId === 'claude' ? claude : acp)(historySpec(runtimeSpec, s), s, events);
      const info = await conn.proc.open();
      if (!valid()) throw new Error('连接已关闭');
      Object.assign(s, info);
      conn.ready = true;
      save(s);
      return conn;
    } catch (error) {
      release(s);
      throw error;
    }
  }
  function adapter(spec) {
    const agentId = spec.id;
    const get = (args) => find({ ...args, agentId });
    const receipt = (s, request) =>
      read(db.prepare('SELECT data FROM runs WHERE session=? AND request=?').get(s.id, request));
    const candidates = new Map();
    const belongsTo = (session, accountId) => session.agentId === agentId && (session.accountId ?? LOCAL_CODEX_ACCOUNT) === accountId;
    const existing = (nativeId, accountId) =>
      [...sessions.values()].find(s => belongsTo(s, accountId) && s.nativeId === nativeId);
    const service = {
      directories: (cursor) => directories(spec, cursor),
      accountRows: () => accounts.list(spec),
      accountCreate: payload => accounts.create(spec, payload),
      accountCommands: payload => accounts.commands(spec, payload),
      accountColor: payload => accounts.color(spec, payload),
      accountEnable: payload => accounts.enable(spec, payload),
      accountSpec: accountId => accounts.sessionSpec(spec, accountId),
      accountLogout: payload => accounts.logout(spec, payload, () => {
        const owned = [...sessions.values()].filter(session => belongsTo(session, payload.accountId) && live.has(session.id));
        if (owned.some(session => {
          const conn = live.get(session.id);
          return conn.run || conn.configuring || !conn.ready;
        })) throw badRequest('此账号仍有任务在处理，请结束后再退出', 'agent-account-busy');
        for (const session of owned) release(session);
      }),
      async discover({ cwd, cursor, allDirectories, accountId = LOCAL_CODEX_ACCOUNT }) {
        if (allDirectories === true) cwd = null;
        else {
          if (!cwd || !isAbsolute(cwd) || !statSync(cwd).isDirectory()) throw badRequest('目录不存在');
          cwd = realpathSync(cwd);
        }
        const page = await discover(accounts.sessionSpec(spec, accountId), cwd, cursor);
        const rows = page.rows.map((item) => {
          const key = randomUUID();
          candidates.set(key, { item, cwd: item.cwd, accountId, expires: Date.now() + 600000 });
          if (candidates.size > 2000) candidates.delete(candidates.keys().next().value);
          const missing = directoryMissing(item.cwd);
          return {
            key, cwd: item.cwd, missing, desktop: item.desktop, title: item.title,
            updatedAt: item.updatedAt, known: Boolean(existing(item.nativeId, accountId)),
          };
        });
        return { rows, cursor: page.cursor, warning: page.warning };
      },
      async import({ key }) {
        const candidate = candidates.get(key);
        if (!candidate || candidate.expires < Date.now()) throw badRequest('请重新查找历史');
        const { item, cwd, accountId } = candidate;
        const runtimeSpec = accounts.sessionSpec(spec, accountId);
        const known = existing(item.nativeId, accountId);
        if (known) return { threadId: known.id };
        const missing = directoryMissing(cwd);
        const turns = await importTurns(runtimeSpec, cwd, { ...item, missing });
        if (!turns.length) throw badRequest('未收到可回放的历史消息，未创建空会话');
        accounts.sessionSpec(spec, accountId);
        const raced = existing(item.nativeId, accountId);
        if (raced) return { threadId: raced.id };
        if (closed) throw badRequest('连接已关闭');
        const id = 'mek:' + agentId + ':' + randomUUID();
        const s = {
          id,
          agentId,
          cwd,
          projectId: null,
          nativeId: item.nativeId,
          ...(accountId !== LOCAL_CODEX_ACCOUNT && { accountId }),
          title: item.title,
          started: true,
          status: 'idle',
          updatedAt: item.updatedAt,
          ...(item.desktop && { desktop: true }),
          ...(missing && { missingDirectory: true }),
          resumable: !missing,
        };
        save(
          s,
          null,
          turns.map((t) => ({ ...t, requestId: randomUUID(), turnId: randomUUID(), status: 'history' })),
        );
        return { threadId: id };
      },
      async create({ cwd, projectId, source, accountId = LOCAL_CODEX_ACCOUNT }) {
        if (projectId && (typeof projectId !== 'string' || projectId.length > 4096)) throw badRequest('无效项目');
        if (projectId && projects) projects.get(projectId);
        if (source) {
          if (![source.id, source.title, source.agentId].every((v) => typeof v === 'string'))
            throw badRequest('无效来源');
          source = {
            id: source.id.slice(0, 160),
            title: source.title.slice(0, 120),
            agentId: source.agentId.slice(0, 40),
          };
        }
        if (!isAbsolute(cwd) || !statSync(cwd).isDirectory()) throw badRequest('请选择有效的绝对目录');
        if (!installed(spec.command)) throw badRequest('找不到 ' + spec.command);
        const id = 'mek:' + agentId + ':' + randomUUID();
        const s = {
          id,
          agentId,
          cwd: realpathSync(cwd),
          ...(accountId !== LOCAL_CODEX_ACCOUNT && { accountId }),
          projectId: null,
          source,
          title: '新聊天',
          status: 'idle',
          updatedAt: Date.now() / 1000,
        };
        await attach(s, spec);
        if (projectId && projects?.snapshot().projects.some((p) => p.id === projectId))
          projects.assign({ threadId: id, projectId });
        return { threadId: s.id, cwd: s.cwd, title: s.title };
      },
      async attach(args) {
        await attach(get(args), spec);
        return { owned: true };
      },
      follow(args, listener) {
        const s = get(args);
        const publish = (id) => {
          if (id !== s.id) return;
          const row = summary(s);
          const progress = live.get(id)?.run?.text.slice(-240);
          const state = row.status === 'unknown' ? 'blocked' : row.status;
          void Promise.resolve()
            .then(() => listeners.has(publish) && listener({ threadId: s.id, turnId: s.turnId, state, progress }))
            .catch(() => {});
        };
        listeners.add(publish);
        publish(s.id);
        return () => listeners.delete(publish);
      },
      list({ searchTerm = '', cwd, archived = false } = {}) {
        return {
          threads: [...sessions.values()]
            .filter(
              (s) =>
                s.agentId === agentId &&
                Boolean(s.archived) === archived &&
                (!cwd || cwd === s.cwd) &&
                s.title.includes(searchTerm),
            )
            .map((s) => ({ threadId: s.id, title: s.title, cwd: s.cwd, status: summary(s).status })),
        };
      },
      status(args) {
        const s = get(args);
        const run = args.requestId && receipt(s, args.requestId);
        return {
          threadId: s.id,
          state: summary(s).status,
          turnId: s.turnId,
          receipt: run ? { turnId: run.turnId, status: run.status } : null,
        };
      },
      readTurn(args) {
        const s = get(args);
        const run = read(db.prepare('SELECT data FROM runs WHERE session=? AND id=?').get(s.id, args.turnId));
        return { threadId: s.id, turnId: args.turnId, status: 'unknown', ...run };
      },
      history(args) {
        return history(get(args), args.cursor);
      },
      async configure(args) {
        const s = get(args);
        const conn = await attach(s, spec);
        if (live.get(s.id) !== conn || conn.run || conn.configuring || s.archived)
          throw badRequest('会话忙或已关闭');
        const { configId, value } = args;
        const item = checkOption(conn.controls, configId, value);
        conn.configuring = true;
        notify(s.id);
        try {
          if (agentId === 'claude') {
            s.choices = { ...s.choices, [item.id]: value };
            item.current = value;
            if (item.id === 'model') conn.model = value;
            conn.controlVersion = randomUUID();
            save(s);
          } else await conn.proc.configure(configId, value);
        } finally {
          conn.configuring = false;
          notify(s.id);
        }
      },
      enqueue(args) {
        const s = get(args);
        const { text, images = [], requestId, turnId } = args;
        if (
          typeof text !== 'string' ||
          text.length > 32000 ||
          !Array.isArray(images) ||
          (!text.trim() && !images.length) ||
          typeof requestId !== 'string' ||
          !requestId ||
          requestId.length > 160
        )
          throw badRequest('无效的排队消息');
        const queue = s.queue || [];
        const existing = queue.find((q) => q.requestId === requestId);
        if (existing) {
          if (existing.text !== text || JSON.stringify(existing.images) !== JSON.stringify(images))
            throw badRequest('重复请求 ID');
          return;
        }
        if (receipt(s, requestId)) throw badRequest('消息已发送');
        if (!live.get(s.id)?.run || s.turnId !== turnId) throw badRequest('本轮已结束，请直接发送');
        if (queue.length >= 10) throw badRequest('队列已满');
        if (images.length && !s.images) throw badRequest('此 Agent 不支持图片');
        readImages(dir, images);
        s.queue = [...queue, { text, images, requestId }];
        save(s);
      },
      resumeQueue(args) {
        const s = get(args);
        const next = s.queue?.[0];
        if (!next || next.requestId !== args.requestId) throw badRequest('队列已变化');
        return service.send({ threadId: s.id, ...next }, next);
      },
      async send(args, queued) {
        const s = get(args);
        const { requestId, text, model, images = [] } = args;
        if (!Array.isArray(images)) throw badRequest('无效的图片列表');
        if (typeof text !== 'string' || (model != null && typeof model !== 'string'))
          throw badRequest('无效的指令或模型');
        if (
          (!text?.trim() && !images.length) ||
          text.length > 32000 ||
          typeof requestId !== 'string' ||
          !requestId ||
          requestId.length > 160
        )
          throw badRequest('无效指令或请求 ID');
        const existing = receipt(s, requestId);
        if (existing) {
          if (
            existing.prompt !== text ||
            existing.model !== model ||
            JSON.stringify(existing.images || []) !== JSON.stringify(images)
          )
            throw badRequest('重复请求 ID', 'request-conflict');
          return { threadId: s.id, turnId: existing.turnId, requestId, status: existing.status };
        }
        if (!queued && s.queue?.length) throw badRequest('请先继续或清空队列');
        if (['unknown', 'running'].includes(s.status)) throw badRequest('上一轮尚未核实');
        const conn = await attach(s, spec);
        if (live.get(s.id) !== conn || conn.run || conn.configuring || s.archived)
          throw badRequest('会话忙或已关闭');
        if (queued && s.queue?.[0] !== queued) throw badRequest('排队消息已撤回');
        if (model && !conn.models.includes(model)) throw badRequest('模型不可用');
        const turnId = randomUUID();
        if (images.length && !s.images) throw badRequest('此 Agent 不支持图片');
        const parts = readImages(dir, images);
        const run = { turnId, requestId, model, images, prompt: text, status: 'running', text: '', tools: [] };
        const before = { ...s };
        conn.run = run;
        conn.stopping = false;
        if (queued) {
          s.queue = s.queue.slice(1);
          delete s.queueError;
        }
        if (!s.turnId && s.title === '新聊天') s.title = text.trim().slice(0, 48) || '图片';
        Object.assign(s, { turnId, status: 'running', unread: false, updatedAt: Date.now() / 1000 });
        try {
          save(s, run);
        } catch (err) {
          conn.run = null;
          sessions.set(s.id, before);
          release(s);
          throw err;
        }
        void conn.proc.prompt(text, model, parts).then(
          (status) => finish(s, conn, status),
          (err) => finish(s, conn, /超时|连接已关闭/.test(err.message) ? 'unknown' : 'failed', err),
        );
        return { threadId: s.id, turnId, requestId, status: 'accepted' };
      },
      interrupt(args) {
        const s = get(args);
        const conn = live.get(s.id);
        if (!conn?.run || conn.run.turnId !== args.turnId) throw badRequest('该轮次已结束');
        if (conn.pending) answer(s, conn.pending.key, null);
        conn.stopping = true;
        conn.proc.interrupt();
        conn.cancelTimer ||= setTimeout(() => finish(s, conn, 'unknown', new Error('停止未确认')), 10000);
        return { status: 'stopping', turnId: args.turnId };
      },
    };
    return {
      id: agentId,
      name: spec.name,
      service,
      capabilities: { interrupt: true, history: true, approvals: true, models: true, multipleAccounts: accounts.supports(spec) },
      health: () =>
        installed(spec.command)
          ? { available: true, detail: '已检测到命令' }
          : { available: false, detail: '未安装 ' + spec.command },
    };
  }
  for (const spec of builtins) {
    // Preserve an existing custom Grok ACP registration on upgrade.
    if (spec.id === 'grok' && config.acpAgents?.some((agent) => agent?.id === 'grok')) continue;
    const custom = config.agents?.[spec.id];
    registry.register(
      adapter({
        ...spec,
        ...custom,
        id: spec.id,
        get command() {
          return findAgent(dir, spec.id, custom?.command || spec.command) || custom?.command || spec.command;
        },
        get env() {
          if (spec.id !== 'pi' || this.command !== managedBin(dir, 'pi')) return custom?.env;
          return { ...custom?.env, PATH: join(dir, 'cli/pi/node_modules/.bin') + ':' + (process.env.PATH || '') };
        },
      }),
    );
  }
  for (const spec of config.acpAgents ?? []) {
    if (!spec?.id || !spec.command || (spec.args && !Array.isArray(spec.args)))
      throw badRequest('ACP 配置需要 id、command 和可选的 args 数组');
    registry.register(adapter({ name: spec.id, args: [], ...spec, customACP: true }));
  }
  return {
    list: () => [...sessions.values()].map(summary),
    summary: (id) => (sessions.has(id) ? summary(sessions.get(id)) : null),
    resourcePids: () => [...live.values()].map((conn) => conn.proc?.pid).filter(Boolean),
    agentEnabled,
    setAgentEnabled,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    read(args) {
      const s = find(args);
      const conn = live.get(s.id);
      const p = conn?.pending;
      const same = args.latest && conn?.controlVersion && args.controlVersion === conn.controlVersion;
      const fallback =
        s.agentId === 'claude' && !conn ? claudeControls(config.agents?.claude?.models, s.choices) : undefined;
      return {
        ...summary(s),
        ...history(s, args.cursor, args.latest ? 1 : 20),
        models: args.latest ? undefined : conn?.models,
        model: conn?.model,
        controlVersion: conn?.controlVersion,
        controls: same ? undefined : conn?.controls || fallback,
        commands: same ? undefined : conn?.commands || claudeCommands.get(s.id),
        usage: conn?.usage,
        queue: s.queue || [],
        queueError: s.queueError,
        approval: p && { title: p.title, key: p.key, choices: p.choices },
      };
    },
    update(args) {
      const s = find(args);
      if (args.action === 'decide') return answer(s, args.key, args.value);
      if (args.action === 'dequeue') {
        s.queue = (s.queue || []).filter((q) => q.requestId !== args.value);
        delete s.queueError;
      } else if (args.action === 'read') {
        if (args.turnId !== s.turnId || !s.unread) return;
        s.unread = false;
      } else if (args.action === 'pin') s.pinned = Boolean(args.value);
      else if (args.action === 'rename' && args.value?.trim()) s.title = args.value.trim().slice(0, 120);
      else if (live.get(s.id)?.run || live.get(s.id)?.configuring) throw badRequest('正在执行');
      else if (args.action === 'release') return release(s);
      else if (args.action === 'archive') {
        release(s);
        s.archived = Boolean(args.value);
      } else if (args.action === 'ack' && s.turnId === args.turnId && summary(s).status === 'unknown')
        s.status = 'idle';
      else throw badRequest('无效操作');
      save(s);
    },
    close() {
      if (closed) return;
      listeners.clear();
      for (const id of live.keys()) {
        const s = sessions.get(id) ?? { id };
        if (live.get(id).run) finish(s, live.get(id), 'unknown', new Error('宿主已关闭，结果未核实'));
        else release(s);
      }
      closed = true;
      db.close();
    },
  };
}
