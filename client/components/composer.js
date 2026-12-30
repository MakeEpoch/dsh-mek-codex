import React, { useRef } from 'react';
import { Icon } from './icon.js';
import { ApprovalMenu, ComposerMenu, ModelMenu } from './composer-menu.js';
import { useVoiceInput } from '../hooks/use-voice-input.js';
import { ImageAttachment } from './image-attachment.js';
const h = React.createElement;
function queueId(item) {
  return item?.id ?? item?.queuedSubmissionId ?? item?.requestId ?? item?.clientUserMessageId;
}
function queueText(item) {
  const text = item?.text ?? item?.input?.find(part => part?.type === 'text')?.text;
  const images = item?.images?.length ?? item?.input?.filter(part => part?.type === 'localImage').length ?? 0;
  return `${text || (images ? '图片' : '待发送消息')}${images ? ` · ${images} 张图片` : ''}`;
}
export function Composer({ client, threadId, draft, setDraft, attachments, setAttachments, busy, running, blocked, settingsDisabled, mode, serviceTier, modelLabel, modelId, models, effort, reviewer, reviewerOverride, approvalBlocked, queue = [], onSend, onSteer, onQueue, onQueueRemove, onInterrupt, onFiles, onApplySettings }) {
  const file = useRef(null);
  const hasContent = Boolean(draft.trim() || attachments.length);
  const voice = useVoiceInput({ client, threadId, onText: text => setDraft(previous => previous ? `${previous}${/\s$/.test(previous) ? '' : '\n'}${text}` : text) });
  return h('div', { className: 'cp-composer-shell' },
    queue.length > 0 && h('div', { className: 'cp-composer-queue', 'aria-label': '排队消息' },
      h('div', { className: 'cp-composer-queue-heading' }, '排队消息 · ' + queue.length),
      queue.map(item => h('div', { className: 'cp-composer-queue-row', key: queueId(item) },
        h('span', null, queueText(item)),
        h('button', { className: 'cp-link', disabled: busy, onClick: () => onQueueRemove?.(queueId(item)) }, '删除')))),
    h('div', { className: 'cp-composer', onDragOver: event => {
      if (event.dataTransfer.types.includes('Files')) event.preventDefault();
    }, onDrop: event => {
      const files = [...event.dataTransfer.files];
      if (!files.length) return;
      event.preventDefault();
      const images = files.filter(item => item.type.startsWith('image/'));
      if (!busy && images.length) void onFiles(images);
    } },
      voice.active ? h('div', { className: 'cp-voice-status', role: 'status' }, h('span', null, voice.phase === 'preparing' ? '正在连接 DSH 语音服务…' : voice.phase === 'recording' ? `正在录音 · ${voice.seconds} 秒` : '正在转写…'),
        h('button', { className: 'cp-link', onClick: voice.cancel }, '取消'), voice.phase === 'recording' ? h('button', { className: 'cp-btn', onClick: voice.finish }, '完成录音') : null) : null,
      voice.error ? h('div', { className: 'cp-voice-status cp-voice-error', role: 'alert' }, h('span', null, voice.error), client?.openVoiceSettings ? h('button', { className: 'cp-link', onClick: () => client.openVoiceSettings() }, '语音设置') : null) : null,
      attachments.length ? h('div', { className: 'cp-attachments cp-draft-attachments' }, attachments.map(image => h(ImageAttachment, { key: image.path, ...image,
        onRemove: () => setAttachments(previous => previous.filter(item => item.path !== image.path)) }))) : null,
      h('textarea', {
        value: draft, 'aria-label': '消息', placeholder: running ? '补充当前任务，Ctrl+Enter 排队下一条…' : '描述任务，Ctrl+Enter 排队…',
        onChange: event => setDraft(event.target.value),
        onPaste: event => {
          const images = [...(event.clipboardData?.files ?? [])].filter(item => item.type.startsWith('image/'));
          if (images.length && !busy) { if (!event.clipboardData.getData('text/plain')) event.preventDefault(); void onFiles(images); }
        },
        onKeyDown: event => {
          const { isComposing, keyCode } = event.nativeEvent;
          // Safari can end composition before keydown but still reports IME key code 229.
          if (event.key !== 'Enter' || event.shiftKey || isComposing || keyCode === 229) return;
          event.preventDefault();
          if (busy || voice.active || !hasContent) return;
          if (event.ctrlKey || event.metaKey) void onQueue?.();
          else if (running) void onSteer(); else if (!blocked) void onSend();
        },
      }),
      h('div', { className: 'cp-composer-row' },
        h('input', { ref: file, type: 'file', accept: 'image/*', multiple: true, tabIndex: -1, hidden: true, onChange: event => { void onFiles([...event.target.files]); event.target.value = ''; } }),
        h(ComposerMenu, { label: '添加内容', align: 'left', disabled: busy, trigger: h(Icon, { name: 'plus', size: 21 }) }, close => h(React.Fragment, null,
          h('button', { role: 'menuitem', onClick: () => { close(); file.current?.click(); } }, h(Icon, { name: 'folder', size: 16 }), '添加图片'),
          h('button', { role: 'menuitem', disabled: busy || settingsDisabled || running, onClick: async () => {
            if (await onApplySettings?.({ mode: mode === 'plan' ? 'default' : 'plan' }) !== false) close();
          } }, h(Icon, { name: 'sections', size: 16 }), mode === 'plan' ? '退出计划模式' : '计划模式'),
          h('span', { className: 'cp-composer-menu-note' }, 'Ctrl+Enter 排队发送'))),
        h(ApprovalMenu, { reviewer, reviewerOverride, running, disabled: busy || settingsDisabled || approvalBlocked, onChange: value => onApplySettings?.({ approvalsReviewer: value }) }),
        h('span', { className: 'cp-spacer' }),
        mode === 'plan' && h('button', {className:'cp-link',disabled:busy || settingsDisabled || running, title:'退出计划模式',onClick:()=>onApplySettings?.({mode:'default'})},'计划 ×'),
        h(ModelMenu, { serviceTier, models, modelId, modelLabel, effort, running, disabled: busy || settingsDisabled, onChange: onApplySettings }),
        h('button', { className: `cp-icon-btn${voice.active ? ' cp-voice-active' : ''}`, onClick: voice.phase === 'recording' ? voice.finish : voice.start, disabled: busy || voice.phase === 'preparing' || voice.phase === 'transcribing', 'aria-label': voice.phase === 'recording' ? '完成录音' : '语音输入', 'aria-pressed': voice.active, title: voice.phase === 'recording' ? '完成录音并转写' : '使用 DSH 语音输入' }, h(Icon, { name: voice.phase === 'recording' ? 'check' : 'mic', size: 18 })),
        running && hasContent ? h('button', { className: 'cp-icon-btn', onClick: onSteer, disabled: busy || voice.active, 'aria-label': '发送补充', title: '发送补充' }, h(Icon, { name: 'arrow', size: 19 })) : null,
        running ? h('button', { className: 'cp-send', onClick: onInterrupt, disabled: busy, 'aria-label': '中断', title: '中断当前执行' }, h(Icon, { name: 'stop', size: 17 }))
          : h('button', { className: 'cp-send', onClick: onSend, disabled: busy || voice.active || blocked || !hasContent, 'aria-label': '发送', title: '发送' }, h(Icon, { name: 'arrow', size: 20 })))),
  );
}
