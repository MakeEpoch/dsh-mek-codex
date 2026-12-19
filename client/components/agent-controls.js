import React, { useRef, useState } from 'react';
import { useVoiceInput } from '../hooks/use-voice-input.js';
import { Icon } from './icon.js';
import { ImageAttachment } from './image-attachment.js';

const h = React.createElement;
const labels = { model: '模型', mode: '模式', thought_level: '思考', speed: '速度' };
const modes = {
  default: '默认',
  plan: '计划',
  build: '构建',
  auto: '自动',
  'accept-edits': '接受编辑',
  autoEdit: '自动编辑',
  acceptEdits: '接受编辑',
};
const levels = {
  off: '关闭',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最高',
  default: '默认',
};

function Option({ item, disabled, change }) {
  const label = labels[item.category] || item.name;
  const current = item.options.find((v) => v.value === item.current);
  const names = item.category === 'mode' ? modes : item.category === 'thought_level' ? levels : {};
  const display = (v) => (Object.hasOwn(names, v.value) ? names[v.value] : v.name);
  return h(
    'label',
    { className: 'cp-agent-choice', title: current?.description || current?.name || label },
    h('span', null, label),
    h(
      'select',
      {
        'aria-label': label,
        value: current ? String(current.value) : '__current',
        disabled: disabled || (item.options.length === 1 && !!current),
        onChange: (e) => {
          const option = item.options.find((v) => String(v.value) === e.target.value);
          if (!option) return;
          if (
            item.category === 'mode' &&
            !['plan', 'default', 'manual', 'build'].includes(option.value) &&
            !window.confirm(
              '切换到「' + display(option) + '」？此模式可能自动执行编辑或命令。\n' + (option.description || ''),
            )
          )
            return;
          change(item.id, option.value);
        },
      },
      !current && h('option', { value: '__current', disabled: true }, item.current || '默认'),
      item.options.map((v) =>
        h('option', { key: String(v.value), value: String(v.value), title: v.description }, display(v)),
      ),
    ),
  );
}

export function AgentComposer({ info, client, draft, save, images, busy, setBusy, setError, run, send, running }) {
  const voice = useVoiceInput({
    client,
    threadId: info.id,
    onText: (text) => save(draft ? draft + '\n' + text : text, images),
  });
  const input = useRef(null);
  const chooser = useRef(null);
  const composing = useRef(false);
  const compositionEnd = useRef(0);
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const commands = info.commands || [];
  const query = draft.startsWith('/') ? draft.slice(1).toLowerCase() : '';
  const matches = open ? commands.filter((c) => c.name.toLowerCase().includes(query)).slice(0, 60) : [];
  function select(command) {
    setOpen(false);
    save('/' + command.name + ' ', images);
    input.current?.focus();
  }
  async function upload(files) {
    if (busy || !files.length || !info.images) return;
    setBusy(true);
    setError('');
    try {
      if (images.length + files.length > 4) throw new Error('每次最多发送 4 张图片');
      const added = [];
      for (const file of files) {
        if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 4194304)
          throw new Error('请选择不超过 4 MiB 的 PNG、JPEG、GIF 或 WebP 图片');
        const dataBase64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        added.push(await client.upload({ name: file.name, dataBase64 }));
      }
      save(draft, [...images, ...added]);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const locked = busy || running || voice.active || info.configuring || !!info.queue?.length;
  const usage = info.usage;
  return h(
    'div',
    { className: 'cp-composer-shell', style: { paddingBottom: 16 } },
    info.queue?.length > 0 &&
      h(
        'details',
        { className: 'cp-agent-queue' },
        h('summary', null, '排队消息 · ' + info.queue.length + (running ? '' : '（已暂停）')),
        info.queueError && h('div', { role: 'alert' }, info.queueError),
        info.queue.map((q) =>
          h(
            'div',
            { key: q.requestId },
            h('span', null, q.text || '图片', q.images.length ? ' · ' + q.images.length + ' 张图片' : ''),
            h(
              'button',
              {
                className: 'cp-link',
                disabled: busy,
                onClick: () => run('update', { action: 'dequeue', value: q.requestId }),
              },
              '撤回',
            ),
          ),
        ),
        !running &&
          h(
            'button',
            {
              className: 'cp-link',
              disabled: busy,
              onClick: () => run('resumeQueue', { requestId: info.queue[0].requestId }),
            },
            '继续队列',
          ),
      ),
    voice.active &&
      h(
        'div',
        { className: 'cp-voice-status' },
        voice.phase === 'recording'
          ? '正在录音 · ' + voice.seconds + ' 秒'
          : voice.phase === 'preparing'
            ? '准备录音…'
            : '正在转写…',
        h('button', { className: 'cp-link', onClick: voice.cancel }, '取消'),
      ),
    voice.error && h('div', { className: 'cp-voice-status', role: 'alert' }, voice.error),
    h(
      'div',
      {
        className: 'cp-composer',
        onDragOver: (e) => {
          if (info.images) e.preventDefault();
        },
        onDrop: (e) => {
          e.preventDefault();
          void upload([...e.dataTransfer.files]);
        },
      },
      matches.length > 0 &&
        h(
          'div',
          { className: 'cp-agent-slash', role: 'listbox', 'aria-label': '斜杠命令' },
          matches.map((c, i) =>
            h(
              'button',
              { key: c.name + i, role: 'option', 'aria-selected': i === index, onClick: () => select(c) },
              h('strong', null, '/' + c.name),
              h('small', null, c.description),
            ),
          ),
        ),
      images.length > 0 &&
        h(
          'div',
          { className: 'cp-attachments cp-draft-attachments' },
          images.map((image) =>
            h(ImageAttachment, {
              key: image.path,
              ...image,
              onRemove: busy
                ? null
                : () =>
                    save(
                      draft,
                      images.filter((v) => v !== image),
                    ),
            }),
          ),
        ),
      h('textarea', {
        ref: input,
        value: draft,
        disabled: busy,
        rows: 3,
        maxLength: 32000,
        'aria-label': '输入消息',
        placeholder: running ? '任务运行中，可排队发送下一条…' : commands.length ? '描述任务，输入 / 选择命令' : '描述任务…',
        onChange: (e) => {
          const text = e.target.value;
          save(text, images);
          setOpen(text.startsWith('/') && !text.includes('\n'));
          setIndex(0);
        },
        onPaste: (e) => {
          const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
          if (info.images && files.length) {
            e.preventDefault();
            void upload(files);
          }
        },
        onCompositionStart: () => {
          composing.current = true;
        },
        onCompositionEnd: () => {
          composing.current = false;
          compositionEnd.current = Date.now();
        },
        onKeyDown: (e) => {
          if (
            composing.current ||
            Date.now() - compositionEnd.current < 80 ||
            e.nativeEvent.isComposing ||
            e.keyCode === 229
          )
            return;
          if (matches.length) {
            if (e.key === 'Escape') {
              e.preventDefault();
              setOpen(false);
              return;
            }
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const next = (index + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
              setIndex(next);
              input.current.parentElement
                .querySelectorAll('[role=option]')
                [next]?.scrollIntoView({ block: 'nearest' });
              return;
            }
            if ((e.key === 'Tab' || e.key === 'Enter') && !e.shiftKey) {
              e.preventDefault();
              select(matches[index] || matches[0]);
              return;
            }
          }
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (!locked) void send();
          }
        },
      }),
      h(
        'div',
        { className: 'cp-agent-options' },
        info.images &&
          h(
            React.Fragment,
            null,
            h('input', {
              type: 'file',
              ref: chooser,
              hidden: true,
              multiple: true,
              accept: 'image/png,image/jpeg,image/gif,image/webp',
              onChange: (e) => {
                void upload([...e.target.files]);
                e.target.value = '';
              },
            }),
            h(
              'button',
              {
                className: 'cp-icon-btn',
                'aria-label': '添加图片',
                title: '添加图片，也可粘贴或拖入',
                disabled: busy,
                onClick: () => chooser.current.click(),
              },
              h(Icon, { name: 'plus' }),
            ),
          ),
        commands.length > 0 &&
          h(
            'button',
            {
              className: 'cp-icon-btn',
              'aria-label': '斜杠命令',
              title: '斜杠命令',
              disabled: busy,
              onClick: () => {
                setOpen(!open);
                setIndex(0);
                input.current.focus();
              },
            },
            '/',
          ),
        info.controls?.length
          ? info.controls.map((item) =>
              h(Option, {
                key: item.id,
                item,
                disabled: locked,
                change: (configId, value) => run('configure', { configId, value }),
              }),
            )
          : h('small', null, '使用原生配置'),
        h('span', { className: 'cp-spacer' }),
        usage &&
          h(
            'small',
            {
              className: 'cp-context-usage',
              title: '上下文 ' + usage.used.toLocaleString() + ' / ' + usage.size.toLocaleString() + ' tokens',
            },
            '上下文 ' + Math.round((usage.used / usage.size) * 100) + '%',
          ),
        client.speech &&
          h(
            'button',
            {
              className: 'cp-icon-btn',
              disabled: busy || voice.phase === 'preparing' || voice.phase === 'transcribing',
              'aria-label': voice.active ? '完成录音' : '语音输入',
              onClick: voice.active ? voice.finish : voice.start,
            },
            h(Icon, { name: voice.active ? 'check' : 'mic', size: 17 }),
          ),
        running &&
          (draft.trim() || images.length > 0) &&
          h(
            'button',
            { className: 'cp-btn', disabled: busy || voice.active, onClick: () => send(true) },
            '排队发送',
          ),
        running
          ? h(
              'button',
              { className: 'cp-btn', disabled: busy, onClick: () => run('interrupt', { turnId: info.turnId }) },
              '停止',
            )
          : h(
              'button',
              {
                className: 'cp-btn primary',
                disabled: locked || (!draft.trim() && !images.length),
                onClick: () => send(),
              },
              '发送',
            ),
      ),
    ),
  );
}
