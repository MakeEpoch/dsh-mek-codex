import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { RpcPeer } from '../transport.js';

function processLines(spec, cwd, args, line, closed) {
  const child = spawn(spec.command, args, {
    cwd,
    env: { ...process.env, ...spec.env },
    stdio: 'pipe',
    windowsHide: true,
  });
  const reader = createInterface({ input: child.stdout });
  reader.on('line', line);
  child.stderr.resume();
  child.stdin.on('error', closed);
  child.on('error', closed);
  child.once('close', (code) => closed(new Error(spec.name + ' 已退出 (' + code + ')，请检查登录和配置')));
  return {
    write(frame) {
      if (!child.stdin.writable) throw new Error('Agent 已断开');
      child.stdin.write(JSON.stringify(frame) + '\n');
    },
    close() {
      reader.close();
      child.stdin.end();
      if (child.exitCode === null && !child.signalCode) {
        child.kill();
        const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
        timer.unref();
        child.once('exit', () => clearTimeout(timer));
      }
    },
  };
}

const tool = (name, input) => [name, JSON.stringify(input ?? {}).slice(0, 4000)].join(' · ');

export function acp(spec, session, events) {
  let id = session.nativeId;
  let active = false;
  let cancelled = false;
  let modelKey;
  const peer = new RpcPeer((frame) => proc.write({ jsonrpc: '2.0', ...frame }));
  const proc = processLines(
    spec,
    session.cwd,
    spec.args,
    (line) => peer.onLine(line),
    (err) => {
      peer.close();
      events.closed(err);
    },
  );
  function options(info) {
    const option = info.configOptions?.find((o) => o.category === 'model' || o.id === 'model');
    if (option && Array.isArray(option.options)) {
      modelKey = option.id;
      events.models(
        option.options.flatMap((o) => o.options ?? [o]).map((o) => o.value),
        option.currentValue,
      );
    } else if (info.models)
      events.models(
        info.models.availableModels.map((o) => o.modelId),
        info.models.currentModelId,
      );
  }
  peer.onNotification((method, params) => {
    if (method !== 'session/update' || params.sessionId !== id) return;
    const u = params.update;
    if (u?.sessionUpdate === 'config_option_update' && events.models) options(u);
    if (!active) {
      if (u?.content?.type === 'text') events.replay?.(u.sessionUpdate, u.content.text);
      return;
    }
    if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') events.text(u.content.text);
    if (u?.sessionUpdate === 'tool_call') events.tool(u.title || u.kind);
  });
  peer.onRequest((key, method, params) => {
    if (method !== 'session/request_permission' || params.sessionId !== id || !active)
      return peer.respondError(key, -32601, 'Unsupported request');
    const choices = (params.options ?? []).filter((o) => ['allow_once', 'reject_once'].includes(o.kind));
    events.ask(
      tool(params.toolCall?.title, params.toolCall?.rawInput),
      choices.map((o) => ({ id: o.optionId, label: o.name })),
      (answer) =>
        peer.respond(key, {
          outcome: answer == null ? { outcome: 'cancelled' } : { outcome: 'selected', optionId: answer },
        }),
    );
  });
  return {
    async list(cursor) {
      const hello = await peer.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
      if (!hello.agentCapabilities?.sessionCapabilities?.list || !hello.agentCapabilities?.loadSession)
        throw new Error('该 ACP 不支持列出并恢复历史');
      return peer.request('session/list', { cwd: session.cwd, ...(cursor ? { cursor } : {}) });
    },
    async open() {
      const hello = await peer.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: {},
        clientInfo: { name: 'mek-agents', version: '1' },
      });
      const supports = hello.agentCapabilities?.loadSession;
      if (id && !supports) throw new Error('此 ACP 不支持恢复原会话，请新建聊天');
      const info = await peer.request(id ? 'session/load' : 'session/new', {
        cwd: session.cwd,
        mcpServers: [],
        ...(id ? { sessionId: id } : {}),
      });
      id ||= info.sessionId;
      if (!id) throw new Error('ACP 未返回会话 ID');
      options(info);
      return { nativeId: id, resumable: Boolean(supports) };
    },
    async prompt(text, model) {
      cancelled = false;
      if (model) {
        if (modelKey)
          await peer.request('session/set_config_option', { sessionId: id, configId: modelKey, value: model });
        else await peer.request('session/set_model', { sessionId: id, modelId: model });
      }
      if (cancelled) return 'interrupted';
      active = true;
      try {
        const result = await peer.request(
          'session/prompt',
          { sessionId: id, prompt: [{ type: 'text', text }] },
          86400000,
        );
        if (!['cancelled', 'end_turn'].includes(result.stopReason)) throw new Error('ACP: ' + result.stopReason);
        return result.stopReason === 'cancelled' ? 'interrupted' : 'completed';
      } finally {
        active = false;
      }
    },
    interrupt() {
      cancelled = true;
      if (!active) return;
      peer.notify('session/cancel', { sessionId: id });
    },
    close() {
      peer.close();
      proc.close();
    },
  };
}

// Claude Code print mode: keep stdin open for control responses. Use a
// separate process per turn, continuing the same native session on disk.
export function claude(spec, session, events) {
  const id = session.nativeId || randomUUID();
  let proc,
    stop,
    streamed = false,
    complete = '';
  return {
    async open() {
      events.models(spec.models || ['sonnet', 'opus', 'haiku']);
      return { nativeId: id, resumable: true };
    },
    prompt(text, model) {
      return new Promise((resolve, reject) => {
        const args = [
          ...spec.args,
          '-p',
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--verbose',
          '--include-partial-messages',
          '--permission-prompt-tool',
          'stdio',
          '--permission-mode',
          'default',
          ...(model ? ['--model', model] : []),
          session.started ? '--resume' : '--session-id',
          id,
        ];
        proc = processLines(
          spec,
          session.cwd,
          args,
          (line) => {
            let m;
            try {
              m = JSON.parse(line);
            } catch {
              return;
            }
            if (m.type === 'control_request') {
              const req = m.request;
              const respond = (response) =>
                proc.write({
                  type: 'control_response',
                  response: { subtype: 'success', request_id: m.request_id, response },
                });
              if (req.subtype !== 'can_use_tool') return respond({ behavior: 'deny', message: 'Unsupported' });
              events.ask(
                tool(req.tool_name, req.input),
                [
                  { id: 'yes', label: '允许一次' },
                  { id: 'no', label: '拒绝' },
                ],
                (answer) =>
                  respond(
                    answer === 'yes'
                      ? { behavior: 'allow', updatedInput: req.input }
                      : { behavior: 'deny', message: 'Declined' },
                  ),
              );
            }
            if (m.type === 'system' && m.subtype === 'init') events.started();
            if (m.type === 'stream_event' && m.event?.delta?.type === 'text_delta') {
              streamed = true;
              events.text(m.event.delta.text);
            }
            if (m.type === 'assistant')
              for (const block of m.message?.content ?? []) {
                if (block.type === 'tool_use') events.tool(block.name);
                if (block.type === 'text') complete += block.text;
              }
            if (m.type === 'result') {
              if (!streamed) events.text(m.result || complete);
              if (m.is_error || m.subtype !== 'success')
                reject(new Error(m.result || m.errors?.join('; ') || m.subtype));
              else resolve('completed');
            }
          },
          (err) => {
            if (stop) resolve('interrupted');
            else {
              events.closed(err);
              reject(err);
            }
          },
        );
        proc.write({
          type: 'user',
          message: { role: 'user', content: text },
          parent_tool_use_id: null,
          session_id: id,
        });
      });
    },
    interrupt() {
      stop = true;
      proc?.close();
    },
    close() {
      proc?.close();
    },
  };
}
