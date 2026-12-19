import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { createRegistry } from '../host/agents/registry.js';
import { createSessions } from '../host/agents/sessions.js';

const home = mkdtempSync(join(tmpdir(), 'mek-smoke-'));
const server = createServer(async (req, res) => {
  let data = '';
  for await (const chunk of req) data += chunk;
  if (req.url.includes('enerateContent')) {
    const answer = JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'MEK_OK' }], role: 'model' }, finishReason: 'STOP', index: 0 }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 3, totalTokenCount: 13 },
    });
    if (req.url.includes('streamGenerate'))
      res.writeHead(200, { 'content-type': 'text/event-stream' }).end('data: ' + answer + '\n\n');
    else res.writeHead(200, { 'content-type': 'application/json' }).end(answer);
    return;
  }
  if (!req.url.includes('/messages') && !req.url.includes('/chat/completions')) {
    res.writeHead(404).end();
    return;
  }
  const model = JSON.parse(data).model;
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  function event(type, fields) {
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n');
  }
  if (req.url.includes('/messages')) {
    event('message_start', {
      message: {
        type: 'message',
        id: 'msg_test',
        model,
        role: 'assistant',
        content: [],
        stop_reason: null,
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    });
    event('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'MEK_OK' } });
    event('content_block_stop', { index: 0 });
    event('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 4 } });
    event('message_stop', {});
  } else {
    for (const content of ['MEK_OK', ''])
      res.write(
        'data: ' +
          JSON.stringify({
            id: 'chatcmpl-test',
            model,
            object: 'chat.completion.chunk',
            created: 123,
            choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: content ? null : 'stop' }],
          }) +
          '\n\n',
      );
    res.write('data: [DONE]\n\n');
  }
  res.end();
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = 'http://127.0.0.1:' + server.address().port;
mkdirSync(join(home, '.pi', 'agent'), { recursive: true });
writeFileSync(
  join(home, '.pi', 'agent', 'models.json'),
  JSON.stringify({
    providers: {
      local: {
        baseUrl: url + '/v1',
        api: 'openai-completions',
        apiKey: 'test',
        models: [{ id: 'test', name: 'Test' }],
      },
    },
  }),
);
writeFileSync(
  join(home, '.pi', 'agent', 'settings.json'),
  JSON.stringify({ defaultProvider: 'local', defaultModel: 'test', quietStartup: true }),
);
const env = {
  PI_SKIP_VERSION_CHECK: '1',
  GEMINI_API_KEY: 'test',
  GOOGLE_GEMINI_BASE_URL: url,
  HOME: home,
  XDG_CONFIG_HOME: home,
  XDG_CACHE_HOME: home,
  XDG_DATA_HOME: home,
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  ANTHROPIC_BASE_URL: url,
  ANTHROPIC_API_KEY: 'test',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  OPENCODE_CONFIG: join(home, 'opencode.json'),
  OPENCODE_DISABLE_AUTOUPDATE: 'true',
  OPENCODE_DISABLE_MODELS_FETCH: 'true',
};
writeFileSync(
  env.OPENCODE_CONFIG,
  JSON.stringify({
    model: 'local/test',
    small_model: 'local/test',
    enabled_providers: ['local'],
    provider: {
      local: {
        npm: '@ai-sdk/openai-compatible',
        name: 'Local',
        options: { baseURL: url + '/v1', apiKey: 'test' },
        models: { test: { name: 'test' } },
      },
    },
  }),
);
const r = createRegistry();
const state = createSessions(r, home, {
  agents: {
    claude: { command: process.env.CLAUDE_BIN || 'claude', env },
    opencode: { env },
    pi: { env },
    gemini: { env },
  },
});
try {
  for (const agentId of process.argv.slice(2)) {
    const { threadId } = await r.bridge.create({ agentId, cwd: home });
    const target = { agentId, threadId };
    for (let i = 1; i <= 2; i++) {
      const task = {
        ...target,
        text: 'Reply MEK_OK',
        requestId: String(i),
        model: agentId === 'opencode' ? 'local/test' : agentId === 'claude' ? 'sonnet' : undefined,
      };
      const result = await r.bridge.send(task);
      for (let j = 0; j < 200 && state.read(target).running; j++) await wait(150);
      const run = await r.bridge.readTurn({ ...target, turnId: result.turnId });
      console.log(agentId, i, run.status, run.text.slice(0, 100), run.error);
      assert.equal(run.status, 'completed');
      assert.equal(run.text, 'MEK_OK');
      state.update({ ...target, action: 'release' });
      await r.get(agentId).service.attach(target);
    }
    if (['pi', 'gemini'].includes(agentId)) continue;
    const origin = r.get(agentId).service;
    const page = await origin.discover({ cwd: home });
    assert.ok(
      page.rows.some((s) => s.known),
      'native session discovery',
    );
    mkdirSync(join(home, '.claude'), { recursive: true });
    const second = createRegistry();
    const mirror = createSessions(second, join(home, '.claude'), {
      agents: { claude: { command: process.env.CLAUDE_BIN, env }, opencode: { env }, pi: { env }, gemini: { env } },
    });
    try {
      const api = second.get(agentId).service;
      const { rows } = await api.discover({ cwd: home });
      const imported = await api.import(rows[0]);
      const result = mirror.read({ ...imported, agentId });
      console.log(agentId, 'imported', result.turns.length);
      assert.ok(result.turns.some((t) => t.text.includes('MEK_OK')));
      assert.equal(result.owned, false);
    } finally {
      mirror.close();
    }
  }
} finally {
  state.close();
  server.close();
  rmSync(home, { recursive: true, force: true });
}
