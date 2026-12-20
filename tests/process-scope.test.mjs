import assert from 'node:assert/strict';
import test from 'node:test';
import { scopeCommand, scopeEnabled } from '../host/process-scope.js';

test('agent scopes stay out of the dsh-web cgroup and keep their own memory cap', () => {
  const previous = process.env.MEK_AGENT_MEMORY_MAX;
  process.env.MEK_AGENT_MEMORY_MAX = '8G';
  try {
    const scoped = scopeCommand('/usr/bin/codex', ['app-server', '--stdio'], 'codex');
    assert.equal(scoped.command, 'systemd-run');
    assert.match(scoped.unit, /^mek-codex-\d+-[0-9a-f]+\.scope$/);
    assert.ok(scoped.args.includes('--slice=app.slice'));
    assert.ok(scoped.args.includes('--property=PartOf=dsh-web.service'));
    assert.ok(scoped.args.includes('--property=BindsTo=dsh-web.service'));
    assert.ok(scoped.args.includes('--property=MemoryMax=8G'));
    assert.ok(scoped.args.includes('--property=MemorySwapMax=0'));
    assert.deepEqual(scoped.args.slice(-4), ['--', '/usr/bin/codex', 'app-server', '--stdio']);
    assert.equal(scoped.args.some((arg) => arg.includes('dsh-web.service.scope') || arg.includes('--slice=dsh-web')), false);
  } finally {
    if (previous == null) delete process.env.MEK_AGENT_MEMORY_MAX;
    else process.env.MEK_AGENT_MEMORY_MAX = previous;
  }
});

test('MEK_PROCESS_SCOPE=0 keeps the direct child process', () => {
  const previous = process.env.MEK_PROCESS_SCOPE;
  process.env.MEK_PROCESS_SCOPE = '0';
  try {
    assert.equal(scopeEnabled(), false);
  } finally {
    if (previous == null) delete process.env.MEK_PROCESS_SCOPE;
    else process.env.MEK_PROCESS_SCOPE = previous;
  }
});
