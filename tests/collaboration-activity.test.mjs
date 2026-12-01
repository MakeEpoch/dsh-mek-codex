import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { CollaborationActivity, isCollaborationItem } from '../client/components/collaboration-activity.js';

function documentFor(items, agentItems = items) {
  return new JSDOM(renderToStaticMarkup(React.createElement(CollaborationActivity, { items, agentItems }))).window.document;
}

const native = (id, agentThreadId, agentPath, kind) => ({ id, type: 'subAgentActivity', agentThreadId, agentPath, kind });
const legacy = (id, tool, agentsStates = {}, status = 'completed') => ({
  id, type: 'collabAgentToolCall', tool, status, agentsStates, receiverThreadIds: ['thread-alpha'],
});
const rows = doc => [...doc.querySelectorAll('.cp-collaboration-event')];

test('native collaboration renders chronological starts, messages, and completions with stable agent markers', () => {
  const items = [
    native('1', 'thread-alpha', '/root/sidebar_refresh', 'started'),
    native('2', 'thread-beta', '/root/compare_review_turn', 'started'),
    native('3', 'thread-alpha', '/root/sidebar_refresh', 'interacted'),
    native('4', 'thread-beta', '/root/compare_review_turn', 'completed'),
  ];
  const doc = documentFor(items);
  assert.ok(items.every(isCollaborationItem));
  assert.ok(!isCollaborationItem({ type: 'commandExecution' }));
  assert.equal(doc.querySelector('summary').textContent, 'Sidebar refresh 开始工作 · Compare review turn 已完成');
  assert.deepEqual(rows(doc).map(row => row.textContent),
    ['Sidebar refresh 开始工作', 'Compare review turn 开始工作', '已向 Sidebar refresh 发送消息', 'Compare review turn 已完成']);
  const accents = rows(doc).map(row => row.querySelector('.cp-agent-marker').dataset.accent);
  assert.equal(accents[0], accents[2]);
  assert.equal(accents[1], accents[3]);
});

test('compatibility completion depends on agent state and does not duplicate native activity', () => {
  const started = native('spawn', 'thread-alpha', '/root/alpha', 'started');
  const terminal = native('done', 'thread-alpha', '/root/alpha', 'completed');
  const items = [
    started,
    legacy('spawn', 'spawnAgent', { 'thread-alpha': { status: 'running' } }),
    legacy('send', 'sendMessage', { 'thread-alpha': { status: 'running' } }),
    legacy('wait', 'wait'),
    legacy('wait-2', 'wait', { 'thread-alpha': { status: 'completed' } }),
    legacy('wait-3', 'wait', { 'thread-alpha': { status: 'completed' } }),
  ];
  assert.deepEqual(rows(documentFor(items)).map(row => row.textContent),
    ['Alpha 开始工作', '已向 Alpha 发送消息', 'Alpha 已完成']);
  assert.deepEqual(rows(documentFor([...items, terminal])).map(row => row.textContent),
    ['Alpha 开始工作', '已向 Alpha 发送消息', 'Alpha 已完成']);
  assert.deepEqual(rows(documentFor([legacy('send-failed', 'sendMessage', {}, 'failed')], [started])).map(row => row.textContent),
    ['Alpha 的协作操作失败']);
  assert.equal(rows(documentFor([legacy('wait-alone', 'wait')], [started])).length, 0);
});
