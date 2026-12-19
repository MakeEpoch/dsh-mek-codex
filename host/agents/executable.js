import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';

export function executable(cmd, path = process.env.PATH || '') {
  if (!cmd || typeof cmd !== 'string') return null;
  const candidates = isAbsolute(cmd)
    ? [cmd]
    : path
        .split(delimiter)
        .filter((dir) => isAbsolute(dir))
        .map((dir) => join(dir, cmd));
  for (const file of candidates) {
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch {
      /* next PATH entry */
    }
  }
  return null;
}

// The uv/Python comic server also publishes a 'codex' command and can
// open a network listener even for --version. Never probe it by execution.
export function codexExecutable(configured, path = process.env.PATH || '') {
  if (configured && configured !== 'codex') return configured;
  const dirs = [...path.split(delimiter), dirname(process.execPath)];
  for (const dir of dirs) {
    const file = executable('codex', dir);
    if (!file) continue;
    const resolved = realpathSync(file);
    if (/\/(?:uv\/tools|pipx\/venvs)\/codex\/bin\/codex$/.test(resolved)) continue;
    return file;
  }
  return null;
}
