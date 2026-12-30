import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { SidebarUsage } from '../client/components/agent-usage.js';
import { createResources } from '../host/resources.js';
import { RESOURCE_INTERVAL_MS, RESOURCES_SNAPSHOT, RESOURCES_TOPIC } from '../shared/resources.js';

test('resource subscribers and compatibility RPC share one sample', () => {
  let samples = 0;
  const resources = createResources({ resourcePids() { samples++; return []; } });
  const snapshots = [];
  const output = { snapshot: (event, data) => snapshots.push({ event, data }) };
  const first = new AbortController();
  assert.equal(samples, 0);
  const detach = resources.follow(output, { signal: first.signal });
  const detachSecond = resources.follow(output);
  try {
    assert.equal(samples, 1);
    assert.equal(snapshots.length, 2);
    assert.equal(snapshots[0].event, RESOURCES_SNAPSHOT);
    assert.equal(snapshots[0].data.dsh.cpu, 0);
    assert.equal(snapshots[0].data, snapshots[1].data);
    assert.equal(resources.read(), snapshots[0].data);
    assert.equal(samples, 1);
  } finally {
    first.abort();
    detach();
    detachSecond();
  }
});

test('the sidebar stops resource polling with shared events and releases the subscription on hide', async t => {
  const dom = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.querySelector('#root'));
  t.after(async () => { await act(async () => root.unmount()); dom.window.close(); });
  t.mock.timers.enable({ apis: ['setInterval'] });

  const calls = [];
  const sample = { dsh: { memory: 1024 ** 3, cpu: 12.4 }, agent: { memory: 0, cpu: 0 }, sampledAt: 1 };
  const client = { call: async (method, _payload, signal) => { calls.push([method, signal]); return sample; } };
  const base = { client, catalog: [], connected: true };
  const render = sharedEvents => root.render(React.createElement(SidebarUsage, { ...base, sharedEvents }));
  await act(async () => render(undefined));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'system.resources');

  const subscriptions = new Set();
  const shared = { subscribe(topic, receive) {
    assert.equal(topic, RESOURCES_TOPIC);
    subscriptions.add(receive);
    return () => subscriptions.delete(receive);
  } };
  await act(async () => render(shared));
  assert.equal(calls[0][1].aborted, true);
  const [receive] = subscriptions;
  await act(async () => receive(RESOURCES_SNAPSHOT, sample));
  assert.match(document.querySelector('.cp-resource-strip').textContent, /DSH 1\.0G · 12%/);
  await act(async () => t.mock.timers.tick(RESOURCE_INTERVAL_MS * 2 + 1));
  assert.equal(calls.length, 1);

  await act(async () => receive('lost'));
  assert.match(document.querySelector('.cp-resource-strip').textContent, /DSH – · –/);
  await act(async () => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new window.Event('visibilitychange'));
  });
  assert.equal(subscriptions.size, 0);
  await act(async () => {
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new window.Event('visibilitychange'));
  });
  assert.equal(subscriptions.size, 1);
  await act(async () => root.render(null));
  assert.equal(subscriptions.size, 0);
});
