import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyPinnedThread, createThreadPin, localPinnedIds } from '../host/thread-pin.js';

function fixture({ currentSection = null, sections = [], legacy = false } = {}) {
  const threads = { first: { id: 'first', section: currentSection }, second: { id: 'second', section: null } };
  const calls = [];
  const store = {
    data: { threads: Object.create(null) },
    get(id) { return this.data.threads[id] ?? {}; },
    set(id, patch) { this.data.threads[id] = { ...this.get(id), ...patch }; },
  };
  const runtime = { async request(method, params) {
    calls.push([method, params]);
    if (method === 'thread/read') return { thread: threads[params.threadId] };
    if (method === 'threadSection/list') return { data: sections };
    if (method === 'threadSection/create') {
      const section = { id: 'native-pins', name: params.name };
      sections.push(section);
      return { section };
    }
    if (method === 'thread/section/move') {
      threads[params.threadId].section = sections.find(section => section.id === params.sectionId) ?? null;
      return {};
    }
    throw new Error(method);
  } };
  let invalidations = 0;
  const membership = thread => ({
    projectId: 'project',
    pinned: legacy || thread.section?.name === 'Pinned',
    section: thread.section?.name === 'Pinned' ? null : thread.section,
  });
  const navigation = {
    async snapshot() { return { classify: membership }; },
    invalidate() { invalidations += 1; },
  };
  return { pin: createThreadPin({ runtime, navigation, store }), store, calls, threads, runtime, membership,
    invalidations: () => invalidations };
}

test('conversation pins use the native section and return to their original custom section', async () => {
  const custom = { id: 'work', name: 'Work' };
  const pinned = { id: 'native-pins', name: 'Pinned' };
  const f = fixture({ currentSection: custom, sections: [custom, pinned], legacy: true });
  assert.deepEqual(await f.pin({ threadId: 'first', pinned: false }), { threadId: 'first', pinned: false, source: 'panel' });
  assert.deepEqual(await f.pin({ threadId: 'first', pinned: true }), { threadId: 'first', pinned: true, source: 'native' });
  assert.deepEqual(f.threads.first.section, pinned);
  assert.deepEqual(classifyPinnedThread(f.threads.first, f.membership(f.threads.first), f.store), { projectId: 'project', pinned: true, section: null });
  assert.deepEqual(await f.pin({ threadId: 'first', pinned: false }), { threadId: 'first', pinned: false, source: 'native' });
  assert.deepEqual(f.threads.first.section, custom);
  assert.deepEqual(classifyPinnedThread(f.threads.first, f.membership(f.threads.first), f.store), { projectId: 'project', pinned: false, section: custom });
  assert.equal(f.invalidations(), 2);
});

test('concurrent pins share first-time native section creation', async () => {
  const f = fixture();
  await Promise.all([f.pin({ threadId: 'first', pinned: true }), f.pin({ threadId: 'second', pinned: true })]);
  assert.equal(f.calls.filter(([method]) => method === 'threadSection/create').length, 1);
  assert.equal(f.threads.first.section.id, f.threads.second.section.id);
});

test('servers without the experimental section API retain local pins and can remove them', async () => {
  const f = fixture();
  const request = f.runtime.request;
  f.runtime.request = (method, args) => {
    if (method === 'threadSection/list') throw Object.assign(new Error('Unknown method'), { code: -32601 });
    return request(method, args);
  };
  assert.deepEqual(await f.pin({ threadId: 'first', pinned: true }), { threadId: 'first', pinned: true, source: 'panel' });
  assert.deepEqual(localPinnedIds(f.store), ['first']);
  assert.equal(classifyPinnedThread(f.threads.first, f.membership(f.threads.first), f.store).pinned, true);
  await f.pin({ threadId: 'first', pinned: false });
  assert.deepEqual(localPinnedIds(f.store), []);
  assert.equal(classifyPinnedThread(f.threads.first, f.membership(f.threads.first), f.store).pinned, false);
});

test('an uncertain move is surfaced and is not recorded as a local pin', async () => {
  const f = fixture({ sections: [{ id: 'native-pins', name: 'Pinned' }] });
  const request = f.runtime.request;
  f.runtime.request = (method, args) => {
    if (method === 'thread/section/move') throw new Error('timed out');
    return request(method, args);
  };
  await assert.rejects(f.pin({ threadId: 'first', pinned: true }), /timed out/);
  assert.deepEqual(localPinnedIds(f.store), []);
});
