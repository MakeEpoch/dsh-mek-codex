import React, { useState, useEffect, useCallback } from 'react';
import { projectKey } from '../shared/projects.js';
import { Dialog } from './components/dialog.js';
const h = React.createElement;
const empty = { projects: [], sections: [], assignments: {}, revision: -1 };
export function useProjects(client, events) {
  const [state, setState] = useState(empty);
  const [error, setError] = useState('');
  const apply = useCallback((value) => {
    if (!value?.projects) return;
    setState((previous) => (previous.revision > value.revision ? previous : value));
    setError('');
  }, []);
  const refresh = useCallback(() => {
    if (client.call)
      void client
        .call('project.list')
        .then(apply)
        .catch((e) => setError(e.message));
  }, [client, apply]);
  useEffect(() => {
    if (!client.call) return;
    refresh();
    if (!events) {
      window.addEventListener('focus', refresh);
      return () => window.removeEventListener('focus', refresh);
    }
    return events.subscribe('agents.projects', (key, value) => {
      if (key === 'projects') apply(value);
    });
  }, [events, refresh, apply, client]);
  return { state, apply, refresh, error };
}

export function ProjectDialog({ client, catalog, projects, thread, close, initialRoot = '' }) {
  const [source, setSource] = useState('');
  const [page, setPage] = useState(null);
  const [name, setName] = useState('');
  const [group, setGroup] = useState('');
  const [roots, setRoots] = useState(initialRoot);
  const [target, setTarget] = useState(thread?.projectId || 'auto');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(false);
  const existing = projects.state.projects;
  const paths = roots
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean);
  async function act(fn) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  function load(agentId, cursor) {
    if (!cursor) {
      setSource(agentId);
      setPage(null);
      setName('');
      setRoots('');
      setPicked(false);
      setSearch('');
      setError('');
    }
    if (!agentId) return;
    void act(async () => {
      const result = await client.call('project.candidates', { agentId, cursor });
      const rows = [...(cursor ? page.rows : []), ...result.rows];
      setPage({ ...result, rows: [...new Map(rows.map((p) => [projectKey(p), p])).values()] });
    });
  }
  const save = (e) => {
    e.preventDefault();
    void act(async () => {
      const result = thread
        ? await client.call('project.assign', { threadId: thread.id, projectId: target || null })
        : await client.call('project.create', { name, roots: paths, group });
      projects.apply(result);
      close();
    });
  };
  const candidates = (page?.rows || []).filter((p) =>
    [p.name, ...p.roots].join(' ').toLowerCase().includes(search.toLowerCase()),
  );
  const known = new Set(existing.map(projectKey));
  const fresh = candidates.filter((p) => p.roots.length && !known.has(projectKey(p)));
  function batch() {
    if (!window.confirm('将当前筛选的 ' + fresh.length + ' 个项目复制到 MEK？不会修改原项目或自动导入消息。')) return;
    void act(async () => {
      projects.apply(await client.call('project.import', { rows: fresh }));
      close();
    });
  }
  const showForm = !source || picked;
  return h(
    Dialog,
    { title: thread ? '移动聊天' : '添加 MEK 项目', onClose: close, className: 'cp-project-dialog' },
    h(
      'form',
      { onSubmit: save },
      thread
        ? h(
            React.Fragment,
            null,
            h('p', { className: 'cp-dialog-hint' }, thread.title),
            h(
              'label',
              null,
              '归属',
              h(
                'select',
                { className: 'cp-select', value: target, onChange: (e) => setTarget(e.target.value) },
                h('option', { value: 'auto' }, '按目录自动归类'),
                h('option', { value: '' }, '不归属项目'),
                ...existing.map((p) => h('option', { key: p.id, value: p.id }, p.name)),
              ),
            ),
          )
        : h(
            React.Fragment,
            null,
            h(
              'label',
              null,
              '项目来源',
              h(
                'select',
                { className: 'cp-select', value: source, disabled: busy, onChange: (e) => load(e.target.value) },
                h('option', { value: '' }, '手动新建'),
                ...catalog.map((a) => h('option', { key: a.id, value: a.id }, '从 ' + a.name + ' 导入')),
              ),
            ),
            h(
              'p',
              { className: 'cp-dialog-hint' },
              source
                ? '仅复制名称和目录，不同步修改原项目。不同项目可共用目录。'
                : '不同 Agent 共用同一个项目。共享目录无法唯一归类时，聊天留在「最近」，可手动移动。',
            ),
            page?.warning && h('small', { role: 'alert' }, page.warning),
            page &&
              !picked &&
              h(
                React.Fragment,
                null,
                h('input', {
                  type: 'search',
                  className: 'cp-search',
                  placeholder: '搜索项目或路径',
                  value: search,
                  onChange: (e) => setSearch(e.target.value),
                }),
                fresh.length > 1 &&
                  h(
                    'button',
                    { type: 'button', className: 'cp-btn', disabled: busy || fresh.length > 200, onClick: batch },
                    '导入筛选结果（' + fresh.length + '）',
                  ),
                h(
                  'div',
                  { className: 'cp-candidates' },
                  page.rows.length === 0 ? '未找到可导入的项目' : null,
                  ...candidates.map((p, i) => {
                    const match = known.has(projectKey(p));
                    return h(
                      'button',
                      {
                        key: i,
                        type: 'button',
                        disabled: busy || !!match,
                        onClick: () => {
                          setName(p.name);
                          setRoots(p.roots.join('\n'));
                          setPicked(true);
                        },
                      },
                      h('strong', null, p.name, match ? ' · 已导入' : ''),
                      h('small', null, p.roots.join(' · ') || '需要补充工作目录'),
                    );
                  }),
                ),
                page.cursor &&
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'cp-link',
                      disabled: busy,
                      onClick: () => load(source, page.cursor),
                    },
                    '加载更多',
                  ),
              ),
            picked &&
              h('button', { type: 'button', className: 'cp-link', onClick: () => setPicked(false) }, '重新选择项目'),
            showForm &&
              h(
                React.Fragment,
                null,
                h(
                  'label',
                  null,
                  '项目名称',
                  h('input', {
                    className: 'cp-search',
                    required: true,
                    maxLength: 120,
                    value: name,
                    onChange: (e) => setName(e.target.value),
                  }),
                ),
                h(
                  'label',
                  null,
                  '工作目录（每行一个绝对路径）',
                  h('textarea', {
                    className: 'cp-search',
                    required: true,
                    rows: 3,
                    value: roots,
                    onChange: (e) => setRoots(e.target.value),
                  }),
                ),
                h(
                  'label',
                  null,
                  '分区（可选）',
                  h('input', {
                    className: 'cp-search',
                    maxLength: 48,
                    value: group,
                    onChange: (e) => setGroup(e.target.value),
                  }),
                ),
              ),
          ),
      error && h('p', { role: 'alert' }, error),
      h(
        'div',
        { className: 'cp-dialog-actions' },
        h('button', { className: 'cp-btn', type: 'button', onClick: close }, '取消'),
        h(
          'button',
          {
            type: 'submit',
            className: 'cp-btn primary',
            disabled: busy || (!thread && (!showForm || !name.trim() || !paths.length)),
          },
          busy ? '处理中…' : thread ? '移动' : source ? '导入项目' : '创建项目',
        ),
      ),
    ),
  );
}
