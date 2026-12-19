import React from 'react';
import { createRoot } from 'react-dom/client';
const workspace = window.PREVIEW_WORKSPACE || '/example/workspace';
const threads = [
  { projectId: 'preview-project', id: 'example-a', title: '审查工作区与发布准备', projectName:'MEK Agents', cwd: workspace, sourceKind: 'cli', updatedAt: Date.now() / 1000 },
  { id:'example-c', title:'补全移动端的录音状态', cwd:workspace, updatedAt:Date.now()/1000 - 3800, readState:{firstUnread:'preview'} },
  { id:'example-d', title:'整理工作区文档', cwd:'/example/docs', updatedAt:Date.now()/1000 - 7200 },
  { projectId: 'preview-other', id: 'example-b', title: '检查插件兼容性', cwd: '/example/plugins', sourceKind: 'appServer', updatedAt: Date.now() / 1000 - 600 },
];
const showcase = new URLSearchParams(location.search).has('showcase');
const navigation = { projects: [{id:'preview-project',nativeId:'preview-project',name:'MEK Agents',roots:[workspace],pinned:true},{id:'preview-other',nativeId:'preview-other',name:'DSH 插件',roots:['/example/plugins']}], sections:[] };
const presence = showcase ? { 'example-a': { owned: true, resumeSafe: true } } : {};
const history = [{ id: 'example-turn', status: 'completed', items: [
  { id: 'u', type: 'userMessage', content: [{ type: 'text', text: '请检查插件结构，并说明发布前要确认什么。' }] },
  { id: 'comment', type: 'agentMessage', text: '我会先检查模块职责和接口边界，再核对构建与发布内容。' },
  { id: 'c', type: 'commandExecution', command: 'npm run check', aggregatedOutput: 'Client bundle matches source', status: 'completed' },
  { id: 'c2', type: 'commandExecution', command: 'npm test', aggregatedOutput: 'All example checks passed', status: 'completed' },
  { id: 'a', type: 'agentMessage', text: '**检查完成。** 当前示例的模块职责与发布路径已经整理清楚。\n\n- 运行时、审批和状态管理各自独立。\n- 对话默认展示正文，执行细节可以按需展开。\n- 发行包需要核对依赖、版本及兼容接口。\n\n下一步会先确认验证结果，再生成可安装的发行包。\n\n[代码（第12行）](app.js#L12-L14) · [项目说明](README.md) · [图片](image.png) · [PDF](report.pdf) · [下载附件](data.bin)' },
] }];
const agentRows = [{id:'claude-demo',agentId:'claude',title:'核对文件预览的边界条件',cwd:workspace,updatedAt:Date.now()/1000-75,running:true,owned:true}];
let pendingApprovals = [];
const rpc = async (method, payload, signal) => {
  switch (method) {
    case 'agents.catalog': return [{id:'codex',name:'Codex',available:true},{id:'claude',name:'Claude Code',available:true},{id:'agy',name:'Antigravity (agy)',available:true}];
    case 'agents.list': return [...agentRows];
    case 'agents.import': {
      const id = 'preview-import-' + payload.agentId;
      if (!agentRows.some(row => row.id === id)) agentRows.unshift({id,agentId:payload.agentId,title:'整理项目说明',cwd:workspace,updatedAt:Date.now()/1000-3000});
      return {threadId:id};
    }
    case 'agents.discover': return {rows:[{key:'mock',title:'整理项目说明',cwd:workspace,desktop:payload.agentId==='agy',updatedAt:Date.now()/1000-3000}]};
    case 'agents.usage': return {rows:[{name:payload.agentId==='agy'?'Gemini Pro':'5 小时',remaining:payload.agentId==='agy'?71:48}]};
    case 'agents.create':
    case 'start': {
      const id = 'new-' + crypto.randomUUID();
      const thread = {id, title:'新聊天',cwd:payload.cwd,projectId:payload.projectId,updatedAt:Date.now()/1000};
      if (payload.agentId) {
        agentRows.unshift({...thread,agentId:payload.agentId,owned:true});
        return {threadId:id};
      }
      threads.unshift(thread);
      presence[id] = {owned:true,resumeSafe:true};
      return {thread,presence:presence[id]};
    }
    case 'agents.read': return payload.threadId.startsWith('preview-import-') ?
      {owned:false,turns:[{turnId:'imported',prompt:'整理项目说明',tools:[],text:'项目说明已整理。',status:'history'}]} : payload.threadId.startsWith('new-') ? {owned:true,turns:[]} : {running:true,owned:true,turns:[{turnId:'demo',prompt:'检查文件预览。',tools:[],text:'正在核对支持的文件类型。',status:'running'}]};
    case 'workspace.list': return [];
    case 'project.list': return {...navigation,revision:1,assignments:{}};
    case 'rate-limits.read': return {status:'ready',buckets:[{id:'codex',planType:'pro',primary:{usedPercent:16,windowDurationMins:300},secondary:{usedPercent:39,windowDurationMins:10080}}],resetCredits:null};
    case 'health': return { status: 'connected', detail: '已连接', codexVersion: 'preview', ownedThreads: Object.keys(presence) };
    case 'models': return { data: [{ id: 'example-model', displayName: 'Example model', reasoningEfforts: ['low', 'high'] }] };
    case 'list': return { navigation, data: threads.filter(t => !payload.archived && (!payload.cwd || payload.cwd === t.cwd) && (!payload.searchTerm || t.title.includes(payload.searchTerm))).map(t => ({ ...t, presence: presence[t.id] })) };
    case 'read': return { ...threads.find(t => t.id === payload.threadId), turnCount: history.length, presence: presence[payload.threadId] };
    case 'turns': return { turns: payload.threadId.startsWith('new-') ? [] : history };
    case 'resume': presence[payload.threadId] = { owned: true, resumeSafe: true }; return { presence: presence[payload.threadId] };
    case 'release': delete presence[payload.threadId]; return { note: '已释放预览会话' };
    case 'presence': return { presence };
    case 'settings': return {};
    case 'sync': return { unchanged: true, revision: 'preview', observation: { source: 'history', verified: false, state: 'unknown', activeFlags: [] } };
    case 'file.preview': { const response = await fetch('/mock-file-preview', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal }); const result = await response.json(); if (!response.ok) throw new Error(result.error); return result; }
    case 'send': pendingApprovals = [{ requestId: 'preview-approval', threadId: payload.threadId, method: 'item/commandExecution/requestApproval', command: 'npm run check', cwd: workspace, reason: '确认后执行检查', available: ['accept', 'decline', 'cancel'] }]; return { turnId: 'preview-send' };
    case 'approval.decide': pendingApprovals = []; return {};
    case 'queue.add': return {};
    case 'queue.list': return { data: [] };
    case 'events': return new Promise((resolve, reject) => {
      const timer = setTimeout(() => resolve({ events: [], lastSeq: 0, pendingApprovals, presence }), 500);
      signal?.addEventListener('abort', () => { clearTimeout(timer); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true });
    });
    default: return {};
  }
};
const root = createRoot(document.getElementById('root'));
window.__ModuleLoader__ = { load(config) {
  const plugin = config.factory(id => { if (id === 'react') return React; throw new Error(id); });
  plugin.apply({
    connection: { rpc: { call: async (_path, _endpoint, { method, payload }, signal) => ({ result: { ok: true, value: await rpc(method, payload, signal) } }) } },
    slots: { inject: (_name, fn) => fn(), register(options, component) { if (options.name === 'main') root.render(React.createElement(component)); return () => {}; } },
    effect: fn => fn(),
  });
} };
await import('/plugin.js');

if (showcase) {
  const observer = new MutationObserver(() => {
    const first = document.querySelector('.cp-thread[title^=审查]');
    if (first) { observer.disconnect(); first.click(); }
  });
  observer.observe(document.getElementById('root'), { childList: true, subtree: true });
}
