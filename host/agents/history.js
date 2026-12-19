import { createReadStream } from 'node:fs';
import { readdir, stat, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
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
      if (entry.cwd !== cwd || entry.isSidechain || entry.isMeta) continue;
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
        if (preview) break;
      } else if (entry.type === 'assistant' && turns.length) turns.at(-1).text += text;
    }
  } finally {
    lines.close();
    stream.destroy();
  }
  return turns;
}

export async function discover(spec, cwd, cursor) {
  if (spec.id !== 'claude') {
    const proc = acp(spec, { cwd }, { closed() {} });
    try {
      const page = await proc.list(cursor);
      return {
        rows: page.sessions
          .filter((s) => s.cwd === cwd && typeof s.sessionId === 'string')
          .map((s) => ({
            nativeId: s.sessionId,
            title: s.title || s.sessionId,
            updatedAt: Date.parse(s.updatedAt) / 1000 || 0,
          })),
        cursor: page.nextCursor,
      };
    } finally {
      proc.close();
    }
  }
  const root =
    spec.env?.CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || join(spec.env?.HOME || homedir(), '.claude');
  const dir = join(root, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  const files = await readdir(dir, { withFileTypes: true }).catch((err) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  const records = await Promise.all(
    files
      .filter((f) => f.isFile() && /^[\da-f-]{36}\.jsonl$/i.test(f.name))
      .map(async (f) => {
        const file = join(dir, f.name);
        return { nativeId: f.name.slice(0, -6), updatedAt: (await stat(file)).mtimeMs / 1000, file };
      }),
  );
  const start = Number(cursor) || 0;
  const rows = [];
  for (const record of records.sort((a, b) => b.updatedAt - a.updatedAt).slice(start, start + 30)) {
    const [first] = await claudeTurns(record.file, cwd, true);
    if (first) rows.push({ ...record, title: first.prompt.slice(0, 80) });
  }
  return { rows, cursor: start + 30 < records.length ? String(start + 30) : null };
}

export async function importTurns(spec, cwd, item) {
  if (spec.id === 'claude') return claudeTurns(item.file, cwd, false);
  const turns = [];
  const proc = acp(
    spec,
    { cwd, nativeId: item.nativeId },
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
  const proc = acp(spec, { cwd: home }, { closed() {} });
  try {
    const page = await proc.list(cursor, true);
    return { dirs: page.sessions.map((s) => s.cwd), cursor: page.nextCursor };
  } finally {
    proc.close();
  }
}
