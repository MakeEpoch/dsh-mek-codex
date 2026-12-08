import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSessionRows } from '../client/helpers.js';
import { EventHub } from '../host/events.js';
import { createHandlers } from '../host/handlers.js';
import { createNavigation } from '../host/navigation.js';
import { createOperationService } from '../host/operation-service.js';
import { StateStore } from '../host/state.js';

const cwd = '/fixture/workspace';
const project = { id: 'project-a', name: 'Workspace', roots: [{ path: cwd }, { path: '/fixture/alternate' }] };
const otherProject = { id: 'project-b', name: 'Other workspace', roots: [{ path: '/fixture/other' }] };
const existing = { id: 'existing', projectId: project.id, cwd, updatedAt: 2 };
const projectless = { id: 'projectless', projectId: null, cwd, updatedAt: 1 };

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'mek-codex-bot-project-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const globalStateFile = join(dir, 'desktop.json');
  await writeFile(globalStateFile, JSON.stringify({ 'projectless-thread-ids': [projectless.id] }));
  const hub = new EventHub();
  const store = new StateStore(dir);
  const approvals = { snapshot: () => [] };
  const starts = [];
  const fixture = {
    listProjects: () => ({ data: [project, otherProject] }),
    indexed: [existing],
  };
  const runtime = {
    owns: new Map(),
    isOwned(id) { return this.owns.has(id); },
    snapshot: () => ({ status: 'connected' }),
    async request(method, params) {
      if (method === 'project/list') return fixture.listProjects(params);
      if (method === 'threadSection/list') return { data: [] };
      if (method === 'thread/start') {
        starts.push(params);
        return { thread: { ...params, id: `new-${starts.length}`, updatedAt: 3 } };
      }
      assert.equal(method, 'thread/list');
      return params.cursor === 'native-page-two' ? { data: [projectless] } : { data: fixture.indexed, nextCursor: 'native-page-two' };
    },
  };
  const navigation = createNavigation(runtime, { globalStateFile });
  const handlers = createHandlers(runtime, hub, store, approvals, dir, navigation);
  const service = createOperationService({ runtime, store, hub, approvals, operations: handlers.operations, handlers });
  return { fixture, starts, handlers, service };
}

test('Bot creation uses the current registered root and keeps its native project through list indexing and refresh', async t => {
  const { fixture, starts, handlers, service } = await setup(t);
  fixture.listProjects = () => ({ data: [otherProject] });
  assert.deepEqual((await handlers.list({})).navigation.projects.map(item => item.id), [otherProject.id]);
  const { lastSeq, streamId } = await handlers.events({ since: 0, timeoutMs: 0 });
  // A project added since the last sidebar request can already receive new chats.
  fixture.listProjects = () => ({ data: [project, otherProject] });
  const created = await service.create({ cwd: `${cwd}/` });
  assert.deepEqual(starts, [{ cwd: `${cwd}/`, ephemeral: false, projectId: project.id }]);
  const notified = (await handlers.events({ since: lastSeq, streamId, timeoutMs: 0 })).events.filter(event => event.method === 'thread/created');
  assert.deepEqual(notified.map(event => event.params.threadId), [created.threadId]);

  const initial = await handlers.list({ limit: 2 });
  assert.equal(initial.rawCount, 1);
  assert.equal(initial.data.find(item => item.id === created.threadId).unlisted, true);
  fixture.indexed = [{ ...starts[0], id: created.threadId, updatedAt: 3 }, existing];
  const refreshed = await handlers.list({ limit: 2 });
  assert.equal(refreshed.rawCount, 2);
  assert.equal(refreshed.data.find(item => item.id === created.threadId).unlisted, undefined);

  for (const page of [initial, refreshed]) {
    assert.equal(page.nextCursor, 'native-page-two');
    assert.deepEqual(page.data.map(item => [item.id, item.projectId, item.projectMembership]), [
      [created.threadId, project.id, 'app-server'], [existing.id, project.id, 'app-server'],
    ]);
    const rows = buildSessionRows(page.data, { navigation: page.navigation });
    assert.deepEqual(rows.map(row => row.label ?? row.thread.id),
      ['项目', project.name, created.threadId, existing.id, otherProject.name]);
  }
  const next = await handlers.list({ limit: 2, cursor: refreshed.nextCursor });
  assert.deepEqual(next.data.map(item => [item.id, item.projectId, item.projectMembership]), [[projectless.id, null, 'projectless']]);
  assert.equal(next.nextCursor, null);
});

test('Bot leaves unknown, nested, shared or unavailable roots unassigned and Web creation keeps its choices', async t => {
  const { fixture, starts, handlers, service } = await setup(t);
  await service.create({ cwd: '/fixture/alternate' });
  await service.create({ cwd: `${cwd}/child` });
  await service.create({ cwd: '/fixture/unknown' });
  // One candidate is on the second native project page.
  fixture.listProjects = ({ cursor }) => cursor
    ? { data: [{ ...otherProject, roots: project.roots }] }
    : { data: [project], nextCursor: 'project-page-two' };
  await service.create({ cwd });
  await handlers.start({ cwd });
  await handlers.start({ cwd, projectId: otherProject.id });
  fixture.listProjects = () => { throw new Error('native project list unavailable'); };
  await service.create({ cwd });
  fixture.listProjects = () => ({ data: [project], nextCursor: 'incomplete' });
  await service.create({ cwd });
  assert.deepEqual(starts.map(params => params.projectId), [project.id, undefined, undefined, undefined, undefined, otherProject.id, undefined, undefined]);
});
