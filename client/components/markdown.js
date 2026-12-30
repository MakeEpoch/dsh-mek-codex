import React, { useContext, useMemo } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileContext } from '../file-context.js';
import { IMAGE_MIME_TYPES, parseFileLink } from '../../shared/file-links.js';
import { basename } from '../helpers.js';
const h = React.createElement;
export function Markdown({ text, deferImages = false }) {
  const files = useContext(FileContext);
  const components = useMemo(() => ({
      a: props => {
        const local = files.openFile && parseFileLink(props.href);
        const target = { href: props.href, baseDirectory: files.baseDirectory };
        const href = local && files.fileUrl ? files.fileUrl(target) : props.href;
        const name = local ? basename(local.path) : '';
        const image = files.openImage && files.fileUrl && Object.hasOwn(IMAGE_MIME_TYPES, name.slice(name.lastIndexOf('.')).toLowerCase());
        return h('a', { href, target: local ? undefined : '_blank', rel: 'noreferrer noopener', onClick: local ? event => {
          event.preventDefault();
          if (image) files.openImage({ src: href, label: name, download: files.fileUrl({ ...target, download: '1' }) }, event.currentTarget);
          else files.openFile(target, event.currentTarget);
        } : undefined }, props.children);
      },
      img: props => {
        const local = parseFileLink(props.src);
        const target = { href: props.src, baseDirectory: files.baseDirectory };
        const src = local ? files.fileUrl?.(target) : props.src;
        const label = props.alt || (local && basename(local.path)) || '图片';
        const preview = src && files.openImage ? event => {
          event.preventDefault();
          event.stopPropagation();
          files.openImage({ src, label, download: local ? files.fileUrl({ ...target, download: '1' }) : undefined }, event.currentTarget);
        } : undefined;
        if (deferImages) return preview
          ? h('button', { type: 'button', className: 'cp-link', onClick: preview }, `查看图片 · ${label}`)
          : src ? h('a', { href: src, target: '_blank', rel: 'noopener noreferrer' }, `查看图片 · ${label}`) : label;
        return h('img', { src, alt: props.alt || '', loading: 'lazy', referrerPolicy: 'no-referrer',
          ...(preview && { role: 'button', tabIndex: 0, 'aria-label': `预览 ${label}`, onClick: preview,
            onKeyDown: event => { if (event.key === 'Enter' || event.key === ' ') preview(event); } }) });
      },
    }), [deferImages, files.openFile, files.openImage, files.fileUrl, files.baseDirectory]);
  return h('div', { className: 'cp-markdown' }, h(ReactMarkdown, {
    remarkPlugins: [remarkGfm], skipHtml: true, components,
    urlTransform: url => files.openFile && parseFileLink(url) ? url : defaultUrlTransform(url),
  }, typeof text === 'string' ? text : ''));
}
