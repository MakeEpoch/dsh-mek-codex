import { executable as installed } from './executable.js';
import { discover, importTurns } from './history.js';
import { randomUUID } from 'node:crypto';
import { chmodSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { badRequest } from '../helpers.js';
import { acp, claude } from './protocols.js';

const builtins = [
  { id: 'claude', name: 'Claude Code', command: 'claude', args: [] },
  { id: 'opencode', name: 'OpenCode', command: 'opencode', args: ['acp'] },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini', args: ['--acp'] },
  { id: 'pi', name: 'Pi', command: 'pi-acp', args: [] },
];

export function createSessions(registry, dir, config = {}) {
  const db = new DatabaseSync(join(dir, 'agents.sqlite'));
  chmodSync(join(dir, 'agents.sqlite'), 0o600);
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS runs (session TEXT, request TEXT, id TEXT PRIMARY KEY, data TEXT NOT NULL, UNIQUE(session, request));
    CREATE INDEX IF NOT EXISTS by_session ON runs(session);
    UPDATE runs SET data=json_set(data,'$.status','unknown') WHERE json_extract(data,'$.status')='running';`);
  const sessions = new Map(
    db
      .prepare('SELECT * FROM sessions')
      .all()
      .map((row) => [row.id, JSON.parse(row.data)]),
  );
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
  function summary(s) {
    const conn = live.get(s.id);
    const status = conn?.pending
      ? 'waiting-approval'
      : conn?.run
        ? 'running'
        : s.status === 'running'
          ? 'unknown'
          : s.status;
    const { nativeId, ...row } = s;
    return {
      ...row,
      status,
      owned: Boolean(conn?.ready),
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
      models(values, current) {
        if (!valid()) return;
        conn.models = values.filter((v) => typeof v === 'string');
        conn.model = current;
        if (conn.ready) notify(s.id);
      },
      text(value) {
        if (valid() && conn.run && value) {
          conn.run.text += value;
          flush();
        }
      },
      tool(value) {
        if (valid() && conn.run && value) {
          conn.run.tools.push(String(value).slice(0, 500));
          flush();
        }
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
      conn.proc = (s.agentId === 'claude' ? claude : acp)(spec, s, events);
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
    const existing = (nativeId) => [...sessions.values()].find((s) => s.agentId === agentId && s.nativeId === nativeId);
    const service = {
      async discover({ cwd, cursor }) {
        if (!isAbsolute(cwd) || !statSync(cwd).isDirectory()) throw badRequest('目录不存在');
        cwd = realpathSync(cwd);
        const page = await discover(spec, cwd, cursor);
        const rows = page.rows.map((item) => {
          const key = randomUUID();
          candidates.set(key, { item, cwd, expires: Date.now() + 600000 });
          if (candidates.size > 500) candidates.delete(candidates.keys().next().value);
          return { key, title: item.title, updatedAt: item.updatedAt, known: Boolean(existing(item.nativeId)) };
        });
        return { rows, cursor: page.cursor };
      },
      async import({ key }) {
        const candidate = candidates.get(key);
        if (!candidate || candidate.expires < Date.now()) throw badRequest('请重新查找历史');
        const { item, cwd } = candidate;
        const known = existing(item.nativeId);
        if (known) return { threadId: known.id };
        const turns = await importTurns(spec, cwd, item);
        const raced = existing(item.nativeId);
        if (raced) return { threadId: raced.id };
        if (closed) throw badRequest('连接已关闭');
        const id = 'mek:' + agentId + ':' + randomUUID();
        const s = {
          id,
          agentId,
          cwd,
          projectId: 'local:' + cwd,
          nativeId: item.nativeId,
          title: item.title,
          started: true,
          status: 'idle',
          updatedAt: item.updatedAt,
          resumable: true,
        };
        save(
          s,
          null,
          turns.map((t) => ({ ...t, requestId: randomUUID(), turnId: randomUUID(), status: 'history' })),
        );
        return { threadId: id };
      },
      async create({ cwd, projectId, source }) {
        if (projectId && (typeof projectId !== 'string' || projectId.length > 4096)) throw badRequest('无效项目');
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
          projectId: projectId || 'local:' + realpathSync(cwd),
          source,
          title: '新聊天',
          status: 'idle',
          updatedAt: Date.now() / 1000,
        };
        await attach(s, spec);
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
      async send(args) {
        const s = get(args);
        const { requestId, text, model } = args;
        if (typeof text !== 'string' || (model != null && typeof model !== 'string'))
          throw badRequest('无效的指令或模型');
        if (
          !text?.trim() ||
          text.length > 32000 ||
          typeof requestId !== 'string' ||
          !requestId ||
          requestId.length > 160
        )
          throw badRequest('无效指令或请求 ID');
        const existing = receipt(s, requestId);
        if (existing) {
          if (existing.prompt !== text || existing.model !== model) throw badRequest('重复请求 ID', 'request-conflict');
          return { threadId: s.id, turnId: existing.turnId, requestId, status: existing.status };
        }
        if (['unknown', 'running'].includes(s.status)) throw badRequest('上一轮尚未核实');
        const conn = await attach(s, spec);
        if (live.get(s.id) !== conn || conn.run || s.archived) throw badRequest('会话忙或已关闭');
        if (model && !conn.models.includes(model)) throw badRequest('模型不可用');
        const turnId = randomUUID();
        const run = { turnId, requestId, model, prompt: text, status: 'running', text: '', tools: [] };
        const before = { ...s };
        conn.run = run;
        if (!s.turnId && s.title === '新聊天') s.title = text.trim().slice(0, 48);
        Object.assign(s, { turnId, status: 'running', unread: false, updatedAt: Date.now() / 1000 });
        try {
          save(s, run);
        } catch (err) {
          conn.run = null;
          sessions.set(s.id, before);
          release(s);
          throw err;
        }
        void conn.proc.prompt(text, model).then(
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
        conn.proc.interrupt();
        conn.cancelTimer ||= setTimeout(() => finish(s, conn, 'unknown', new Error('停止未确认')), 10000);
        return { status: 'stopping', turnId: args.turnId };
      },
    };
    return {
      id: agentId,
      name: spec.name,
      service,
      capabilities: { interrupt: true, history: true, approvals: true, models: true },
      health: () =>
        installed(spec.command)
          ? { available: true, detail: '已检测到命令' }
          : { available: false, detail: '未安装 ' + spec.command },
    };
  }
  for (const spec of builtins) registry.register(adapter({ ...spec, ...config.agents?.[spec.id], id: spec.id }));
  for (const spec of config.acpAgents ?? []) {
    if (!spec?.id || !spec.command || (spec.args && !Array.isArray(spec.args)))
      throw badRequest('ACP 配置需要 id、command 和可选的 args 数组');
    registry.register(adapter({ name: spec.id, args: [], ...spec }));
  }
  return {
    list: () => [...sessions.values()].map(summary),
    summary: (id) => (sessions.has(id) ? summary(sessions.get(id)) : null),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    read(args) {
      const s = find(args);
      const conn = live.get(s.id);
      const p = conn?.pending;
      return {
        ...summary(s),
        ...history(s, args.cursor, args.latest ? 1 : 20),
        models: args.latest ? undefined : conn?.models,
        model: conn?.model,
        approval: p && { title: p.title, key: p.key, choices: p.choices },
      };
    },
    update(args) {
      const s = find(args);
      if (args.action === 'decide') return answer(s, args.key, args.value);
      if (args.action === 'read') {
        if (args.turnId !== s.turnId || !s.unread) return;
        s.unread = false;
      } else if (args.action === 'pin') s.pinned = Boolean(args.value);
      else if (args.action === 'rename' && args.value?.trim()) s.title = args.value.trim().slice(0, 120);
      else if (live.get(s.id)?.run) throw badRequest('正在执行');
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
