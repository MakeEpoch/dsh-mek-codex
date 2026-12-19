import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry } from '../host/agents/registry.js';

test('operations route by engine even for identical native ids and do not leak config', async () => {
  const r = createRegistry();
  for (const id of ['one', 'two'])
    r.register({
      id,
      name: id,
      secret: 'private',
      health: () => ({ available: true }),
      service: { send: async ({ threadId }) => ({ text: id + threadId }) },
    });
  assert.throws(() => r.register({ id: 'two' }));
  assert.equal(r.catalog()[0].secret, undefined);
  assert.equal((await r.bridge.send({ agentId: 'two', threadId: 'x' })).text, 'twox');
  await assert.rejects(r.bridge.queue({ agentId: 'two' }), { code: 'unsupported' });
  await assert.rejects(r.bridge.send({}), { code: 'unknown-agent' });
});

import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codexExecutable } from '../host/agents/executable.js';

test('ignore the uv comic server without executing it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mek-bins-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const wrong = join(dir, 'uv/tools/codex/bin');
  const right = join(dir, 'node/bin');
  for (const bin of [wrong, right]) {
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'codex'), 'exit 1', { mode: 0o700 });
  }
  symlinkSync(join(wrong, 'codex'), join(dir, 'codex'));
  assert.equal(codexExecutable(undefined, dir + ':' + right), join(right, 'codex'));
});
