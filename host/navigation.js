import { isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { PROJECT_EXPANDED_PREFIX, readDesktopState } from './desktop-state.js';

const PINNED_SECTION = 'Pinned';
const strings = value => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];

// Read-only projection of Codex navigation. Only registered projects are projects;
// execution directories and similar names never establish project membership.
export function desktopNavigation(state = {}, codexHome = join(homedir(), '.codex')) {
  const host = `local:${resolve(codexHome)}`;
  const hostMap = state['app-server-project-id-by-legacy-project-id-by-host']?.[host] ?? {};
  const projectId = id => typeof id === 'string' ? hostMap[id] ?? id : null;
  const owner = state['electron-renderer-content-owner'];
  const ownerValue = key => (owner && state[`electron-owner-value:${key}:${owner}`]) ?? state[key];
  const atom = { ...state['electron-persisted-atom-state'], ...state[`electron-owner-atoms:${owner}`] };
  const normalizeKey = key => {
    if (key.startsWith('codex:project:')) return `project:${projectId(key.slice('codex:project:'.length))}`;
    if (key.startsWith('codex:thread:local:')) return `thread:${key.slice('codex:thread:local:'.length)}`;
    return null;
  };
  const pinned = new Set(strings(state['pinned-project-ids']).map(projectId));
  const pinnedThreads = new Set(strings(state['pinned-thread-ids']));
  const migratedPins = new Set(strings(ownerValue('app-server-migrated-pinned-thread-ids-by-host')?.[host]));
  const pinnedItems = strings(atom['unified-sidebar-pinned-order-v1']).map(normalizeKey).filter(Boolean);
  const nativePinOrder = strings(atom['app-server-pinned-thread-order-v1']);
  const projectless = new Set(strings(state['projectless-thread-ids']));
  const order = Array.isArray(atom['unified-sidebar-project-order-v1'])
    ? strings(atom['unified-sidebar-project-order-v1']).map(normalizeKey).filter(key => key?.startsWith('project:')).map(key => key.slice('project:'.length))
    : strings(state['project-order']).map(projectId);
  const expanded = Object.fromEntries(Object.entries(atom)
    .filter(([key, value]) => key.startsWith(PROJECT_EXPANDED_PREFIX) && typeof value === 'boolean')
    .map(([key, value]) => [projectId(key.slice(PROJECT_EXPANDED_PREFIX.length)), value]));
  const projectThreadOrders = Object.fromEntries(Object.entries(state['sidebar-project-thread-orders'] ?? {})
    .map(([id, value]) => [projectId(id), strings(value?.threadIds)]));
  const accounts = atom['sidebar-custom-sections-v3'] ?? {};
  // Never combine two accounts' sidebar layouts when the active one is unknown.
  const layouts = Object.values(accounts);
  const layout = accounts[owner] ?? (layouts.length === 1 ? layouts[0] : null);
  const sectionOrder = new Set(strings(layout?.sectionOrder));
  const collapsedSections = new Set(strings(layout?.collapsedSectionIds));
  const sectionsByKey = new Map((layout?.sections ?? []).filter(section => typeof section?.id === 'string')
    .map(section => [`custom:${section.id}`, {
      id: section.hostSectionIds?.local ?? `desktop:${section.id}`,
      name: section.name,
      items: strings(section.itemKeys).map(normalizeKey).filter(Boolean),
      collapsed: collapsedSections.has(section.id),
    }]));
  const sections = [...new Set([...sectionOrder, ...sectionsByKey.keys()])].map(key => sectionsByKey.get(key)).filter(Boolean);
  const projects = Object.values(state['local-projects'] ?? {}).filter(project => project && typeof project.id === 'string').map(project => ({
    id: projectId(project.id), nativeId: hostMap[project.id] ?? null,
    name: project.name || project.id, roots: Array.isArray(project.rootPaths) ? project.rootPaths.filter(path => typeof path === 'string') : [],
  }));
  const assignments = Object.fromEntries(Object.entries(state['thread-project-assignments'] ?? {}).filter(([, value]) => value?.projectKind === 'local' && typeof value.projectId === 'string').map(([id, value]) => [id, projectId(value.projectId)]));
  const sortMode = atom['flat-project-sidebar-preferences-v1']?.chatSortMode;
  const chatSort = ['created_at', 'recency_at'].includes(sortMode) ? sortMode : 'updated_at';
  return {
    projects, sections, pinned, pinnedThreads, migratedPins, pinnedItems, nativePinOrder, projectless, assignments, order,
    expanded, projectThreadOrders: ['created_at', 'recency_at', 'updated_at'].includes(sortMode) ? {} : projectThreadOrders, chatSort,
    sectionsMigrated: strings(layout?.appServerMigratedHostIds).includes('local'),
    projectsMigrated: ownerValue('app-server-projects-migration-by-host')?.[host]?.projectsMigrated === true,
    selectedProjectId: projectId(ownerValue('selected-project')?.projectId),
  };
}

export function mergeNavigation(nativeProjects, nativeSections, desktop) {
  const desktopProjects = nativeProjects === null ? desktop.projects
    : desktop.projectsMigrated ? [] : desktop.projects.filter(project => !project.nativeId);
  const projects = new Map(desktopProjects.map(project => [project.id, project]));
  for (const project of nativeProjects ?? []) {
    projects.set(project.id, { id: project.id, nativeId: project.id, name: project.name, roots: (project.roots ?? []).map(root => typeof root === 'string' ? root : root.path).filter(Boolean) });
  }
  const sections = new Map(desktop.sections.map(section => [section.id, section]));
  for (const { id, name } of nativeSections) {
    if (name !== PINNED_SECTION) sections.set(id, { ...sections.get(id), id, name });
  }
  const pinnedProjectOrder = [...desktop.pinned];
  const projectOrder = new Map(desktop.order.map((id, index) => [id, index]));
  const projectSections = new Map();
  for (const section of desktop.sections) {
    for (const key of section.items) {
      if (key.startsWith('project:')) projectSections.set(key.slice('project:'.length), section.id);
    }
  }
  const list = [...projects.values()].map((project, index) => ({ ...project,
    pinned: desktop.pinned.has(project.id),
    pinnedOrder: pinnedProjectOrder.indexOf(project.id),
    sectionId: projectSections.get(project.id) ?? null,
    expanded: desktop.expanded[project.id],
    threadOrder: desktop.projectThreadOrders[project.id],
    order: projectOrder.get(project.id) ?? desktop.order.length + index,
  })).sort((a, b) => a.order - b.order);
  return {
    projects: list, sections: [...sections.values()], pinnedItems: desktop.pinnedItems,
    pinThreadOrder: [...new Set([...desktop.nativePinOrder, ...desktop.pinnedThreads])],
    chatSort: desktop.chatSort, selectedProjectId: desktop.selectedProjectId,
  };
}

export function classifyThread(thread, snapshot, desktop, nativeSectionsAvailable = false) {
  const explicit = typeof thread.projectId === 'string' ? thread.projectId : null;
  const id = explicit ?? (desktop.projectless.has(thread.id) ? null : desktop.assignments[thread.id] ?? null);
  const project = snapshot.projects.find(project => project.id === id);
  const pinned = thread.section?.name === PINNED_SECTION
    || (desktop.pinnedThreads.has(thread.id) && !(nativeSectionsAvailable && desktop.migratedPins.has(thread.id)));
  const savedSection = !thread.section && !(nativeSectionsAvailable && desktop.sectionsMigrated)
    && snapshot.sections.find(section => section.items?.includes(`thread:${thread.id}`));
  const section = thread.section || savedSection;
  return {
    projectId: id,
    projectName: project?.name ?? null,
    projectMembership: explicit ? 'app-server' : desktop.projectless.has(thread.id) ? 'projectless' : desktop.assignments[thread.id] ? 'desktop' : 'unknown',
    pinned,
    section: !pinned && section ? { id: section.id, name: section.name } : null,
  };
}

export function createNavigation(runtime, config = {}, projectSidebar, mek) {
  const codexHome = config.codexHome || process.env.CODEX_HOME || join(homedir(), '.codex');
  let cached; let expires = 0; let loading;
  async function load() {
    const warnings = [];
    const desktop = desktopNavigation(await readDesktopState(codexHome, config.globalStateFile, warnings), codexHome);
    async function pages(method) {
      const data = []; let cursor; let complete = true;
      for (let page = 0; page < 20; page++) {
        const result = await runtime.request(method, { limit: 100, ...(cursor ? { cursor } : {}) });
        if (Array.isArray(result?.data)) data.push(...result.data);
        else complete = false;
        cursor = result?.nextCursor;
        if (!cursor) return { data, complete };
      }
      warnings.push('导航目录未全部加载'); return { data, complete: false };
    }
    const [projects, sections] = await Promise.allSettled([mek ? {data:[],complete:true} : pages('project/list'), pages('threadSection/list')]);
    const nativeProjects = projects.status === 'fulfilled' ? projects.value.data : null;
    const nativeSections = sections.status === 'fulfilled' ? sections.value.data : [];
    if (projects.status === 'rejected' && !desktop.projects.length) warnings.push('项目目录不可用，聊天暂列在最近中');
    const base = { ...mergeNavigation(nativeProjects, nativeSections, desktop), warnings, available: projects.status === 'fulfilled' || desktop.projects.length > 0, source: projects.status === 'fulfilled' ? 'app-server+desktop' : 'desktop' };
    const value = projectSidebar ? projectSidebar.apply(base) : base;
    const classify = thread => {
      const native = classifyThread(thread, value, desktop, sections.status === 'fulfilled');
      if (!mek) return native;
      const projectId = mek.resolve(thread);
      return { pinned:native.pinned, section:null, projectId, projectMembership:'mek',
        projectName:projectId ? mek.get(projectId).name : null };
    };
    let sidebarThreads;
    return {
      value, classify,
      projectIdForRoot(cwd) {
        if (projects.status !== 'fulfilled' || !projects.value.complete) return null;
        const path = resolve(cwd);
        const matches = value.projects.filter(project => project.roots.some(root => typeof root === 'string' && isAbsolute(root) && resolve(root) === path));
        return matches.length === 1 ? matches[0].nativeId : null;
      },
      // Restore explicit sidebar entries independently of the recent-page cursor.
      sidebarThreads: () => sidebarThreads ??= loadSidebarThreads(mek ? nativeSections.filter(section=>section.name===PINNED_SECTION) : nativeSections, desktop, mek ? [] : value.projects, classify).finally(() => { sidebarThreads = undefined; }),
    };
  }

  async function loadSidebarThreads(nativeSections, desktop, projects, classify) {
    const projectIds = new Set(projects.map(project => project.id));
    const savedIds = new Set([
      ...desktop.pinnedThreads,
      ...desktop.sections.flatMap(section => section.items.filter(key => key.startsWith('thread:')).map(key => key.slice('thread:'.length))),
      ...Object.keys(desktop.assignments),
    ]);
    const legacyIds = [...savedIds].filter(id => {
      const membership = classify({ id });
      return membership.pinned || membership.section || projectIds.has(membership.projectId);
    });
    const requests = nativeSections.map(section => ({
      section, params: { sectionId: section.id, sortKey: 'section_position', sortDirection: 'asc' },
    }));
    for (let start = 0; start < legacyIds.length; start += 100) {
      requests.push({ params: { includedThreadIds: legacyIds.slice(start, start + 100) } });
    }
    const results = await Promise.allSettled(requests.map(async ({ section, params }) => {
      const result = await runtime.request('thread/list', { ...params, archived: false, limit: 100, useStateDbOnly: true });
      return (Array.isArray(result?.data) ? result.data : []).filter(thread => thread?.id && (section
        ? thread.section?.id === section.id
        : params.includedThreadIds.includes(thread.id)))
        .map((thread, index) => ({ thread, sectionPosition: section ? index : null, readState: result.readStates?.[thread.id] }));
    }));
    return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  }

  return {
    invalidate() {
      cached = null;
      loading = null;
    },
    async snapshot({ fresh = false } = {}) {
      if (!fresh && cached && Date.now() < expires) return cached;
      if (!loading) {
        const pending = load().then(value => {
          if (loading === pending) {
            cached = value;
            expires = Date.now() + 3000;
          }
          return value;
        }).finally(() => { if (loading === pending) loading = null; });
        loading = pending;
      }
      return loading;
    },
  };
}
