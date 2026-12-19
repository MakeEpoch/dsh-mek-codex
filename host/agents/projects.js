import { randomUUID } from 'node:crypto';
import { mkdirSync, chmodSync, realpathSync, statSync } from 'node:fs';
import { basename, join, isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { badRequest } from '../helpers.js';
import { MAX_PROJECT_ROOTS, planMerge, projectFor, projectKey } from '../../shared/projects.js';

export function createProjects(dir) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'projects.sqlite');
  const db = new DatabaseSync(file);
  chmodSync(file, 0o600);
  db.exec('CREATE TABLE IF NOT EXISTS catalog (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)');
  const saved = db.prepare('SELECT data FROM catalog WHERE id=1').get();
  let state = saved ? JSON.parse(saved.data) : { revision: 0, projects: [], assignments: {}, sections: [] };
  const listeners = new Set();
  const get = (id) => {
    const row = state.projects.find((p) => p.id === id);
    if (!row) throw badRequest('MEK 项目不存在，请刷新', 'unknown-project');
    return row;
  };
  function commit(next) {
    next.revision = state.revision + 1;
    db.prepare('INSERT OR REPLACE INTO catalog VALUES(1,?)').run(JSON.stringify(next));
    state = next;
    for (const listener of listeners) {
      try {
        listener(state);
      } catch {
        /* closed SSE client */
      }
    }
    return state;
  }
  function update({ projectId, name, roots, pinned, sectionId, group, version }, create = false, draft) {
    const old = create ? null : get(projectId);
    if (old && version != null && version !== old.version) throw badRequest('项目已被修改，请重新打开');
    const row = old ? { ...old } : { id: 'mek-project:' + randomUUID(), local: true, pinned: false };
    row.version = (old?.version || 0) + 1;
    if (create || name !== undefined || roots !== undefined) {
      if (
        typeof name !== 'string' ||
        !name.trim() ||
        name.length > 120 ||
        !Array.isArray(roots) ||
        !roots.length ||
        roots.length > MAX_PROJECT_ROOTS
      )
        throw badRequest('需要项目名称和至少一个工作目录');
      row.name = name.trim();
      row.roots = [
        ...new Set(
          roots.map((path) => {
            if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\n'))
              throw badRequest('请输入绝对路径');
            if (old?.roots.includes(path)) return path;
            let root;
            try {
              root = realpathSync(path);
              if (!statSync(root).isDirectory()) root = null;
            } catch {
              root = null;
            }
            if (!root || root === '/') throw badRequest('工作目录不可用：' + path);
            return root;
          }),
        ),
      ];
      const key = projectKey(row);
      if ((draft || state.projects).some((p) => p.id !== row.id && projectKey(p) === key))
        throw badRequest('已存在同名且工作目录相同的项目：「' + row.name + '」');
    }
    if (pinned !== undefined) {
      if (typeof pinned !== 'boolean') throw badRequest('无效的置顶设置');
      row.pinned = pinned;
    }
    if (group !== undefined) {
      if (typeof group !== 'string' || group.length > 48) throw badRequest('分区名称无效');
      row.sectionId = group.trim() || null;
    } else if (sectionId !== undefined) {
      if (sectionId !== null && !state.sections.some((s) => s.id === sectionId)) throw badRequest('分区不存在');
      row.sectionId = sectionId;
    }
    if (draft) {
      draft.push(row);
      return;
    }
    const projects = old ? state.projects.map((p) => (p === old ? row : p)) : [...state.projects, row];
    return commit({ ...state, projects, sections: sections(projects) });
  }
  function sections(projects) {
    return [...new Set(projects.map((p) => p.sectionId).filter(Boolean))].map((name) => ({ id: name, name }));
  }
  function assign({ threadId, projectId }) {
    if (typeof threadId !== 'string' || !threadId || threadId.length > 256) throw badRequest('无效会话');
    if (projectId !== null && projectId !== 'auto') get(projectId);
    const assignments = { ...state.assignments, [threadId]: projectId };
    if (projectId === 'auto') delete assignments[threadId];
    return commit({ ...state, assignments });
  }
  function merge({ projectId, targetId, revision }) {
    if (revision !== state.revision) throw badRequest('项目或聊天归属已变化，请刷新后重新确认');
    if (projectId === targetId) throw badRequest('不能合并到项目自身');
    const source = get(projectId);
    const target = get(targetId);
    const plan = planMerge(state, source, target);
    if (plan.error) throw badRequest(plan.error);
    const projects = state.projects
      .filter((p) => p !== source)
      .map((p) => (p === target ? { ...target, roots: plan.roots, version: target.version + 1 } : p));
    const assignments = Object.fromEntries(
      Object.entries(state.assignments).map(([thread, id]) => [thread, id === projectId ? targetId : id]),
    );
    return commit({ ...state, projects, assignments, sections: sections(projects) });
  }
  function remove({ projectId, version }) {
    const row = get(projectId);
    if (version != null && row.version !== version) throw badRequest('项目已被修改，请重新打开');
    const projects = state.projects.filter((p) => p !== row);
    const assignments = Object.fromEntries(Object.entries(state.assignments).filter(([, id]) => id !== projectId));
    return commit({ ...state, projects, assignments, sections: sections(projects) });
  }
  return {
    get,
    update,
    assign,
    remove,
    merge,
    importMany({ rows }) {
      if (!Array.isArray(rows) || !rows.length || rows.length > 200) throw badRequest('请选择 1 至 200 个项目');
      const projects = [...state.projects];
      for (const { name, roots } of rows) update({ name, roots }, true, projects);
      return commit({ ...state, projects });
    },
    snapshot: () => state,
    resolve: (thread) => projectFor(state, thread),
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    close() {
      listeners.clear();
      if (db.isOpen) db.close();
    },
  };
}

// Compare aliases just like update(), but let users correct missing paths in the form.
function candidate({ name, roots }) {
  const paths = roots.map((path) => {
    try {
      return isAbsolute(path) ? realpathSync(path) : path;
    } catch {
      return path;
    }
  });
  return { name, roots: [...new Set(paths)] };
}

export function installProjects(ctx, handlers, projects, registry, sessions, codex) {
  handlers['project.list'] = projects.snapshot;
  handlers['project.import'] = projects.importMany;
  handlers['project.create'] = (args) => projects.update(args, true);
  handlers['project.edit'] = handlers['project.sidebar.update'] = (args) => {
    projects.get(args.projectId);
    return projects.update(args);
  };
  handlers['project.merge'] = projects.merge;
  handlers['project.remove'] = projects.remove;
  handlers['project.assign'] = projects.assign;
  handlers['project.candidates'] = async ({ agentId, cursor }) => {
    const engine = registry.get(agentId);
    if (agentId === 'codex') return { rows: (await codex.projectCandidates()).map(candidate) };
    const dirs = new Set(
      sessions
        .list()
        .filter((s) => s.agentId === agentId)
        .map((s) => s.cwd),
    );
    let warning, nextCursor;
    try {
      const page = await engine.service.directories(cursor);
      for (const dir of page.dirs) if (typeof dir === 'string' && isAbsolute(dir)) dirs.add(dir);
      nextCursor = page.cursor;
      warning = page.warning;
    } catch (err) {
      warning = err.message;
    }
    return { rows: [...dirs].map((dir) => candidate({ name: basename(dir), roots: [dir] })), cursor: nextCursor, warning };
  };
  ctx.inject?.(['mekEvents'], (scope) => {
    const events = scope.get('mekEvents');
    if (events?.version !== 1) return;
    scope.effect(
      () =>
        events.register('agents.projects', (out, { signal }) => {
          if (signal.aborted) return;
          const send = (state) => out.snapshot('projects', state);
          send(projects.snapshot());
          return projects.subscribe(send);
        }),
      'MEK Projects',
    );
  });
}
