import { DatabaseSync } from 'node:sqlite';
import { createReadStream } from 'node:fs';
import { readdir, stat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { acp } from './protocols.js';

// Only inspect Claude Code's direct JSONL children for the exact requested cwd.
// The filename encoding is lossy; the in-record directory is authoritative.
async function claudeTurns(file, cwd, preview) {
  const stream = createReadStream(file, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  const turns = [];
  try {
    for await (const line of lines) {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (!entry.cwd || (cwd && entry.cwd !== cwd) || entry.isSidechain || entry.isMeta) continue;
      const content = entry.message?.content;
      const text =
        typeof content === 'string'
          ? content
          : Array.isArray(content)
            ? content
                .filter((b) => b.type === 'text')
                .map((b) => b.text)
                .join('\n')
            : '';
      if (!text) continue;
      if (entry.type === 'user') {
        turns.push({ prompt: text, text: '', tools: [] });
        if (preview) return [{ prompt: text, cwd: entry.cwd }];
      } else if (entry.type === 'assistant' && turns.length) turns.at(-1).text += text;
    }
  } finally {
    lines.close();
    stream.destroy();
  }
  return turns;
}

// Antigravity stores desktop and CLI sessions separately. Never accept CLI
// options or a data path from the client, including on subsequent attaches.
export function historySpec(spec, item) {
  if (spec.id !== 'agy' || !item.desktop) return spec;
  return { ...spec, args: [...spec.args, '--app-data-dir', 'antigravity'] };
}

function localPath(path) {
  if (typeof path !== 'string') return '';
  if (path.startsWith('file:')) {
    try {
      return fileURLToPath(path);
    } catch {
      return '';
    }
  }
  return isAbsolute(path) ? path : '';
}

async function listAcp(spec, cwd, cursor, desktop, dirsOnly) {
  const proc = acp(
    historySpec(spec, { desktop }),
    { cwd: cwd || spec.env?.HOME || homedir() },
    { closed() {} },
  );
  try {
    const page = await proc.list(cursor, !cwd, dirsOnly);
    const rows = [];
    for (const s of page.sessions) {
      const path = localPath(s.cwd);
      if (!path || (cwd && path !== cwd) || typeof s.sessionId !== 'string' || !s.sessionId) continue;
      rows.push({
        nativeId: s.sessionId,
        title: s.title || s.sessionId,
        cwd: path,
        desktop,
        updatedAt: Date.parse(s.updatedAt) / 1000 || 0,
      });
    }
    return { rows, cursor: page.nextCursor };
  } finally {
    proc.close();
  }
}

async function acpPage(spec, cwd, cursor, dirsOnly = false) {
  if (spec.id !== 'agy' || spec.args.some((arg) => /^--app[-_]data[-_]dir(=|$)/.test(arg)))
    return listAcp(spec, cwd, cursor, false, dirsOnly);
  const cursors = cursor ? JSON.parse(cursor) : [null, null];
  const pages = await Promise.allSettled(
    [false, true].map((desktop, i) =>
      cursors[i] === false ? null : listAcp(spec, cwd, cursors[i], desktop, dirsOnly),
    ),
  );
  const sessions = new Map(),
    errors = [],
    next = [false, false];
  for (const [i, page] of pages.entries()) {
    if (page.status === 'rejected') {
      errors.push((i ? 'Antigravity' : 'agy CLI') + '：' + page.reason.message);
    } else if (page.value) {
      next[i] = page.value.cursor || false;
      for (const row of page.value.rows) if (!sessions.has(row.nativeId)) sessions.set(row.nativeId, row);
    }
  }
  if (!sessions.size && errors.length && !next.some(Boolean)) throw new Error(errors.join('；'));
  return {
    rows: [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt),
    cursor: next.some(Boolean) ? JSON.stringify(next) : null,
    warning: errors.join('；'),
  };
}

async function entries(dir) {
  return readdir(dir, { withFileTypes: true }).catch((err) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
}

// Gemini CLI can advertise session/load without session/list. Read the local
// project index and only the public message fields of direct session files.
async function geminiProjects(spec) {
  const base = join(
    spec.env?.GEMINI_CLI_HOME || process.env.GEMINI_CLI_HOME || spec.env?.HOME || homedir(),
    '.gemini',
  );
  const raw = await readFile(join(base, 'projects.json'), 'utf8').catch((err) => {
    if (err.code === 'ENOENT') return '{}';
    throw err;
  });
  const folders = new Map();
  for (const [cwd, slug] of Object.entries(JSON.parse(raw).projects || {})) {
    if (isAbsolute(cwd) && typeof slug === 'string' && /^[\w.-]+$/.test(slug) && !['.', '..'].includes(slug))
      folders.set(cwd, join(base, 'tmp', slug, 'chats'));
  }
  return folders;
}

async function geminiSession(file) {
  const raw = await readFile(file, 'utf8');
  let session, messages;
  if (file.endsWith('.jsonl')) {
    const records = raw
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    session = records.shift();
    messages = records;
  } else {
    session = JSON.parse(raw);
    messages = session.messages;
  }
  const turns = [];
  for (const message of messages || []) {
    if (!['user', 'gemini'].includes(message.type)) continue;
    const content = message.content;
    const text =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content
              .filter((part) => !part.thought && typeof part.text === 'string')
              .map((part) => part.text)
              .join('\n')
          : '';
    if (!text) continue;
    if (message.type === 'user') turns.push({ prompt: text, text: '', tools: [] });
    else if (turns.length) turns.at(-1).text += text;
  }
  return { nativeId: session?.sessionId, turns };
}

async function geminiPage(spec, cwd, cursor) {
  const files = [];
  for (const [path, dir] of await geminiProjects(spec)) {
    if (cwd && cwd !== path) continue;
    for (const entry of await entries(dir)) {
      if (!entry.isFile() || !/^session-.*\.jsonl?$/.test(entry.name)) continue;
      const file = join(dir, entry.name);
      files.push({ file, cwd: path, updatedAt: (await stat(file)).mtimeMs / 1000 });
    }
  }
  const rows = [];
  const start = Number(cursor) || 0;
  let skipped = 0;
  for (const item of files.sort((a, b) => b.updatedAt - a.updatedAt).slice(start, start + 30)) {
    try {
      const { nativeId, turns } = await geminiSession(item.file);
      if (typeof nativeId === 'string' && nativeId && turns.length)
        rows.push({ ...item, nativeId, title: turns[0].prompt.slice(0, 80) });
    } catch {
      skipped++;
    }
  }
  return {
    rows,
    cursor: start + 30 < files.length ? String(start + 30) : null,
    warning: skipped ? skipped + ' 条记录暂不可读' : '',
  };
}

export async function discover(spec, cwd, cursor) {
  if (spec.id === 'gemini') return geminiPage(spec, cwd, cursor);
  if (spec.id !== 'claude') return acpPage(spec, cwd, cursor);
  const root =
    spec.env?.CLAUDE_CONFIG_DIR ||
    process.env.CLAUDE_CONFIG_DIR ||
    join(spec.env?.HOME || homedir(), '.claude');
  const parent = join(root, 'projects');
  const names = cwd
    ? [cwd.replace(/[^a-zA-Z0-9]/g, '-')]
    : (await entries(parent)).filter((d) => d.isDirectory()).map((d) => d.name);
  const records = [];
  for (const name of names) {
    for (const file of await entries(join(parent, name))) {
      if (file.isFile() && /^[\da-f-]{36}\.jsonl$/i.test(file.name))
        records.push({ nativeId: file.name.slice(0, -6), file: join(parent, name, file.name) });
    }
  }
  for (let i = 0; i < records.length; i += 32) {
    await Promise.all(
      records.slice(i, i + 32).map(async (record) => {
        record.updatedAt = (await stat(record.file)).mtimeMs / 1000;
      }),
    );
  }
  const start = Number(cursor) || 0;
  const rows = [];
  for (const record of records.sort((a, b) => b.updatedAt - a.updatedAt).slice(start, start + 30)) {
    const [first] = await claudeTurns(record.file, cwd, true);
    if (first && isAbsolute(first.cwd))
      rows.push({ ...record, cwd: first.cwd, title: first.prompt.slice(0, 80) });
  }
  return { rows, cursor: start + 30 < records.length ? String(start + 30) : null };
}

// OpenCode v2 cannot always replay a moved workspace through ACP. Only
// read messages for a session previously returned by this adapter's list.
function openCodeSnapshot(spec, cwd, nativeId) {
  const root =
    spec.env?.XDG_DATA_HOME || process.env.XDG_DATA_HOME || join(spec.env?.HOME || homedir(), '.local/share');
  const db = new DatabaseSync(join(root, 'opencode', 'opencode.db'), { readOnly: true });
  try {
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON; PRAGMA busy_timeout = 150');
    const rows = db.prepare(`SELECT m.type,m.data FROM session_message m
      JOIN session_v2 s ON s.id=m.session_id
      WHERE s.id=? AND s.directory=? AND m.type IN ('user','assistant') ORDER BY m.seq`);
    const turns = [];
    for (const row of rows.iterate(nativeId, cwd)) {
      const data = JSON.parse(row.data);
      if (row.type === 'user') turns.push({ prompt: data.text || '（附件）', text: '', tools: [] });
      else if (turns.length && Array.isArray(data.content)) {
        const text = data.content
          .filter((p) => p.type === 'text' && typeof p.text === 'string')
          .map((p) => p.text)
          .join('');
        if (text) turns.at(-1).text += text + '\n';
      }
    }
    return turns;
  } finally {
    db.close();
  }
}

export async function importTurns(spec, cwd, item) {
  if (spec.id === 'gemini') {
    const record = await geminiSession(item.file);
    if (record.nativeId !== item.nativeId) throw new Error('历史已变化，请重新查询');
    return record.turns;
  }
  if (spec.id === 'claude') return claudeTurns(item.file, cwd, false);
  if (spec.id === 'opencode' && item.missing) {
    try {
      const saved = openCodeSnapshot(spec, cwd, item.nativeId);
      if (saved.length) return saved;
    } catch {
      /* Other storage versions can still replay over ACP. */
    }
  }
  const turns = [];
  const proc = acp(
    historySpec(spec, item),
    { cwd, nativeId: item.nativeId, launchDirectory: item.missing ? spec.env?.HOME || homedir() : undefined },
    {
      closed() {},
      models() {},
      replay(kind, text) {
        if (kind === 'user_message_chunk') turns.push({ prompt: text, text: '', tools: [] });
        if (kind === 'agent_message_chunk' && turns.length) turns.at(-1).text += text;
      },
    },
  );
  try {
    await proc.open();
    return turns;
  } finally {
    proc.close();
  }
}

export async function directories(spec, cursor) {
  if (spec.id === 'gemini') return { dirs: [...(await geminiProjects(spec)).keys()] };
  const home = spec.env?.HOME || homedir();
  if (spec.id === 'claude') {
    const root = spec.env?.CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR;
    const path = root ? join(root, '.claude.json') : join(home, '.claude.json');
    const content = await readFile(path, 'utf8').catch((err) => {
      if (err.code === 'ENOENT') return '{}';
      throw err;
    });
    return { dirs: Object.keys(JSON.parse(content).projects || {}) };
  }
  const page = await acpPage(spec, null, cursor, true);
  return { dirs: page.rows.map((row) => row.cwd), cursor: page.cursor, warning: page.warning };
}
