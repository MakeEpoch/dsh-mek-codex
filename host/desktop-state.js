import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const ROOT_KEYS = [
  'electron-renderer-content-owner', 'local-projects', 'app-server-project-id-by-legacy-project-id-by-host',
  'pinned-project-ids', 'pinned-thread-ids', 'project-order', 'sidebar-project-thread-orders',
  'projectless-thread-ids', 'thread-project-assignments',
];
const OWNER_KEYS = ['selected-project', 'app-server-projects-migration-by-host', 'app-server-migrated-pinned-thread-ids-by-host'];
const ATOM_KEYS = [
  'sidebar-custom-sections-v3', 'unified-sidebar-project-order-v1', 'unified-sidebar-pinned-order-v1',
  'app-server-pinned-thread-order-v1', 'flat-project-sidebar-preferences-v1',
];
export const PROJECT_EXPANDED_PREFIX = 'sidebar-project-expanded-v1-codex:';

function readSqliteState(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 100; BEGIN');
    const read = (scope, keys, prefix = null) => Object.fromEntries(db.prepare(
      `SELECT key, value FROM settings WHERE scope = ? AND (key IN (${keys.map(() => '?').join(', ')}) OR key GLOB ?)`,
    ).all(scope, ...keys, prefix && `${prefix}*`).map(({ key, value }) => [key, JSON.parse(value)]));

    const state = read('global', ROOT_KEYS);
    const owner = state['electron-renderer-content-owner'];
    state['electron-persisted-atom-state'] = read('atom', ATOM_KEYS, PROJECT_EXPANDED_PREFIX);
    if (typeof owner === 'string' && owner) {
      const scope = `electron-owner-atoms:${owner}`;
      state[scope] = read(scope, ATOM_KEYS, PROJECT_EXPANDED_PREFIX);
      Object.assign(state, read('global', OWNER_KEYS.map(key => `electron-owner-value:${key}:${owner}`)));
    }
    return state;
  } finally {
    db.close();
  }
}

export async function readDesktopState(codexHome, globalStateFile, warnings) {
  if (!globalStateFile) {
    try {
      return readSqliteState(join(codexHome, '.codex-global-state.sqlite'));
    } catch (error) {
      // SQLite uses SQLITE_CANTOPEN for missing files as well as unreadable ones.
      if (error.errcode !== 14) warnings.push('桌面导航数据库暂不可读，尝试读取旧版设置');
    }
  }
  try {
    const text = await readFile(globalStateFile ?? join(codexHome, '.codex-global-state.json'), 'utf8');
    if (Buffer.byteLength(text) > 16 * 1024 * 1024) throw new Error('too-large');
    const state = JSON.parse(text);
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('invalid-state');
    return state;
  } catch (error) {
    if (error.code !== 'ENOENT') warnings.push('桌面导航设置暂不可读');
    return {};
  }
}
