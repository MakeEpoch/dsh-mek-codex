import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProjects, installProjects } from '../host/agents/projects.js';
import { createNavigation } from '../host/navigation.js';
import { createHandlers } from '../host/handlers.js';
import { EventHub } from '../host/events.js';
import { StateStore } from '../host/state.js';
import { createRegistry } from '../host/agents/registry.js';
import { createSessions } from '../host/agents/sessions.js';
import { quotaRows, createUsage } from '../host/agents/usage.js';
import { setupInstaller, findAgent, managedBin, installCli } from '../host/agents/install.js';

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mek-projects-'));
  const root = join(dir, 'app'),
    nested = join(root, 'nested'),
    other = join(dir, 'application');
  mkdirSync(nested, { recursive: true });
  mkdirSync(other);
  const store = createProjects(dir);
  const registry = createRegistry();
  registry.register({ id: 'codex', name: 'Codex', health: () => ({ available: true }) });
  const sessions = createSessions(
    registry,
    dir,
    {
      agents: { agy: { command: process.execPath, args: [new URL('./acp-fixture.mjs', import.meta.url).pathname] } },
    },
    store,
  );
  store.sessions = sessions;
  t.after(() => {
    sessions.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, root, nested, other, store, registry, sessions };
}
test('MEK project roots, manual exclusions, overrides and sections survive a restart without an agent', (t) => {
  const { dir, root, nested, other, store } = setup(t);
  const {
    projects: [a, b],
  } = store.importMany({
    rows: [
      { name: 'A', roots: [root] },
      { name: 'B', roots: [nested] },
    ],
  });
  assert.equal(store.resolve({ cwd: other, projectId: a.id }), null);
  assert.equal(store.resolve({ cwd: nested + '/lib', projectId: a.id }), b.id);
  store.assign({ threadId: 'external-worktree', projectId: a.id });
  store.assign({ threadId: 'personal', projectId: null });
  store.update({ projectId: a.id, name: 'New', roots: [root], group: 'Work', pinned: true });
  assert.throws(() => store.remove({ projectId: a.id, version: a.version }), /修改/);
  store.close();
  const reopened = createProjects(dir);
  try {
    assert.equal(reopened.resolve({ id: 'external-worktree', cwd: other }), a.id);
    assert.equal(reopened.resolve({ id: 'personal', cwd: root }), null);
    assert.equal(reopened.snapshot().sections[0].name, 'Work');
    assert.equal(reopened.get(a.id).pinned, true);
    reopened.remove({ projectId: a.id });
    assert.equal(reopened.resolve({ id: 'external-worktree', cwd: other }), null);
    assert.equal(reopened.snapshot().sections.length, 0);
  } finally {
    reopened.close();
  }
});
test('imports are atomic and reject canonical duplicates, not similar folder names', (t) => {
  const { dir, root, other, store } = setup(t);
  const alias = join(dir, 'alias');
  symlinkSync(root, alias);
  const added = [];
  store.subscribe((s) => added.push(s.revision));
  assert.throws(
    () =>
      store.importMany({
        rows: [
          { name: 'A', roots: [root] },
          { name: ' A ', roots: [alias] },
        ],
      }),
    /已存在同名/,
  );
  assert.equal(store.snapshot().projects.length, 0);
  store.update({ name: 'multi', roots: [root, alias, other] }, true);
  assert.deepEqual(added, [1]);
  assert.deepEqual(store.snapshot().projects[0].roots, [root, other]);
});
test('shared directories allow independent projects without guessing which one owns a chat', (t) => {
  const { root, nested, other, store } = setup(t);
  const studio = { name: 'worksheet-studio', roots: [other, root] };
  const kp = { name: 'KPLab', roots: [nested, root] };
  const { projects: [a, b] } = store.importMany({ rows: [studio, kp] });
  const chat = { id: 'shared', cwd: root + '/src' };
  assert.equal(store.resolve(chat), null);
  assert.equal(store.resolve({ cwd: nested }), b.id);
  assert.equal(store.resolve({ cwd: other }), a.id);
  store.assign({ threadId: chat.id, projectId: b.id });
  assert.equal(store.resolve(chat), b.id);
  store.assign({ threadId: chat.id, projectId: 'auto' });
  assert.equal(store.resolve(chat), null);
  assert.throws(() => store.update({ ...studio, roots: [root, other, root] }, true), /已存在同名/);
  assert.throws(() => store.update({ ...studio, projectId: b.id }), /已存在同名/);
  store.update({ ...studio, projectId: b.id, name: kp.name });
  assert.equal(store.resolve({ cwd: other }), null);
  store.update({ name: kp.name, roots: [nested] }, true);
  assert.equal(store.resolve({ cwd: nested }), store.snapshot().projects[2].id);
  store.remove({ projectId: b.id });
  assert.equal(store.resolve(chat), a.id);
});
test('merge commits once, preserves target metadata, deduplicates roots and migrates only source links', (t) => {
  const { dir, root, nested, other, store } = setup(t);
  store.update({ name: 'studio', roots: [root, nested], group: 'old' }, true);
  const { projects: [a, b] } = store.update({ name: 'kp', roots: [other, root], group: 'keep', pinned: true }, true);
  store.assign({ threadId: 'external', projectId: a.id });
  store.assign({ threadId: 'stay', projectId: b.id });
  store.assign({ threadId: 'recent', projectId: null });
  const { revision } = store.snapshot();
  const changes = [];
  store.subscribe((state) => changes.push(state));
  const args = { projectId: a.id, targetId: b.id, revision };
  assert.throws(() => store.merge({ ...args, targetId: a.id }), /自身/);
  assert.throws(() => store.merge({ ...args, targetId: 'missing' }), /不存在/);
  assert.throws(() => store.merge({ ...args, revision: revision - 1 }), /变化/);
  assert.throws(() => store.merge({ ...args, revision: undefined }), /变化/);
  const merged = store.merge(args);
  assert.deepEqual(changes, [merged]);
  assert.equal(merged.revision, revision + 1);
  assert.deepEqual(merged.projects, [{ ...b, version: b.version + 1, roots: [other, root, nested] }]);
  assert.deepEqual(merged.sections, [{ id: 'keep', name: 'keep' }]);
  assert.deepEqual(merged.assignments, { external: b.id, stay: b.id, recent: null });
  assert.equal(store.resolve({ cwd: root }), b.id);
  assert.equal(store.resolve({ id: 'recent', cwd: root }), null);
  assert.throws(() => store.merge(args), /变化/);
  store.close();
  const reopened = createProjects(dir);
  try {
    assert.deepEqual(reopened.snapshot(), merged);
  } finally {
    reopened.close();
  }
});
test('merge rejects duplicate results and oversized root lists without partial writes', (t) => {
  const { dir, root, other, store } = setup(t);
  const { projects: [a, b], revision } = store.importMany({ rows: [
    { name: 'A', roots: [root] }, { name: 'B', roots: [other] }, { name: 'B', roots: [root, other] },
  ] });
  assert.throws(() => store.merge({ projectId: a.id, targetId: b.id, revision }), /重复/);
  const roots = Array.from({ length: 64 }, (_, i) => join(dir, String(i)));
  for (const path of roots) mkdirSync(path);
  const before = store.update({ projectId: a.id, name: 'A', roots });
  assert.throws(() => store.merge({ projectId: a.id, targetId: b.id, revision: before.revision }), /超过/);
  assert.equal(store.snapshot(), before);
});
test('Codex list/start and agy use the same MEK project; Codex project RPCs are never called', async (t) => {
  const { dir, root, other, store, registry, sessions } = setup(t);
  const calls = [];
  const runtime = {
    owns: new Map(),
    isOwned: () => false,
    request: async (method, args) => {
      calls.push([method, args]);
      if (method === 'thread/start') return { thread: { id: 'new', cwd: other } };
      if (method === 'thread/list') return { data: [{ id: 'existing', cwd: root, projectId: 'foreign' }] };
      return { data: [] };
    },
  };
  const nav = createNavigation(runtime, { globalStateFile: join(dir, 'desktop') }, undefined, store);
  const handlers = createHandlers(
    runtime,
    new EventHub(),
    new StateStore(dir),
    { snapshot: () => [] },
    dir,
    nav,
    null,
    null,
    store,
  );
  installProjects({}, handlers, store, registry, sessions, {
    projectCandidates: async () => [{ name: 'Demo', roots: [root] }],
  });
  const { rows } = await handlers['project.candidates']({ agentId: 'codex' });
  assert.equal(handlers['project.list']().projects.length, 0);
  const {
    projects: [p],
  } = handlers['project.create'](rows[0]);
  assert.equal((await handlers.list({})).data[0].projectId, p.id);
  await handlers.start({ cwd: other, projectId: p.id });
  assert.equal(store.resolve({ id: 'new', cwd: other }), p.id);
  assert.equal(calls.find(([m]) => m === 'thread/start')[1].projectId, undefined);
  const agy = await registry.bridge.create({ agentId: 'agy', cwd: other, projectId: p.id });
  assert.equal(sessions.read(agy).projectId, p.id);
  handlers['project.edit']({ projectId: p.id, name: 'local', roots: [root] });
  const { projects: [, target], revision } = handlers['project.create']({ name: 'B', roots: [join(root, 'nested')] });
  handlers['project.merge']({ projectId: p.id, targetId: target.id, revision });
  assert.equal(sessions.read(agy).projectId, target.id);
  assert.equal(store.resolve({ id: 'new', cwd: other }), target.id);
  handlers['project.remove']({ projectId: target.id });
  assert.equal(sessions.read(agy).projectId, null);
  assert.ok(!calls.some(([method]) => method.startsWith('project/')));
});
test('install only supports the host catalog, needs a one-time offer and prefers an existing CLI', async (t) => {
  const { dir, registry } = setup(t);
  const handlers = {};
  setupInstaller(handlers, dir, registry, { agents: { claude: { command: join(dir, 'absent') } } });
  assert.throws(() => handlers['agents.install']({ agentId: 'claude', key: 'fake' }));
  await assert.rejects(installCli(dir, '../fake'));
  const { key } = handlers['agents.install.prepare']({ agentId: 'claude' });
  assert.throws(() => handlers['agents.install']({ agentId: 'agy', key }));
  const bin = managedBin(dir, 'claude');
  mkdirSync(join(bin, '..'), { recursive: true });
  writeFileSync(bin, '', { mode: 0o700 });
  assert.equal(findAgent(dir, 'claude', process.execPath), process.execPath);
  assert.equal(findAgent(dir, 'claude', join(dir, 'absent')), bin);
  assert.throws(() => handlers['agents.install']({ agentId: 'claude', key }));
});
test('provider quota windows distinguish zero remaining from missing data; CLI failures never return credentials', async (t) => {
  const { dir, registry } = setup(t);
  const data = {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            name: 'Gemini',
            buckets: [
              { id: 'gemini-5h', name: '5h', remaining_fraction: 0, reset_time: '2026-12-01T00:00:00Z' },
              { disabled: true, remaining_fraction: 1 },
              {},
            ],
          },
        ],
      },
    },
  };
  assert.deepEqual(quotaRows('agy', data), [
    { name: 'Gemini · 5h', remaining: 0, reset: Date.parse('2026-12-01T00:00:00Z'), bucketId: 'gemini-5h' },
  ]);
  assert.equal(quotaRows('codex', { buckets: [{ primary: { usedPercent: 30 } }] })[0].remaining, 70);
  assert.equal(quotaRows('claude', { five_hour: { utilization: 12 } })[0].remaining, 88);
  assert.equal(quotaRows('gemini', { buckets: [{ modelId: 'x', remainingFraction: 0.61 }] })[0].remaining, 61);
  assert.equal(quotaRows('opencode', { usage: { weekly: { percent: 90 } } })[0].remaining, 10);
  const fake = join(dir, 'fake-agy');
  writeFileSync(fake, '#!/bin/sh\necho "please sign in: confidential" >&2\nexit 1\n', { mode: 0o700 });
  const read = createUsage(dir, { agents: { agy: { command: fake } } }, registry);
  const value = await read({ agentId: 'agy' });
  assert.match(value.note, /登录/);
  assert.doesNotMatch(JSON.stringify(value), /confidential/);
});
