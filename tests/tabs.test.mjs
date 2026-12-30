import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { ChatTabs, useOpenChatTabs } from '../client/components/desk.js';

test('closing the current running tab survives the keyed chat unmount and leaves the task alone', async t => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: dom.window.localStorage });
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.querySelector('#root'));
  t.after(async () => {
    await act(async () => root.unmount());
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
    dom.window.close();
  });

  const active = { id: 'running', title: 'Running chat', state: '运行中' };
  const next = { id: 'next', title: 'Next chat' };
  const tasks = [active, next];
  const key = 'dsh-mek-codex.open-tabs';
  globalThis.localStorage.setItem(key, JSON.stringify(tasks.map(row => row.id)));
  function Frame() {
    const [selectedId, select] = React.useState(active.id);
    const [ids, setIds] = useOpenChatTabs(selectedId);
    return React.createElement('section', { key: selectedId, 'data-selected': selectedId },
      React.createElement(ChatTabs, { tasks, selectedId, select, drafts: {}, ids,
        onCloseTab: id => setIds(previous => previous.filter(key => key !== id)) }));
  }
  await act(async () => root.render(React.createElement(Frame)));
  await act(async () => document.querySelector('[aria-label="关闭标签 · Running chat"]').click());
  assert.equal(document.querySelector('section').dataset.selected, next.id);
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem(key)), [next.id]);
  assert.equal(document.querySelector('[aria-label="关闭标签 · Running chat"]'), null);
  await act(async () => document.querySelector('[aria-label="关闭标签 · Next chat"]').click());
  assert.deepEqual(JSON.parse(globalThis.localStorage.getItem(key)), []);
  assert.equal(active.state, '运行中');
});
