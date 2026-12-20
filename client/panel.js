import { Desk, ChatTabs, ChoiceGroup, handoffContent, taskState } from './components/desk.js';
import {AgentSettings,preference} from './agent-settings.js';
import { projectFor } from '../shared/projects.js';
import { ProjectDialog, useProjects } from './projects.js';
import { NativeHistory, HistoryDialog } from './native-history.js';
import { Workspaces } from './workspaces.js';
import { AgentChat } from './agent-chat.js';
import { agentEnabled, useAgents, preferredAgent, rememberAgent } from './hooks/use-agents.js';
import { useEvents } from './hooks/use-events.js';
import { useActions } from './hooks/use-actions.js';
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
const h = React.createElement;
const SELECTED_TAB_KEY = 'dsh-mek-codex.selected-tab';

function storedSelectedTab() {
  try { return globalThis.localStorage?.getItem(SELECTED_TAB_KEY) || null; } catch { return null; }
}
import { REFRESH_MS } from './constants.js';
import { useSessionList } from './hooks/use-session-list.js';
import { buildSessionRows, basename, sourceLabel } from './helpers.js';
import { CSS } from './styles.js';
import { Center, ErrorBox, SkeletonRows } from './components/common.js';
import { SessionRows } from './components/sessions.js';
import { Conversation } from './conversation.js';
import { Icon } from './components/icon.js';
import { Dialog } from './components/dialog.js';
import { ProjectActions } from './components/project-actions.js';
import { SidebarUsage } from './components/agent-usage.js';
import { DisclosurePopover } from './components/popover.js';

export function Panel({ client, sharedEvents }) {
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState('');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [cwd, setCwd] = useState('');
  const [source, setSource] = useState('');
  const [archived, setArchived] = useState(false);
  const [selectedId, setSelectedId] = useState(storedSelectedTab);
  const closeCurrentTabRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => typeof window === 'undefined' || window.innerWidth > 760);
  const [view, setView] = useState('all');
  const [showNew, setShowNew] = useState(false);
  const [projectAction, setProjectAction] = useState(null);
  const closeProjectAction = useCallback(() => setProjectAction(null), []);
  const [newCwd, setNewCwd] = useState('');
  const [drafts, setDrafts] = useState({});
  const saveDraft = useCallback((id, draft) => setDrafts(previous => ({ ...previous, [id]: draft })), []);
  const closeNew = useCallback(() => setShowNew(false), []);

  const [models, setModels] = useState([]);
  const [newProjectId, setNewProjectId] = useState('');
  const [presence, setPresence] = useState({});
  const [externalActivity, setExternalActivity] = useState({});
  const [localActivity, setLocalActivity] = useState({});
  const [observed, setObserved] = useState(null);
  const observeThread = useCallback((id, running) => {
    setObserved(previous => {
      if (running === null) return previous?.id === id ? null : previous;
      return previous?.id === id && previous.running === running ? previous : { id, running };
    });
  }, []);
  const [occupied, setOccupied] = useState({});
  const [runtimeMap, setRuntimeMap] = useState({});
  const [liveByThread, setLiveByThread] = useState({});
  const [recoveryRevision, setRecoveryRevision] = useState(0);
  const live = liveByThread[selectedId] ?? null;
  const [approvals, setApprovals] = useState([]);
  const [notices, setNotices] = useState([]);

  const connected = health?.status === 'connected';
  const { items: nativeItems, cursor, navigation: nativeNavigation, loading, updating, stale, loadingMore, error: listError, knownCwds: nativeDirs, knownSources, refreshList, loadMore, updateReadState, updateTitle } = useSessionList({ client, connected, query: debouncedQuery, cwd, archived, setPresence });

  const agents = useAgents(client, sharedEvents, connected);
  const [engine, setEngine] = useState('codex');
  const [filter, setFilter] = useState('');
  const [showHistory,setShowHistory] = useState(false);
  const [spaces,setSpaces] = useState(false);
  const [isolate,setIsolate] = useState(false);
  const workspace = () => { setManage(false); setSpaces(true); };
  const [manage, setManage] = useState(false);
  const [transfer, setTransfer] = useState(null);
  function handoff(turns) {
    const { agentId = 'codex', id, title, cwd, projectId } = selectedThread;
    openNew(projectId);
    setNewCwd(selectedThread.missingDirectory ? '' : cwd);
    setEngine(agents.catalog.find(a => a.available && agentEnabled(a) && a.id !== agentId)?.id || null);
    setIsolate(false);
    setTransfer({source:{agentId,id,title}, ...handoffContent(turns)});
  }
  const [newError, setNewError] = useState('');
  const projects=useProjects(client,sharedEvents);
  const [projectDialog,setProjectDialog]=useState(null);
  const navigation=client.call ? projects.state : nativeNavigation ?? {projects:[]};
  const projectThread=row=>client.call?{...row,projectId:projectFor(navigation,row),section:null}:row;
  const knownCwds = useMemo(() => [...new Set([...navigation.projects.flatMap(p=>p.roots||[]), ...nativeDirs, ...agents.sessions.map(s => s.cwd)])], [nativeDirs, agents.sessions,navigation]);
  const selectedAgent = agents.sessions.find(s => s.id === selectedId);
  const canStart = client.call ? agents.catalog.some(a => a.available && agentEnabled(a)) : connected;
  const items = useMemo(() => [...nativeItems, ...agents.sessions.filter(s => Boolean(s.archived) === archived &&
    (!cwd || cwd === s.cwd) && s.title.toLowerCase().includes(debouncedQuery.toLowerCase()))]
    .map(projectThread).filter(s => !filter || (s.agentId || 'codex') === filter),
    [nativeItems, agents.sessions, archived, cwd, debouncedQuery, filter,navigation]);

  async function agentAction(id, action, value, fallback) {
    const row = agents.sessions.find(s => s.id === id);
    if (!row) return fallback?.(id, action === 'archive' ? !value : value);
    try {
      await client.call('agents.update', {agentId:row.agentId,threadId:id,action,value});
      if (action === 'archive' && id === selectedId) setSelectedId(null);
      await agents.refresh();
    } catch (err) { window.alert(err.message); }
  }

  async function start(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNewError('');
    try {
      let directory = newCwd.trim();
      const projectId = newProjectId || (isolate && client.call ? projectFor(navigation,{cwd:directory}) : '');
      if (projectId && !navigation.projects.some(p => p.id === projectId)) throw new Error('所选项目已移除，请重新选择');
      if (isolate) {
        const tree = await client.call('workspace.mutate', {action:'create',cwd:directory});
        directory = tree.path;
        if(projectId)setNewProjectId(projectId);
        setNewCwd(directory);
        setIsolate(false);
      }
      const prepare = id => {
        if (transfer) saveDraft(id, {text:'接力自 ' + transfer.source.agentId + ' · ' + (transfer.source.title || transfer.source.id) + '\n\n' + transfer.text});
      };
      let id;
      if (engine === 'codex') id = await createThread(directory, projectId, prepare);
      else {
        const result = await client.call('agents.create', {agentId:engine, source:transfer?.source, cwd:directory, projectId:projectId || undefined});
        id = result.threadId;
        prepare(id);
        await agents.refresh();
        setSelectedId(id);
      }
      if (!id) return setNewError('创建失败，请检查目录和 Agent 状态');
      if (preference('remember',true)) rememberAgent(projectId || newCwd.trim(), engine);
      closeNew(); resetFilters();
      if (window.innerWidth <= 760) setSidebarOpen(false);
    } catch (err) { setNewError(err.message); }
    finally { setBusy(false); }
  }
  const pushNotice = useCallback((text) => {
    const id = `${Date.now()}-${Math.random()}`;
    setNotices([{ id, text }]);
    window.setTimeout(() => {
      setNotices(previous => previous.filter(notice => notice.id !== id));
    }, 5000);
  }, []);

  const setThreadRuntime = useCallback((threadId, patch) => {
    setRuntimeMap((previous) => ({ ...previous, [threadId]: { ...(previous[threadId] ?? {}), ...patch } }));
  }, []);

  const streaming = useEvents({
    client, sharedEvents, connected, pushNotice, setLiveByThread, setPresence, setApprovals, setLocalActivity, onListChanged: refreshList, onReadState: updateReadState, onTitleChanged: updateTitle,
    onReset: () => setRecoveryRevision(revision => revision + 1),
    onHealth: value => { setHealth(value); setHealthError(''); },
    onExternalActivity: (id, running) => setExternalActivity(previous =>
      id ? { ...previous, [id]: running } : {}),
  });

  /* ---- health ---- */
  const alive = useRef(true);
  const loadHealth = useCallback(
    async (signal) => {
      try {
        const value = await client.health(signal);
        if (alive.current && !signal?.aborted) {
          setHealth(value);
          setHealthError('');
        }
      } catch (cause) {
        if (alive.current && cause?.name !== 'AbortError') setHealthError(cause?.message || String(cause));
      }
    },
    [client],
  );

  useEffect(() => {
    alive.current = true;
    const controller = new AbortController();
    let timer;
    if (!streaming) {
      void loadHealth(controller.signal);
      timer = setInterval(() => void loadHealth(controller.signal), REFRESH_MS);
    }
    return () => {
      alive.current = false;
      controller.abort();
      clearInterval(timer);
    };
  }, [loadHealth, streaming]);

  /* ---- models ---- */
  useEffect(() => {
    if (!connected) return undefined;
    let cancelled = false;
    void client
      .models()
      .then((result) => {
        if (!cancelled) setModels(result.data ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [client, connected]);

  /* ---- search debounce ---- */
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const closeTabBeforeBrowser = (event) => {
      if (!(event.key?.toLowerCase() === 'w' && (event.metaKey || event.ctrlKey)) || event.altKey || event.shiftKey) return;
      if (closeCurrentTabRef.current?.()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('keydown', closeTabBeforeBrowser);
    return () => window.removeEventListener('keydown', closeTabBeforeBrowser);
  }, []);

  const { resume, release, createThread, renameThread, archiveThread, pinThread, deleteThread, sendMessage, steer, interrupt, queueAdd, queueList, reconcile, applySettings, decide, releaseRuntime } = useActions({ client, pushNotice, setBusy, setPresence, setOccupied, setThreadRuntime, refreshList, knownCwds, setSelectedId, runtimeMap, setRuntimeMap, setHealth, setLiveByThread, setApprovals });
  const selectedRow = nativeItems.find(item => item.id === selectedId) ?? selectedAgent;
  const selectedThread = selectedRow && projectThread(selectedRow);
  const onPin = typeof client.pin === 'function' ? pinThread : undefined;

  const runningOf = useCallback(thread => {
    if (thread.agentId) return thread.running;
    if (!connected || stale || archived) return false;
    const state = presence[thread.id] ?? thread.presence;
    if (state?.owned) return state.running;
    return (observed?.id === thread.id ? observed.running : null)
      ?? (Object.hasOwn(localActivity, thread.id) || (externalActivity[thread.id] ?? (state?.threadStatus ?? thread.status) === 'active'));
  }, [connected, stale, archived, presence, observed, externalActivity, localActivity]);
  const tasks = useMemo(() => {
    const waiting = new Set(approvals.map(request => request.threadId));
    return items.filter(item => !source || source === item.sourceKind).map(item => ({
      ...item, state: taskState(item, runningOf(item), waiting.has(item.id)),
    }));
  }, [items, source, runningOf, approvals]);
  const activityState = state => state === '运行中' || state === '待核实';
  const runningCount = tasks.filter(t => activityState(t.state)).length;
  const pendingCount = tasks.filter(t => t.state && !activityState(t.state)).length;
  const visible = useMemo(() => view === 'all' ? tasks : tasks.filter(t =>
    view === 'running' ? activityState(t.state) : t.state && !activityState(t.state)), [tasks, view]);
  const filterActive = Boolean(debouncedQuery || cwd || source || filter || archived);
  const rows = useMemo(() => {
    const result = buildSessionRows(visible, { navigation, selectedId, runningOf,
    localActivity: connected && !stale && !archived ? localActivity : null,
    matchesOnly: filterActive || view !== 'all', hasMore: Boolean(cursor) });
    if (client.call && !filterActive && view==='all' && !result.some(row=>row.cwd==='section:projects')) {
      result.unshift({kind:'section',cwd:'section:projects',label:'项目'});
    }
    return result;
  }, [client, visible, navigation, selectedId, runningOf, localActivity, connected, stale, archived, filterActive, view, cursor]);
  const resetKey = `${debouncedQuery}|${filter}|${cwd}|${source}|${archived ? 1 : 0}|${view}`;
  function resetFilters() {
    setFilter(''); setSource(''); setArchived(false); setCwd(''); setQuery(''); setDebouncedQuery(''); setView('all');
  }
  function select(id) {
    setSelectedId(id);
    if (window.innerWidth <= 760) setSidebarOpen(false);
  }
  useEffect(() => {
    try {
      if (selectedId) globalThis.localStorage?.setItem(SELECTED_TAB_KEY, selectedId);
      else globalThis.localStorage?.removeItem(SELECTED_TAB_KEY);
    } catch { /* storage is optional */ }
  }, [selectedId]);
  const home = () => { resetFilters(); select(null); };
  const addProject = () => setProjectDialog({});

  const runtimeFor = useCallback(
    (threadId) => ({ ...(runtimeMap[threadId] ?? {}), presence: presence[threadId] ?? null }),
    [presence, runtimeMap],
  );

  let listBody;
  if (loading && !rows.length) listBody = h(SkeletonRows, { count: 9 });
  else if (listError && !rows.length) listBody = h(ErrorBox, { message: `加载失败：${listError}`, onRetry: refreshList });
  else if (!rows.length)
    listBody = h(
      Center,
      { title: view === 'running' ? '没有运行中的聊天' : view === 'pending' ? '没有待处理的聊天' : filterActive ? '没有匹配的会话' : canStart ? '还没有会话' : '没有可用 Agent' },
      view !== 'all' ? h('button',{className:'cp-link',onClick:resetFilters},'查看全部聊天') : filterActive ? '换个关键词或筛选条件试试。' : canStart ? '新建聊天即可开始。' : '连接成功后这里会列出会话。',
    );
  else
    listBody = h(SessionRows, {
      key:filterActive || view !== 'all' ? 'filtered' : 'default',
      rows,
      selectedId,
      selectedProjectId: selectedThread?.projectId,
      menuProjectId: projectAction?.project.projectId,
      runningOf,
      occupiedOf: (threadId) => Boolean(occupied[threadId]),
      onSelect: select,
      onMove: client.call ? thread=>setProjectDialog({thread}) : undefined,
      onAddProject: client.call && addProject,
      onNewInProject: projectId => openNew(projectId),
      onPin: (id, value) => agentAction(id, 'pin', value, onPin),
      onArchive: (id, old) => agentAction(id, 'archive', !old, archiveThread),
      archived,
      onProjectActions: typeof client.editProject === 'function' || typeof client.updateProjectSidebar === 'function'
        ? (project, trigger) => setProjectAction(previous => previous?.trigger === trigger ? null : { project, trigger }) : undefined,
      canCreate: canStart && !busy,
      hasMore: Boolean(cursor),
      loadingMore,
      paginationPaused: updating || !connected,
      paginationError: Boolean(listError),
      onLoadMore: loadMore,
      resetKey, showAll:filterActive || view !== 'all',
    });

  function openNew(projectId) {
    setTransfer(null); setIsolate(preference('isolate'));
    const selected = selectedThread;
    const project = navigation?.projects.find(project => project.id === (projectId || selected?.projectId || navigation.selectedProjectId));
    setNewError('');
    setEngine(preferredAgent(preference('remember',true)?project?.id || selected?.cwd:null, agents.catalog));
    setNewProjectId(project?.id || '');
    setNewCwd(project?.roots[0] || (!projectId && selected?.cwd) || ''); setShowNew(true);
  }
  const available = agents.catalog.filter(agent => agent.available && agentEnabled(agent));
  const unreadApprovals = [
    ...approvals.filter(request => request.threadId !== selectedId),
    ...agents.sessions.filter(row => row.id !== selectedId && row.status === 'waiting-approval').map(row => ({threadId:row.id})),
  ];
  const refreshFailed = Boolean(rows.length && listError);
  const listFeedback = refreshFailed ? '列表更新失败' : stale && !connected ? '已显示上次列表' : '';
  const tabs = h(ChatTabs, { tasks, projects: navigation.projects, selectedId, select, drafts, closeCurrentRef: closeCurrentTabRef });
  return h('div', { className: 'cp-root' }, h('style', null, CSS),
    h('div', { className: 'cp-main' },
      sidebarOpen ? h('button', { className: 'cp-sidebar-backdrop', 'aria-label': '关闭聊天列表', onClick: () => setSidebarOpen(false) }) : null,
      h('aside', { className: `cp-side${sidebarOpen ? ' open' : ' closed'}`, 'aria-label': '项目与聊天', inert: sidebarOpen ? undefined : '' },
        h('div', { className: 'cp-sidebar-top' },
          h('button', { className:'cp-brand', onClick:home, title:'工作台' }, h(Icon,{name:'command',size:21}),h('strong',null,'MEK Agents')),
          h('span',{className:'cp-spacer'}),
          h('button', { className:'cp-icon-btn', 'aria-label': refreshFailed ? '重试' : '刷新', title: healthError || '刷新聊天列表', onClick: () => { void loadHealth(); void refreshList({ force: true }); }, disabled: busy }, h(Icon, { name:'refresh', size:16 })),
          client.call && h('button',{className:'cp-icon-btn','aria-label':'Agent 管理',title:'设置与 Agent 管理',onClick:()=>{agents.detect();setManage('agents');}},h(Icon,{name:'settings',size:17})),
          h(DisclosurePopover, { summary: { 'aria-label': '筛选聊天', title: archived ? '正在查看已归档聊天' : '筛选聊天', className: filterActive ? 'active' : '' }, trigger: h(Icon, { name: 'filter', size: 15 }) },
            h('div', { className: 'cp-popover cp-filter-popover' },
              h('label',null,'Agent',h('select',{className:'cp-select',value:filter,onChange:e=>setFilter(e.target.value),'aria-label':'按 Agent 筛选'},
                h('option',{value:''},'全部 Agent'),...agents.catalog.map(a=>h('option',{key:a.id,value:a.id},a.name)))),
              h('label', null, '工作目录', h('select', { className: 'cp-select', value: cwd, onChange: event => setCwd(event.target.value), 'aria-label': '按目录筛选' }, h('option', { value: '' }, '全部目录'), knownCwds.map(value => h('option', { key: value, value }, basename(value))))),
              h('label', null, '来源', h('select', { className: 'cp-select', value: source, onChange: event => setSource(event.target.value), 'aria-label': '按来源筛选' }, h('option', { value: '' }, '全部来源'), knownSources.map(value => h('option', { key: value, value }, sourceLabel(value))))),
              h('label', null, '归档状态', h('select', { className: 'cp-select', value: archived ? '1' : '0', onChange: event => setArchived(event.target.value === '1'), 'aria-label': '归档状态' }, h('option', { value: '0' }, '未归档'), h('option', { value: '1' }, '已归档')))))),
        projects.error&&h('div',{role:'alert'},projects.error),
        h('div', { className: 'cp-side-tools' }, h(Icon,{name:'search',size:15}),
          h('input', { className: 'cp-search', type: 'search', placeholder: '搜索聊天标题', 'aria-label': '搜索聊天标题', value: query, onChange: event => setQuery(event.target.value) })),
        h('nav',{className:'cp-views','aria-label':'聊天状态'},
          ...[['all','全部'],['running','进行中',runningCount],['pending','待处理',pendingCount]].map(([key,label,count]) =>
            h('button',{key,'aria-pressed':view===key,'aria-label':label,onClick:()=>setView(key),title:key==='pending'?'待审批、未读、失败或结果待核实':label},
              label, count ? h('small',null,count) : null))),
        (archived || filter || cwd || source) && h('button',{className:'cp-clear',onClick:resetFilters,title:'清除筛选'},
          h('span',null,[archived && '已归档',filter,cwd && basename(cwd),source && sourceLabel(source)].filter(Boolean).join(' · ')),h(Icon,{name:'close',size:14})),
        navigation?.warnings?.length ? h('div', { className: 'cp-navigation-warning' }, navigation.warnings.join('；')) : null,
        agents.error ? h('div',{className:'cp-navigation-warning'},agents.error) : null,
        listBody,
        unreadApprovals.length ? h('div', { className: 'cp-other-approvals' }, h('span', null, `${unreadApprovals.length} 项请求等待决定`), ...[...new Set(unreadApprovals.map(request => request.threadId))].map(id => h('button', { key: id, className: 'cp-link', onClick: () => select(id) }, agents.sessions.find(item => item.id === id)?.title || items.find(item => item.id === id)?.title || '打开聊天'))) : null,
        client.call && h('button',{className:'cp-spaces',onClick:()=>setShowHistory(true)},h(Icon,{name:'history',size:16}),'原生会话',h('span',{className:'cp-spacer'}),h(Icon,{name:'chevron',size:13})),
        client.call && h('button',{className:'cp-spaces',onClick:workspace},h(Icon,{name:'branch',size:16}),'工作空间',h('span',{className:'cp-spacer'}),h(Icon,{name:'chevron',size:13})),
        h('div', { className: 'cp-sidebar-footer' },
          listFeedback && h('span',{className:'cp-list-status',role:'status'},listFeedback),
          h(SidebarUsage,{client,catalog:sidebarOpen ? agents.catalog : [],sharedEvents,connected:connected && sidebarOpen,details:()=>setManage('agents')}))),
      h('div', {className:'cp-stage'},
      selectedAgent ? h(AgentChat, { key:selectedId, client, home, handoff, workspace, tabs, row:selectedAgent, toggle:()=>setSidebarOpen(v=>!v),
        draft:drafts[selectedId]?.text, images:drafts[selectedId]?.images, save:(text,images)=>saveDraft(selectedId,{text,images}), refresh:agents.refresh }) :
      h(Conversation, {
        handoff: selectedThread && handoff, workspace, tabs, key: selectedId || 'empty', client, threadId: selectedId, connected: selectedId ? connected : canStart, streaming, sharedEvents, onObservation: observeThread, onReadState: updateReadState, globalBusy: busy,
        title: selectedThread?.title, occupied: Boolean(occupied[selectedId]), runtime: selectedId ? runtimeFor(selectedId) : null, live, recoveryRevision,
        approvals: approvals.filter(request => request.threadId === selectedId), models, notices,
        onToggleSidebar: () => setSidebarOpen(value => !value), home,
        desk: !selectedId && h(Desk,{threads:visible,projects:navigation.projects,select,filtered:filterActive || view !== 'all',reset:resetFilters}),
        draftSnapshot: drafts[selectedId], onDraftChange: saveDraft,
        onResume: resume, onRelease: release, onSend: sendMessage, onSteer: steer, onInterrupt: interrupt,
        onQueue: queueAdd, onQueueList: queueList, onRefreshReconcile: reconcile,
        onDismissNotice: index => setNotices(previous => previous.filter((_, i) => i !== index)),
        onDecide: decide, onApplySettings: applySettings, archivedView: archived, onRename: renameThread,
        onPin, pinned: selectedThread?.pinned,
        onArchive: id => archiveThread(id, false), onUnarchive: id => archiveThread(id, true), onDelete: deleteThread,
      }))),
    showHistory && h(HistoryDialog,{client,catalog:agents.catalog,close:()=>setShowHistory(false),onSelect:async id=>{
      await agents.refresh();
      setShowHistory(false);
      resetFilters();
      select(id);
    }}),
    projectDialog && h(ProjectDialog,{...projectDialog,client,catalog:agents.catalog,projects,close:()=>setProjectDialog(null)}),
    projectAction ? h(ProjectActions, { ...projectAction, key: projectAction.project.projectId, client, projects, sections: navigation?.sections, onClose: closeProjectAction,
      onChanged: () => { projects.refresh(); void agents.refresh(); void refreshList({ force: true }); }, onNotice: pushNotice }) : null,
    spaces && h(Workspaces,{client,onClose:()=>setSpaces(false),onUse:path=>{setSpaces(false);openNew();setNewCwd(path);setNewProjectId('');}}),
    manage && h(AgentSettings,{client,agents,initial:manage,workspace,close:()=>setManage(false)}),
    showNew ? h(Dialog, { className:'cp-create', title: transfer ? '接力到其他 Agent' : '新聊天', onClose: closeNew }, h('form', { onSubmit:start },
      h(ChoiceGroup, {label:'选择 Agent',value:engine,onChange:setEngine,
        options:available.length ? available : [{id:'none',name:'请先在设置中启用 Agent',disabled:true}]}),
      transfer && h('div',null,
        h('p',{className:'cp-dialog-hint'},'交接内容仅填入新会话草稿，检查后再发送。'),
        h('select',{className:'cp-select','aria-label':'选择交接内容',defaultValue:'recent',onChange:e=>{
          const k=e.target.value;
          setTransfer({...transfer,text:(k==='recent'?transfer.recent:k==='all'?transfer.parts.join('\n\n'):transfer.parts[Number(k)]||'').slice(-30000)});
        }},h('option',{value:'recent'},'最近任务和回复'),h('option',{value:'all'},'最近十轮文字'),
          ...transfer.parts.map((v,i)=>h('option',{key:i,value:i},v.slice(0,45)))),
        h('textarea',{'aria-label':'接力草稿',className:'cp-search',style:{height:120,width:'100%',marginTop:8},maxLength:30000,value:transfer.text,onChange:e=>setTransfer({...transfer,text:e.target.value})})),
      engine !== 'codex' && h('small',{className:'cp-dialog-hint'},'沿用该 CLI 的权限设置，只有引擎发起的审批会在这里显示。'),
      newError && h('p',{role:'alert'},newError),
      h('label', null, '项目', h('select', { className: 'cp-select', 'aria-label': '选择项目', value: newProjectId, onChange: event => { setNewProjectId(event.target.value); const project = navigation?.projects.find(project => project.id === event.target.value); if (project?.roots[0]) setNewCwd(project.roots[0]); } },
        h('option', { value: '' }, '按目录自动归类（未匹配则列入最近）'), (navigation?.projects ?? []).filter(project => project.nativeId || project.local).map(project => h('option', { key: project.id, value: project.id }, project.name)))),
      h('label', null, '工作目录', h('input', { className: 'cp-search', placeholder: '/path/to/project', value: newCwd, required: true, pattern: '/.*', list: 'cp-known-projects', onChange: event => setNewCwd(event.target.value) })),
      client.call && h(ChoiceGroup,{label:'工作空间',value:isolate?'isolated':'shared',onChange:id=>setIsolate(id==='isolated'),
        options:[{id:'shared',name:'当前目录',icon:'folder'},{id:'isolated',name:'独立 Worktree',icon:'branch'}]}),
      client.call && h('p',{className:'cp-dialog-hint'},isolate?'从 HEAD 创建独立目录，不包含当前未提交的修改。':'直接在上方目录中工作，共用这里的文件和修改。'),
      !isolate && [...agents.sessions, ...nativeItems].some(s=>s.cwd===newCwd && runningOf(s)) && h('p',{role:'alert'},'此目录有任务正在执行，并行修改建议使用独立 Worktree。'),
      engine !== 'codex' && !transfer && !isolate && h(NativeHistory,{key:engine+newCwd,client,agentId:engine,cwd:newCwd,onSelect:async id=>{if(newProjectId)projects.apply(await client.call('project.assign',{threadId:id,projectId:newProjectId}));await agents.refresh();setSelectedId(id);closeNew();if(window.innerWidth<=760)setSidebarOpen(false);}}),
      h('datalist', { id: 'cp-known-projects' }, knownCwds.map(value => h('option', { key: value, value }))),
      h('div', { className: 'cp-dialog-actions' }, h('button', { type: 'button', className: 'cp-btn', onClick: closeNew }, '取消'), h('button', { className: 'cp-btn primary', disabled: busy || (engine === 'codex' ? !connected : !available.some(a=>a.id===engine)) || !newCwd.trim().startsWith('/') }, busy ? '创建中…' : '创建聊天')))) : null);
}
