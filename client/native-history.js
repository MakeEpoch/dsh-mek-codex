import React, { useState } from 'react';
const h = React.createElement;

export function NativeHistory({ client, agentId, cwd, onSelect }) {
  const [page, setPage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function read(key, cursor) {
    setBusy(true);
    setError('');
    try {
      if (key) {
        const result = await client.call('agents.import', { agentId, key });
        await onSelect(result.threadId);
      } else {
        const data = await client.call('agents.discover', { agentId, cwd, cursor });
        setPage(data);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return h(
    'div',
    { className: 'cp-agent-list' },
    h(
      'button',
      { type: 'button', className: 'cp-link', disabled: busy || !cwd.startsWith('/'), onClick: () => read() },
      busy ? '正在读取…' : '查找此目录的原生会话',
    ),
    error && h('small', { role: 'alert' }, error),
    page && h('small', null, page.rows.length ? '选择要接入的历史。请先停止原客户端中的任务。' : '没有找到原生会话。'),
    ...(page?.rows ?? []).map((row) =>
      h(
        'button',
        {
          type: 'button',
          key: row.key,
          className: 'cp-btn',
          disabled: busy,
          style: {
            display: 'block',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            textAlign: 'left',
          },
          title: row.title,
          onClick: () => read(row.key),
        },
        row.known ? '打开 · ' : '接入 · ',
        row.title,
      ),
    ),
    page?.cursor &&
      h(
        'button',
        { type: 'button', disabled: busy, className: 'cp-link', onClick: () => read(null, page.cursor) },
        '下一页',
      ),
  );
}
