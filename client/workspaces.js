import React, { useEffect, useState } from 'react';
import { Dialog } from './components/dialog.js';
const h = React.createElement;

export function Workspaces({ client, onClose, onUse }) {
  const [items, setItems] = useState([]);
  const [review, setReview] = useState(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () =>
    client
      .call('workspace.list')
      .then(setItems)
      .catch((err) => setMessage(err.message));
  useEffect(() => {
    void load();
  }, [client]);
  async function inspect(id) {
    setBusy(true);
    setMessage('');
    setReview(null);
    try {
      setReview(await client.call('workspace.inspect', { id }));
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function merge() {
    const { id, base, tip, target } = review;
    if (!window.confirm('快进合并到 ' + target + ' 并移除这个临时工作空间？')) return;
    setBusy(true);
    try {
      await client.call('workspace.mutate', { action: 'merge', id, base, tip });
      setMessage('已合并并清理临时工作空间');
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
      setReview(null);
      void load();
    }
  }
  const blocked = review && (review.occupied || review.local || review.parentChanges);
  return h(
    Dialog,
    { title: '独立工作空间', onClose },
    h('p', { className: 'cp-dialog-hint' }, '新建聊天时选择独立 Worktree。这里仅管理本插件创建的工作空间。'),
    message && h('p', { role: 'status' }, message),
    h(
      'div',
      { className: 'cp-agent-list' },
      !items.length && '暂无独立工作空间',
      ...items.map((item) =>
        h(
          'div',
          { key: item.id },
          h('strong', null, item.target, ' · ', item.name.slice(0, 12)),
          h('p', { style: { overflowWrap: 'anywhere' } }, item.path),
          h('button', { className: 'cp-btn', disabled: busy, onClick: () => inspect(item.id) }, '查看差异'),
          h('button', { className: 'cp-btn', disabled: busy, onClick: () => onUse(item.path) }, '新聊天'),
        ),
      ),
      review &&
        h(
          'div',
          null,
          h('p', null, review.name, ' → ', review.target),
          h('pre', { style: { overflow: 'auto', maxHeight: '32vh' } }, review.changes || '没有文件差异'),
          blocked &&
            h(
              'pre',
              { style: { whiteSpace: 'pre-wrap' } },
              review.occupied
                ? '仍有活动会话或未核实的任务'
                : '先处理未提交或忽略的文件：\n' + [review.local, review.parentChanges].join('\n'),
            ),
          h(
            'button',
            { className: 'cp-btn primary', disabled: busy || Boolean(blocked), onClick: merge },
            '快进合并并清理',
          ),
        ),
    ),
  );
}
