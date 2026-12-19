import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { realpathSync, mkdirSync } from 'node:fs';
import { join, isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { StateStore } from '../state.js';

const execute = promisify(execFile);
async function git(dir, ...args) {
  const { stdout } = await execute('git', ['-C', dir, ...args], { timeout: 30000, maxBuffer: 1024 * 1024 });
  return stdout.trimEnd();
}
const branch = (dir) => git(dir, 'symbolic-ref', '--short', 'HEAD');
const head = (dir) => git(dir, 'rev-parse', 'HEAD');
const dirty = (dir, ignored = false) =>
  git(dir, 'status', '--porcelain', '--untracked-files=all', ...(ignored ? ['--ignored'] : []));

export function createWorkspaces(stateDir, occupied) {
  const root = join(stateDir, 'workspaces');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const store = new StateStore(root);
  let busy = false;
  function lookup(id) {
    const item = store.get(id);
    if (!item.id || item.closed || item.id !== id) throw new Error('找不到受管工作空间');
    return item;
  }
  async function check(item) {
    const { parent, path, target, name } = item;
    if (
      realpathSync(path) !== path ||
      realpathSync(parent) !== parent ||
      (await branch(parent)) !== target ||
      (await branch(path)) !== name ||
      (await git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir')) !==
        (await git(parent, 'rev-parse', '--path-format=absolute', '--git-common-dir'))
    ) {
      throw new Error('仓库位置或分支已变化，保留工作空间');
    }
  }
  async function inspect({ id }) {
    const item = lookup(id);
    await check(item);
    const { parent, path } = item;
    const [base, tip, changes, local, parentChanges] = await Promise.all([
      head(parent),
      head(path),
      git(path, 'diff', '--no-ext-diff', '--no-textconv', await head(parent), '--'),
      dirty(path, true),
      dirty(parent),
    ]);
    return { ...item, base, tip, changes, local, parentChanges, occupied: occupied([parent, path]) };
  }
  async function mutate({ action, cwd, id, base, tip }) {
    if (busy) throw new Error('正在操作工作空间');
    busy = true;
    try {
      if (action === 'create') {
        if (!isAbsolute(cwd)) throw new Error('需要绝对路径');
        const parent = realpathSync(cwd);
        if ((await git(parent, 'rev-parse', '--show-toplevel')) !== parent) throw new Error('请使用 Git 仓库根目录');
        const target = await branch(parent);
        const key = randomUUID();
        const path = join(realpathSync(root), key);
        const name = 'mek/' + key;
        await git(parent, 'worktree', 'add', '-b', name, path, 'HEAD');
        store.set(key, { id: key, parent, path, name, target });
        return lookup(key);
      }
      if (action !== 'merge') throw new Error('不支持的操作');
      const item = await inspect({ id });
      if (item.base !== base || item.tip !== tip) throw new Error('提交已变化，请重新预览');
      if (item.local || item.parentChanges || item.occupied) throw new Error('请先结束任务并处理未提交或忽略的文件');
      const { path, parent, name } = item;
      // Never reset, force-remove, delete unrelated branches or resolve conflicts automatically.
      await git(parent, 'merge', '--ff-only', '--no-overwrite-ignore', tip);
      await check(item);
      await git(parent, 'merge-base', '--is-ancestor', tip, 'HEAD');
      if ((await head(path)) !== tip || (await dirty(path, true)) || occupied([parent, path])) {
        throw new Error('请核实合并结果，已保留工作空间');
      }
      await git(parent, 'worktree', 'remove', path);
      store.set(id, { closed: true });
      await git(parent, 'branch', '-d', name);
      return { merged: tip };
    } finally {
      busy = false;
    }
  }
  return {
    list: () => Object.values(store.data.threads).filter((w) => !w.closed),
    inspect,
    mutate,
  };
}
