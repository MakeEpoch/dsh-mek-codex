import React, { useState } from 'react';
import { MergeProject } from './merge-project.js';
import { Dialog } from './dialog.js';
import { Icon } from './icon.js';
import { AnchoredPopover } from './popover.js';

const h = React.createElement;
const actions = [
  { key: 'edit', name: '编辑项目', icon: 'settings' },
  { key: 'archive', name: '归档聊天', icon: 'archive' },
  { key: 'remove', name: '移除项目', icon: 'close' },
];

export function ProjectActions({ client, project, trigger, projects, sections = [], onClose, onChanged, onNotice }) {
  const [mode, setMode] = useState(null);
  const [name, setName] = useState(project.label);
  const [roots, setRoots] = useState((project.roots ?? []).join('\n'));
  const [group,setGroup]=useState(project.sectionId||'');
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const close = () => { if (!pending) onClose(); };
  const action = actions.find(entry => entry.key === mode);
  const canArrange = typeof client.updateProjectSidebar === 'function';
  const editable = Boolean(project.nativeId || project.local);
  const paths = [...new Set(roots.split('\n').map(path => path.trim()).filter(Boolean))];
  const validEdit = name.trim() && paths.every(path => path.startsWith('/') || /^[a-z]:[\\/]/i.test(path));

  async function updateSidebar(patch, notice) {
    if (pending) return;
    setPending(true);
    setFeedback('');
    try {
      await client.updateProjectSidebar({ projectId: project.projectId, ...patch });
      onChanged();
      onNotice(notice);
      onClose();
      if (trigger.isConnected) trigger.focus();
    } catch (error) {
      setFeedback(error?.message || '项目操作失败');
    } finally {
      setPending(false);
    }
  }

  async function copyDirectories() {
    try {
      await navigator.clipboard.writeText(project.roots.join('\n'));
      onNotice(project.roots.length === 1 ? '已复制工作目录' : '已复制项目的所有工作目录');
      onClose();
      if (trigger.isConnected) trigger.focus();
    } catch {
      setFeedback('无法复制工作目录');
    }
  }
  const submit = async event => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setFeedback('');
    const { projectId } = project;
    try {
      if (mode === 'edit') {
        await client.editProject({ projectId, name: name.trim(), roots: paths, ...(project.local ? {group,version:project.version}: {}) });
        onChanged();
        onNotice('项目已更新');
      } else if (mode === 'remove') {
        await client.removeProject({ projectId, ...(project.local ? {version:project.version}: {}) });
        onChanged();
        onNotice('项目已移除');
      } else {
        const result = await client.archiveProjectChats({ projectId });
        onChanged();
        const summary = [`已归档 ${result.archived} 个聊天`];
        if (result.skippedRunning) summary.push(`跳过 ${result.skippedRunning} 个运行中的聊天`);
        if (result.failed.length) summary.push(`${result.failed.length} 个聊天未归档，${result.failed[0].message}`);
        const message = summary.join('。');
        if (result.failed.length || result.skippedRunning) {
          setFeedback(message);
          return;
        }
        onNotice(message);
      }
      onClose();
    } catch (error) {
      setFeedback(error?.message || '项目操作失败');
    } finally {
      setPending(false);
    }
  };
  const open = value => { setFeedback(''); setMode(value); };
  const item = (label, icon, handler, { danger, disabled, trailing } = {}) =>
    h('button', { type: 'button', className: danger ? 'danger' : undefined, disabled: pending || disabled, onClick: handler },
      h(Icon, { name: icon, size: 15 }), h('span', null, label), trailing ? h(Icon, { name: trailing, size: 13, className: 'cp-project-option-end' }) : null);
  const feedbackLine = feedback ? h('p', { className: 'cp-project-popover-feedback', role: 'status' }, feedback) : null;
  if (mode === 'merge') return h(MergeProject, { client, projects, project, trigger, onClose, onChanged, onNotice });
  if (mode === 'sections') {
    const entries = [{ id: null, name: '项目' }, ...sections];
    return h(AnchoredPopover, { key: 'sections', anchor: trigger, label: `项目分区 · ${project.label}`, onClose },
      item('返回项目操作', 'chevron', () => open(null)),
      h('hr'),
      entries.map(section => {
        const selected = !project.pinned && (project.sectionId ?? null) === section.id;
        return h(React.Fragment, { key: section.id ?? 'projects' },
          item(section.name, section.id === null ? 'folder' : 'sections',
            () => updateSidebar({ sectionId: section.id, pinned: false }, section.id ? `已移至「${section.name}」` : '已移回项目分组'),
            { disabled: selected, trailing: selected ? 'check' : undefined }));
      }),
      feedbackLine);
  }
  if (!action) return h(AnchoredPopover, { anchor: trigger, label: `项目操作 · ${project.label}`, onClose },
    canArrange ? item(project.pinned ? '取消置顶' : '置顶项目', project.pinned ? 'unpin' : 'pin',
      () => updateSidebar({ pinned: !project.pinned }, project.pinned ? '已取消置顶项目' : '已置顶项目')) : null,
    editable ? item('编辑项目', 'settings', () => open('edit')) : null,
    project.local && client.call ? item('合并到…', 'folder', () => open('merge'), { disabled: projects.state.projects.length < 2 }) : null,
    canArrange || project.roots?.length ? h('hr') : null,
    canArrange ? item('分区', 'sections', () => open('sections'), { trailing: 'chevron' }) : null,
    project.roots?.length ? item('复制工作目录', 'folder', copyDirectories) : null,
    editable ? h(React.Fragment, null, h('hr'),
      item('归档聊天', 'archive', () => open('archive')),
      item('移除项目', 'close', () => open('remove'), { danger: true })) : null,
    feedbackLine);
  return h(Dialog, { key: mode, title: action.name, onClose: close, returnFocusTo: trigger },
    h('form', { onSubmit: submit },
      mode === 'edit' ? h(React.Fragment, null,
        h('label', null, '项目名称', h('input', { className: 'cp-search', required: true, value: name, onChange: event => setName(event.target.value) })),
        project.local && h('label',null,'分区（可选）',h('input',{className:'cp-search',value:group,maxLength:48,onChange:e=>setGroup(e.target.value)})),
        h('label', null, '工作目录（每行一个绝对路径）', h('textarea', { className: 'cp-search', rows: 3, value: roots, onChange: event => setRoots(event.target.value) })))
        : h('p', { className: 'cp-dialog-hint' }, mode === 'archive'
          ? `归档「${project.label}」中的聊天？运行中的聊天会跳过，归档后可从「已归档聊天」找回。`
          : `移除「${project.label}」？仅移除项目分组，聊天记录和工作目录文件会保留。`),
      feedback ? h('p', { className: 'cp-dialog-hint', role: 'status' }, feedback) : null,
      h('div', { className: 'cp-dialog-actions' },
        h('button', { type: 'button', className: 'cp-btn', onClick: close, disabled: pending }, '取消'),
        h('button', { type: 'submit', className: mode === 'remove' ? 'cp-btn danger' : 'cp-btn primary', disabled: pending || mode === 'edit' && !validEdit },
          pending ? '处理中…' : mode === 'edit' ? '保存' : action.name))));
}
