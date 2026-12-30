import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readDesktopState } from '../host/desktop-state.js';
import { createHandlers } from '../host/handlers.js';
import { EventHub } from '../host/events.js';
import { desktopNavigation, mergeNavigation, classifyThread, createNavigation } from '../host/navigation.js';
import { buildSessionRows } from '../client/helpers.js';

const home = '/example/codex';
const state = {
  'local-projects': {
    a: { id: 'a', name: 'Product A', rootPaths: ['/example/shared', '/example/a'] },
    b: { id: 'b', name: 'Product B', rootPaths: ['/example/shared', '/example/b'] },
    c: { id: 'c', name: 'Work project', rootPaths: ['/example/work'] },
  },
  'app-server-project-id-by-legacy-project-id-by-host': { [`local:${home}`]: { a: 'native-a', b: 'native-b', c: 'native-c' } },
  'app-server-projects-migration-by-host': { [`local:${home}`]: { projectsMigrated: true } },
  'pinned-project-ids': ['b', 'a'],
  'pinned-thread-ids': ['pinned-thread'],
  'thread-project-assignments': { one: { projectKind: 'local', projectId: 'a' }, two: { projectKind: 'local', projectId: 'b' }, none: { projectKind: 'local', projectId: 'a' } },
  'projectless-thread-ids': ['none'],
  'electron-persisted-atom-state': {
    'unified-sidebar-project-order-v1': ['codex:project:c', 'codex:project:a', 'codex:project:b'],
    'sidebar-custom-sections-v3': { account: { sections: [{ id: 'work', name: '工作', hostSectionIds: { local: 'section-work' }, itemKeys: ['codex:project:c'] }] } },
  },
};
const desktop = desktopNavigation(state, home);
const native = desktop.projects.map(project => ({ id: project.id, name: project.name, roots: project.roots.map(path => ({ path })) }));
const snapshot = mergeNavigation(native, [{ id: 'section-work', name: '工作' }], desktop);

test('registered projects keep identity, labels, multi-root paths, pin order and custom sections', () => {
  assert.equal(snapshot.projects.length, 3);
  assert.deepEqual(snapshot.projects.find(project => project.id === 'native-a').roots, ['/example/shared','/example/a']);
  assert.equal(snapshot.projects.find(project => project.id === 'native-c').sectionId, 'section-work');
  const rows = buildSessionRows([], { navigation: snapshot });
  assert.deepEqual(rows.filter(row => row.kind === 'section').map(row => row.label), ['置顶', '工作']);
  assert.deepEqual(rows.filter(row => row.kind === 'group').map(row => row.label), ['Product B','Product A','Work project']);
});
test('shared cwd never merges different projects and explicit assignments win', () => {
  const one = classifyThread({ id: 'one', cwd: '/example/shared' }, snapshot, desktop);
  const two = classifyThread({ id: 'two', cwd: '/example/shared' }, snapshot, desktop);
  assert.equal(one.projectId,'native-a'); assert.equal(two.projectId,'native-b');
  assert.equal(classifyThread({ id: 'one', projectId: 'native-b' },snapshot,desktop).projectId, 'native-b');
});
test('cwd, descendants and similar project names never infer membership', () => {
  for (const cwd of ['/example/shared','/example/a','/example/a/subfolder','/tmp/probe/sandbox']) {
    const result = classifyThread({ id: 'unknown', cwd }, snapshot, desktop);
    assert.equal(result.projectId,null); assert.equal(result.projectMembership,'unknown');
  }
});
test('explicit projectless threads override old desktop assignments', () => {
  const result = classifyThread({ id: 'none', cwd: '/example/shared' }, snapshot, desktop);
  assert.equal(result.projectId,null); assert.equal(result.projectMembership,'projectless');
});
test('server project deletion cannot resurrect a migrated legacy project', () => {
  assert.equal(mergeNavigation([],[],desktop).projects.length,0);
  assert.equal(mergeNavigation(null,[],desktop).projects.length,3);
  const mixed = { ...desktop, projectsMigrated: false, projects: [
    ...desktop.projects,
    { id: 'legacy', nativeId: null, name: 'Legacy', roots: [] },
  ] };
  assert.deepEqual(mergeNavigation([], [], mixed).projects.map(project => project.id), ['legacy']);
});
test('unknown and temporary chats appear in recent without fake directory projects', () => {
  const threads = [
    { id: 'unknown-1', cwd: '/tmp/probe/sandbox' },
    { id: 'unknown-2', cwd: '/example/shared' },
    { id: 'unknown-3', projectId: 'deleted-project', cwd: '/example/a' },
  ];
  const rows = buildSessionRows(threads,{navigation:snapshot});
  const groups = rows.filter(row => row.kind === 'group');
  assert.deepEqual(groups.map(row => row.label),['Product B','Product A','Work project']);
  assert.deepEqual(rows.slice(-4).map(row => row.label ?? row.thread.id), ['最近', 'unknown-1', 'unknown-2', 'unknown-3']);
});
test('pinning and custom section placement do not duplicate threads', () => {
  const threads = [
    { id: 'pin', pinned: true, projectId: 'native-a' },
    { id: 'custom', section:{id:'section-work',name:'工作'}, projectId:'native-b' },
    { id: 'regular', projectId:'native-a' },
  ];
  const rows = buildSessionRows(threads,{navigation:snapshot,selectedId:'custom'});
  assert.deepEqual(rows.filter(row=>row.kind==='thread').map(row=>row.thread.id).sort(),['custom','pin','regular']);
  assert.deepEqual(rows.slice(0, 3).map(row => row.label ?? row.thread.id), ['置顶', 'pin', 'Product B']);
  assert.equal(rows.find(row => row.thread?.id === 'custom').standalone, true);
});
test('desktop time sorting supersedes old project order and active project chats stay visible', () => {
  const input = structuredClone(state);
  input['sidebar-project-thread-orders'] = { a: { threadIds: ['old', 'recent', 'active'] } };
  input['electron-persisted-atom-state']['flat-project-sidebar-preferences-v1'] = { chatSortMode: 'updated_at' };
  const navigation = mergeNavigation(native, [], desktopNavigation(input, home));
  const threads = [
    { id: 'old', projectId: 'native-a', updatedAt: 2 },
    { id: 'recent', projectId: 'native-a', updatedAt: 5 },
    { id: 'active', projectId: 'native-a', updatedAt: 1 },
    { id: 'pin-one', pinned: true, sectionPosition: 0, updatedAt: 1 },
    { id: 'pin-two', pinned: true, sectionPosition: 1, updatedAt: 5 },
  ];
  const ids = options => buildSessionRows(threads, { navigation, ...options }).flatMap(row => row.thread ? [row.thread.id] : []);
  assert.deepEqual(ids({ runningOf: thread => ['active', 'pin-two'].includes(thread.id) }), ['pin-one', 'pin-two', 'active', 'recent', 'old']);
  assert.deepEqual(ids(), ['pin-one', 'pin-two', 'recent', 'old', 'active']);
});
test('multiple desktop accounts never merge ambiguous custom sidebar layouts', () => {
  const other = structuredClone(state);
  other['electron-persisted-atom-state']['sidebar-custom-sections-v3'].second = {sections:[{id:'foreign',name:'Other account',itemKeys:['codex:project:a']}]};
  assert.deepEqual(desktopNavigation(other,home).sections,[]);
});
test('navigation adapter only reads metadata, caches native calls, and excludes unrelated state', async t => {
  const dir=await mkdtemp(join(tmpdir(),'mek-navigation-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'state.json');const input=structuredClone(state);
  input['app-server-project-id-by-legacy-project-id-by-host'][`local:${resolve(join(homedir(),'.codex'))}`]={a:'native-a',b:'native-b',c:'native-c'};
  input['unrelated-private-data']={secret:'never-return-this'};
  await writeFile(file,JSON.stringify(input));const before=await readFile(file,'utf8');let calls=0;
  const service=createNavigation({request:async method=>{calls++;return {data:method==='project/list'?native:[]};}},{globalStateFile:file});
  const [first,second]=await Promise.all([service.snapshot(),service.snapshot()]);
  assert.equal(first,second); assert.equal(calls,2); assert.equal((await service.snapshot()),first);
  assert.equal(JSON.stringify(first.value).includes('never-return-this'),false);
  assert.equal(await readFile(file,'utf8'),before);
  service.invalidate();
  assert.notEqual(await service.snapshot(), first);
  assert.equal(calls, 4);
});

test('project edit and removal use native references and invalidate navigation', async () => {
  const calls = [];
  let invalidated = 0;
  const navigation = { snapshot: async () => ({ value: { projects: [
    { id: 'native', nativeId: 'native-project' }, { id: 'legacy', nativeId: null },
  ] } }), invalidate: () => { invalidated++; } };
  const runtime = { request: async (method, params) => {
    calls.push([method, params]);
    return method === 'project/update' ? { project: { name: params.name, roots: params.roots } } : {};
  } };
  const handlers = createHandlers(runtime, new EventHub(), {}, null, null, navigation);
  await assert.rejects(handlers['project.edit']({ projectId: 'legacy', name: 'New' }), { code: 'unknown-project' });
  await assert.rejects(handlers['project.edit']({ projectId: 'native', roots: ['relative'] }), /绝对路径/);
  const project = await handlers['project.edit']({ projectId: 'native', name: ' New ', roots: ['/repo', '/other directory'] });
  assert.deepEqual(project, { project: { id: 'native', nativeId: 'native-project', name: 'New', roots: ['/repo', '/other directory'] } });
  assert.deepEqual(await handlers['project.remove']({ projectId: 'native' }), { projectId: 'native', removed: true });
  assert.deepEqual(calls, [
    ['project/update', { projectId: 'native-project', name: 'New', roots: [{ path: '/repo' }, { path: '/other directory' }] }],
    ['project/delete', { projectId: 'native-project' }],
  ]);
  assert.equal(invalidated, 2);
});

test('project archive walks native pages before mutation, skips active subtrees and reports retryable failures', async () => {
  const calls = [];
  const archived = new Set();
  const projectId = 'native';
  const thread = (id, type = 'idle') => ({ id, projectId, status: { type } });
  const navigation = { snapshot: async () => ({ value: { projects: [{ id: projectId, nativeId: projectId }] } }) };
  const runtime = { owns: new Map(), isOwned: () => false, request: async (method, params) => {
    calls.push([method, params]);
    if (method === 'thread/list') {
      assert.equal(params.archived, false);
      assert.deepEqual(params.modelProviders, []);
      if (params.ancestorThreadId) {
        assert.ok(params.sourceKinds.includes('subAgentThreadSpawn'));
        return { data: params.ancestorThreadId === 'parent' ? [thread('child', 'active')] : [] };
      }
      assert.equal(params.projectId, projectId);
      if (!params.cursor) return { data: [thread('done'), thread('active'), thread('parent')].filter(t => !archived.has(t.id)), nextCursor: 'next' };
      return { data: [thread('external'), thread('failed'), thread('moved')] };
    }
    if (method === 'thread/read') {
      if (params.threadId === 'moved') return { thread: { ...thread('moved'), projectId: 'other' } };
      return { thread: thread(params.threadId, params.threadId === 'active' ? 'active' : 'idle') };
    }
    assert.equal(method, 'thread/archive');
    if (params.threadId === 'failed') throw Object.assign(new Error('try again'), { code: 'unavailable' });
    archived.add(params.threadId);
    return {};
  } };
  const localActivity = { inspect: async thread => thread.id === 'external' ? { turnId: 'turn' } : null };
  const handlers = createHandlers(runtime, new EventHub(), {}, null, null, navigation, null, localActivity);
  const result = await handlers['project.archiveChats']({ projectId });
  assert.deepEqual(result, { projectId, archived: 1, skippedRunning: 3, failed: [
    { threadId: 'failed', code: 'unavailable', message: 'try again' },
    { threadId: 'moved', code: 'project-changed', message: '聊天已移出该项目' },
  ] });
  assert.deepEqual(calls.slice(0, 2).map(([method, params]) => [method, params.cursor]), [['thread/list', undefined], ['thread/list', 'next']]);
  const retried = await handlers['project.archiveChats']({ projectId });
  assert.equal(retried.archived, 0);
  assert.equal(calls.filter(([method, params]) => method === 'thread/archive' && params.threadId === 'done').length, 1);
});

test('search with no matches leaves no empty project or section headers',()=>{
  assert.deepEqual(buildSessionRows([],{navigation:snapshot,matchesOnly:true}),[]);
});

test('SQLite uses the active desktop owner and overrides stale JSON navigation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mek-navigation-sqlite-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, '.codex-global-state.json');
  await writeFile(file, JSON.stringify(state));
  const db = new DatabaseSync(join(dir, '.codex-global-state.sqlite'));
  db.exec('CREATE TABLE settings (scope TEXT, key TEXT, value TEXT, PRIMARY KEY (scope, key)) WITHOUT ROWID');
  const insert = db.prepare('INSERT INTO settings VALUES (?, ?, ?)');
  const set = (scope, key, value) => insert.run(scope, key, JSON.stringify(value));
  const owner = 'active';
  set('global', 'electron-renderer-content-owner', owner);
  set('global', 'local-projects', { ...state['local-projects'], d: { id: 'd', name: 'New project' } });
  set('global', `electron-owner-value:selected-project:${owner}`, { projectId: 'd' });
  set('atom', 'unified-sidebar-project-order-v1', ['codex:project:a']);
  set('electron-owner-atoms:another', 'unified-sidebar-project-order-v1', ['codex:project:b']);
  const scope = `electron-owner-atoms:${owner}`;
  set(scope, 'unified-sidebar-project-order-v1', ['codex:project:d', 'chatgpt:project:remote', 'codex:project:b']);
  set(scope, 'sidebar-project-expanded-v1-codex:b', false);
  set(scope, 'sidebar-custom-sections-v3', { account: {
    sectionOrder: ['custom:second', 'custom:first'],
    collapsedSectionIds: ['second'],
    sections: [
      { id: 'first', name: '工作', itemKeys: ['codex:thread:local:custom', 'codex:project:c'] },
      { id: 'second', name: '玩的', itemKeys: [] },
    ],
  } });
  db.close();
  const warnings = [];
  const current = desktopNavigation(await readDesktopState(dir, undefined, warnings), dir);
  const nav = mergeNavigation(null, [], current);
  assert.deepEqual(warnings, []);
  assert.deepEqual(nav.projects.map(project => project.id), ['d', 'b', 'a', 'c']);
  assert.equal(nav.selectedProjectId, 'd');
  assert.deepEqual(nav.sections.map(section => section.name), ['玩的', '工作']);
  assert.equal(nav.sections[0].collapsed, true);
  const custom = { id: 'custom', ...classifyThread({ id: 'custom' }, nav, current) };
  const rows = buildSessionRows([custom], { navigation: nav });
  assert.deepEqual(rows.map(row => row.label ?? row.thread.id), ['玩的', '工作', 'custom', 'Work project', '项目', 'New project', 'Product B', 'Product A']);
  assert.equal(rows.find(row => row.projectId === 'b').defaultCollapsed, true);

  // Explicit fixture paths still select JSON even when the default SQLite file exists.
  assert.deepEqual((await readDesktopState(dir, file, warnings))['pinned-project-ids'], ['b', 'a']);
});

test('the first recent page also returns older section chats in native order and skips migrated stale pins', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mek-navigation-threads-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');
  const host = `local:${resolve(process.env.CODEX_HOME || join(homedir(), '.codex'))}`;
  await writeFile(file, JSON.stringify({
    'pinned-thread-ids': ['stale-pin'],
    'app-server-migrated-pinned-thread-ids-by-host': { [host]: ['stale-pin'] },
  }));
  const pinned = { id: 'native-pin', name: 'Pinned' };
  const first = { id: 'first', section: pinned, updatedAt: 1 };
  const second = { id: 'second', section: pinned, updatedAt: 2 };
  const stale = { id: 'stale-pin', updatedAt: 3 };
  const calls = [];
  const runtime = { isOwned: () => false, owns: new Map(), request: async (method, params) => {
    if (method === 'project/list') return { data: [] };
    if (method === 'threadSection/list') return { data: [pinned] };
    calls.push(params);
    if (params.sectionId) return { data: [first, second] };
    return { data: [stale, second], nextCursor: 'recent-next' };
  } };
  const nav = createNavigation(runtime, { globalStateFile: file });
  const handlers = createHandlers(runtime, new EventHub(), { get: () => ({}) }, null, dir, nav);
  const page = await handlers.list({ limit: 2 });
  assert.equal(page.nextCursor, 'recent-next');
  assert.equal(page.rawCount, 2);
  assert.deepEqual(calls, [
    { limit: 2, sortKey: 'updated_at' },
    { sectionId: 'native-pin', sortKey: 'section_position', sortDirection: 'asc', archived: false, limit: 100, useStateDbOnly: true },
  ]);
  const rows = buildSessionRows(page.data, { navigation: page.navigation });
  assert.deepEqual(rows.map(row => row.label ?? row.thread.id), ['置顶', 'first', 'second', '最近', 'stale-pin']);
  await handlers.list({ limit: 2, cursor: page.nextCursor });
  await handlers.list({ searchTerm: 'older' });
  assert.equal(calls.length, 4);
});

test('the first page resolves older desktop project members without advancing the recent cursor', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mek-navigation-project-history-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'state.json');
  const host = `local:${resolve(process.env.CODEX_HOME || join(homedir(), '.codex'))}`;
  const assignments = Object.fromEntries([...Array.from({ length: 100 }, (_, i) => `old-${i}`), 'older', 'archived', 'moved', 'projectless']
    .map(id => [id, { projectKind: 'local', projectId: 'desktop-a' }]));
  assignments.removed = { projectKind: 'local', projectId: 'missing-project' };
  await writeFile(file, JSON.stringify({
    'app-server-project-id-by-legacy-project-id-by-host': { [host]: { 'desktop-a': 'native-a' } },
    'app-server-projects-migration-by-host': { [host]: { projectsMigrated: true } },
    'projectless-thread-ids': ['projectless'],
    'thread-project-assignments': assignments,
  }));
  const indexed = new Map([
    ['older', { id: 'older', projectId: null, updatedAt: 1 }],
    ['moved', { id: 'moved', projectId: 'native-b', updatedAt: 2 }],
  ]);
  const calls = [];
  const runtime = { isOwned: () => false, owns: new Map(), request: async (method, params) => {
    if (method === 'project/list') return { data: [{ id: 'native-a', name: 'A' }, { id: 'native-b', name: 'B' }] };
    if (method === 'threadSection/list') return { data: [] };
    assert.equal(method, 'thread/list');
    calls.push(params);
    if (!params.includedThreadIds) return { data: [{ id: 'recent', updatedAt: 3 }], nextCursor: 'recent-next' };
    assert.equal(params.archived, false);
    assert.equal(params.useStateDbOnly, true);
    assert.ok(params.includedThreadIds.length <= 100);
    return { data: params.includedThreadIds.flatMap(id => indexed.has(id) ? [indexed.get(id)] : []),
      readStates: { older: { revision: 'older-read-state' } } };
  } };
  const nav = createNavigation(runtime, { globalStateFile: file });
  const handlers = createHandlers(runtime, new EventHub(), { get: () => ({}) }, null, dir, nav);
  const page = await handlers.list({ limit: 1 });
  assert.equal(page.nextCursor, 'recent-next');
  assert.equal(page.rawCount, 1);
  assert.deepEqual(page.data.map(row => [row.id, row.projectId, row.projectMembership]), [
    ['recent', null, 'unknown'], ['older', 'native-a', 'desktop'], ['moved', 'native-b', 'app-server'],
  ]);
  assert.equal(page.data[1].readState.revision, 'older-read-state');
  assert.deepEqual(buildSessionRows(page.data, { navigation: page.navigation }).map(row => row.label ?? row.thread.id),
    ['项目', 'A', 'older', 'B', 'moved', '最近', 'recent']);
  const requested = calls.flatMap(params => params.includedThreadIds ?? []);
  assert.equal(requested.length, 103);
  assert.ok(!requested.includes('projectless') && !requested.includes('removed'));
  await handlers.list({ cursor: page.nextCursor });
  await handlers.list({ archived: true });
  await handlers.list({ searchTerm: 'older' });
  assert.equal(calls.filter(params => params.includedThreadIds).length, 2);
});
