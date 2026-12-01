import React, { useContext, useState } from 'react';
import { FileContext } from '../file-context.js';
import { basename } from '../helpers.js';
import { Dialog } from './dialog.js';

const h = React.createElement;

export function ImageAttachment({ path, url, name, onRemove }) {
  const { fileUrl, openImage, baseDirectory } = useContext(FileContext);
  const [failedSource, setFailedSource] = useState(null);
  const label = name || (path && basename(path).replace(/^\d+-[\da-f-]{36}-/i, '')) || '图片';
  const local = path && fileUrl ? { href: path.split('/').map(encodeURIComponent).join('/'), baseDirectory } : null;
  const inline = typeof url === 'string' && /^(?:https:\/\/|data:image\/(?:png|jpeg|gif|webp|avif|bmp);base64,)/i.test(url) ? url : undefined;
  const src = local ? fileUrl(local) : inline;
  const picture = src && src !== failedSource
    ? h('img', { src, alt: label, loading: onRemove ? 'eager' : 'lazy', referrerPolicy: 'no-referrer', onError: () => setFailedSource(src) })
    : h('span', { className: 'cp-attachment-fallback' }, label);
  return h('div', { className: 'cp-image-attachment' },
    src && openImage ? h('button', { type: 'button', className: 'cp-image-thumb', title: label, 'aria-label': `预览 ${label}`,
      onClick: event => openImage({ src, label, download: local ? fileUrl({ ...local, download: '1' }) : undefined }, event.currentTarget) }, picture)
      : h('div', { className: 'cp-image-thumb', title: label }, picture),
    onRemove ? h('button', { type: 'button', className: 'cp-attachment-remove', 'aria-label': `移除 ${label}`, onClick: onRemove }, '×') : null);
}

export function ImagePreview({ target, onClose }) {
  const [failed, setFailed] = useState(false);
  return h(Dialog, { title: target.label, className: 'cp-image-dialog', onClose, returnFocusTo: target.trigger },
    h('div', { className: 'cp-image-dialog-body' }, failed
      ? h('p', { className: 'cp-file-message', role: 'alert' }, '图片无法显示')
      : h('img', { src: target.src, alt: target.label, referrerPolicy: 'no-referrer', onError: () => setFailed(true) })),
    target.download ? h('div', { className: 'cp-dialog-actions' }, h('a', { className: 'cp-btn', href: target.download, download: true }, '下载')) : null);
}
