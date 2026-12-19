import React, { useState } from 'react';
import { planMerge } from '../../shared/projects.js';
import { Dialog } from './dialog.js';

const h = React.createElement;

export function MergeProject({ client, projects, project, trigger, onClose, onChanged, onNotice }) {
  // Freeze the preview: never silently switch the destination after an SSE update.
  const [snapshot] = useState(projects.state);
  const [targetId, setTargetId] = useState('');
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const source = snapshot.projects.find((p) => p.id === project.projectId);
  const choices = snapshot.projects.filter((p) => p !== source);
  const target = choices.find((p) => p.id === targetId);
  const stale = source?.version !== project.version || projects.state.revision !== snapshot.revision;
  const preview = source && target && planMerge(snapshot, source, target);
  const error = stale ? '项目或聊天归属已变化，请重新打开合并窗口。' : preview?.error || feedback;
  const close = () => { if (!pending) onClose(); };

  async function submit(event) {
    event.preventDefault();
    if (pending || stale || !preview || preview.error) return;
    setPending(true);
    setFeedback('');
    try {
      projects.apply(await client.call('project.merge', {
        projectId: source.id, targetId, revision: snapshot.revision,
      }));
      onChanged();
      onNotice('已将「' + source.name + '」合并到「' + target.name + '」');
      onClose();
    } catch (err) {
      setFeedback(err.message || '项目合并失败');
      projects.refresh();
    } finally {
      setPending(false);
    }
  }

  return h(Dialog, { title: '合并项目', className: 'cp-project-dialog', onClose: close, returnFocusTo: trigger },
    h('form', { onSubmit: submit },
      h('label', null, '将「' + project.label + '」合并到',
        h('select', { className: 'cp-select', required: true, disabled: pending || stale, value: targetId,
          onChange: (e) => { setTargetId(e.target.value); setFeedback(''); } },
          h('option', { value: '', disabled: true }, '选择保留的项目'),
          choices.map((p) => h('option', { key: p.id, value: p.id }, p.name + ' · ' + p.roots[0])))),
      preview?.roots && h(React.Fragment, null,
        h('label', null, '合并后的工作目录（' + preview.roots.length + '）',
          h('textarea', { className: 'cp-search', readOnly: true, rows: Math.min(6, preview.roots.length),
            value: preview.roots.join('\n') })),
        h('p', { className: 'cp-dialog-hint' },
          '保留「' + target.name + '」的名称、默认目录、分区和置顶设置。' +
          '转入 ' + preview.moved + ' 个已指定归属的聊天，其他聊天按合并后的目录自动归类。')),
      h('p', { className: 'cp-dialog-hint' },
        '确认后将移除「' + project.label + '」的 MEK 分组，无法一键撤销。不会移动文件、删除聊天或修改 Agent 原项目。'),
      error && h('p', { role: 'alert', className: 'cp-dialog-hint' }, error),
      h('div', { className: 'cp-dialog-actions' },
        h('button', { type: 'button', className: 'cp-btn', disabled: pending, onClick: close }, '取消'),
        h('button', { type: 'submit', className: 'cp-btn primary', disabled: pending || stale || !preview?.roots },
          pending ? '合并中…' : '确认合并'))));
}
