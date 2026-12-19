// Directory order determines the default cwd, not project identity.
export function projectKey({ name, roots }) {
  return JSON.stringify([name.trim(), [...new Set(roots)].sort()]);
}

export const MAX_PROJECT_ROOTS = 64;

export function planMerge(state, source, target) {
  const roots = [...new Set([...target.roots, ...source.roots])];
  if (roots.length > MAX_PROJECT_ROOTS)
    return { error: '合并后工作目录超过 ' + MAX_PROJECT_ROOTS + ' 个，请先精简目录' };
  const key = projectKey({ name: target.name, roots });
  if (state.projects.some((p) => p.id !== source.id && p.id !== target.id && projectKey(p) === key))
    return { error: '合并后会与其他同名项目重复，请先修改目标项目名称' };
  const moved = Object.values(state.assignments).filter((id) => id === source.id).length;
  return { roots, moved };
}

// A native project id is deliberately never consulted. An explicit move (even
// to Recent) takes priority over the most specific matching MEK directory.
export function projectFor(state, thread) {
  const links = state.assignments || {};
  if (Object.hasOwn(links, thread.id)) return links[thread.id];
  const cwd = thread.cwd?.replace(/\/+$/, '') || '';
  let best = null,
    length = 0;
  for (const project of state.projects) {
    for (const root of project.roots) {
      if (root.length >= length && (cwd === root || cwd.startsWith(root + '/'))) {
        // A shared directory alone cannot identify a project (including for bulk archive).
        best = root.length === length ? null : project.id;
        length = root.length;
      }
    }
  }
  return best;
}
