import assert from 'node:assert/strict';
import test from 'node:test';
import { createItemDetails } from '../host/item-details.js';

test('one expanded item loads by its turn and item anchor with bounded output pages', async () => {
  const calls = [];
  const output = 'x'.repeat(90_000) + '\nTail';
  const item = { id: 'command', type: 'commandExecution', command: 'echo demo', aggregatedOutput: output };
  const observer = { async request(method, params) {
    calls.push({ method, params });
    return { data: [{ turnId: 't1', item }], nextCursor: null };
  } };
  const runtime = { isOwned: () => false, request: () => assert.fail('the loaded shared thread owns the detail') };
  const detail = createItemDetails(runtime, observer);
  const params = { threadId: 'thread', turnId: 't1', itemId: 'command', afterItemId: 'previous', source: 'shared' };
  const first = await detail(params);
  assert.deepEqual(calls, [{ method: 'thread/items/list', params: {
    threadId: 'thread', turnId: 't1', sortDirection: 'asc', cursor: { type: 'item', itemId: 'previous' }, limit: 1,
  } }]);
  assert.equal(first.text.length, 64 * 1024);
  assert.equal(first.nextOffset, first.text.length);
  const tail = await detail({ ...params, offset: first.nextOffset });
  assert.equal(first.text + tail.text, 'echo demo\n' + output);
  assert.equal(tail.nextOffset, null);
  await assert.rejects(detail({ ...params, offset: -1 }), { code: 'bad-request' });
});

test('detail reads never return an item from a different turn and support older app-servers', async () => {
  const item = { id: 'image', type: 'userMessage', content: [{ type: 'text', text: 'Original message' }, { type: 'localImage', path: '/example/image.png' }] };
  const calls = [];
  const runtime = {
    isOwned: () => false,
    async request(method) {
      calls.push(method);
      if (method === 'thread/items/list') throw Object.assign(new Error('unknown method'), { code: -32601 });
      return { data: [{ id: 'other', items: [item] }, { id: 'target', items: [item] }] };
    },
  };
  const detail = createItemDetails(runtime);
  const payload = { threadId: 'thread', turnId: 'target', itemId: 'image' };
  assert.deepEqual((await detail(payload)).images, [{ path: '/example/image.png' }]);
  assert.deepEqual(calls, ['thread/items/list', 'thread/turns/list']);
  await assert.rejects(detail({ ...payload, turnId: 'missing' }), { code: 'item-unavailable' });
});
