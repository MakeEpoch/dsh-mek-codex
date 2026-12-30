import React, { useEffect, useRef, useState } from 'react';
import { ImageAttachment } from './image-attachment.js';

const h = React.createElement;

export function DeferredItemBody({ expanded, loadDetail, turnId, item, afterItemId }) {
  const key = JSON.stringify([turnId, item.id, item.status]);
  const [entry, setEntry] = useState(null);
  const [retry, setRetry] = useState(0);
  const [offset, setOffset] = useState(0);
  const resolved = useRef(null);
  const page = entry?.key === key ? entry : null;

  useEffect(() => {
    if (!expanded || !loadDetail || !item.id || !turnId) return;
    const start = resolved.current?.key === key ? offset : 0;
    if (resolved.current?.key === key && resolved.current.offset === start && resolved.current.retry === retry && resolved.current.data) return;
    const request = new AbortController();
    const previous = resolved.current?.key === key && start ? resolved.current.data : null;
    setEntry({ key, data: previous, loading: true });
    void loadDetail({ turnId, itemId: item.id, afterItemId, offset: start }, request.signal).then(part => {
      if (request.signal.aborted) return;
      const data = previous ? { ...previous, text: previous.text + part.text, nextOffset: part.nextOffset } : part;
      resolved.current = { key, offset: start, retry, data };
      if (offset !== start) setOffset(start);
      setEntry({ key, data });
    }).catch(error => {
      if (!request.signal.aborted) setEntry({ key, data: previous, error: error.message || '事件详情加载失败' });
    });
    return () => request.abort();
  }, [expanded, loadDetail, turnId, item.id, afterItemId, key, offset, retry]);

  if (!expanded) return null;
  const data = page?.data;
  return h('div', { className: 'cp-event-details' },
    data?.images?.length ? h('div', { className: 'cp-attachments' }, data.images.map((image, index) => h(ImageAttachment, { key: index, path: image.path, url: image.url }))) : null,
    data?.imagesOmitted ? h('p', null, '部分图片没有可用的预览来源或超出预览大小。') : null,
    data?.text ? h('pre', null, data.text) : null,
    page?.loading ? h('p', { role: 'status' }, '正在加载详情…') : null,
    page?.error ? h('div', null, h('span', { role: 'alert' }, page.error),
      h('button', { className: 'cp-link', onClick: () => setRetry(value => value + 1) }, '重试详情')) : null,
    data && !page.loading && !page.error && item.status === 'inProgress' && !offset
      ? h('button', { className: 'cp-link', onClick: () => setRetry(value => value + 1) }, '刷新详情') : null,
    data && !page.loading && !page.error && data.nextOffset != null
      ? h('button', { className: 'cp-link', onClick: () => setOffset(data.nextOffset) }, '加载更多输出') : null,
    data && !page.loading && !page.error && !data.text && !data.images?.length && !data.imagesOmitted
      ? h('p', null, '没有可显示的详情') : null);
}
