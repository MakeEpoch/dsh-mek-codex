import { spawnAgent } from '../process-scope.js';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { acpControls, checkOption, claudeControls } from './controls.js';
import { RpcPeer } from '../transport.js';

function processLines(spec, cwd, args, line, closed) {
  const child = spawnAgent(spec.command, args, {
    cwd,
    env: spec.isolatedEnv ? spec.env : { ...process.env, ...spec.env },
    isolatedEnv: spec.isolatedEnv,
    stdio: 'pipe',
    windowsHide: true,
  }, spec.id || spec.name || 'agent');
  const reader = createInterface({ input: child.stdout });
  reader.on('line', line);
  child.stderr.resume();
  child.stdin.on('error', closed);
  child.on('error', closed);
  child.once('close', (code) => closed(new Error(spec.name + ' 已退出 (' + code + ')，请检查登录和配置')));
  return {
    get pid() {
      return child.pid;
    },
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
  let controls = [];
  const early = [];
  const peer = new RpcPeer((frame) => proc.write({ jsonrpc: '2.0', ...frame }));
  const proc = processLines(
    spec,
    session.launchDirectory || session.cwd,
    spec.args,
    (line) => peer.onLine(line),
    (err) => {
      peer.close();
      events.closed(err);
    },
  );
  async function request(method, params) {
    try {
      return await peer.request(method, params);
    } catch (err) {
      if (spec.id === 'grok' && /authentication required|please sign in|not logged in/i.test(err.message)) {
        throw new Error('Grok 需要登录。请在 DSH 所在机器用同一用户运行 grok login，完成后重试。');
      }
      if (spec.id === 'agy' && /authentication required|please sign in/i.test(err.message)) {
        throw new Error('Antigravity CLI 需要登录。请在 DSH 所在机器用同一用户运行 agy login，完成后重试。');
      }
      throw err;
    }
  }
  function options(info) {
    controls = acpControls(info);
    events.controls?.(controls);
  }
  async function configure(configId, value) {
    const item = checkOption(controls, configId, value);
    if (item.current === value) return;
    const params = { sessionId: id };
    const result =
      item.method === 'mode'
        ? await request('session/set_mode', { ...params, modeId: value })
        : item.method === 'model'
          ? await request('session/set_model', { ...params, modelId: value })
          : await request('session/set_config_option', { ...params, configId, value });
    if (result?.configOptions) options(result);
    else if (controls.includes(item)) {
      item.current = value;
      events.controls?.(controls);
    }
    const applied = controls.find((c) => c.id === configId);
    if (applied && applied.current !== value) throw new Error('Agent 未确认切换，已显示实际配置，请重试');
  }
  function update(params) {
    if (params.sessionId !== id) return;
    const u = params.update;
    if (u?.sessionUpdate === 'config_option_update') options(u);
    if (u?.sessionUpdate === 'current_mode_update') {
      const mode = controls.find((c) => c.category === 'mode');
      if (mode) {
        mode.current = u.currentModeId;
        events.controls?.(controls);
      }
    }
    if (u?.sessionUpdate === 'available_commands_update') events.commands?.(u.availableCommands);
    if (u?.sessionUpdate === 'usage_update') events.usage?.(u.used, u.size);
    if (!active) {
      if (u?.content?.type === 'text') events.replay?.(u.sessionUpdate, u.content.text);
      return;
    }
    if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') events.text(u.content.text);
    if (u?.sessionUpdate === 'plan') events.plan?.(u.entries);
    if (u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update')
      events.tool(u.title || u.kind, u.toolCallId, u.status, u.content);
  }
  peer.onNotification((method, params) => {
    if (method !== 'session/update') return;
    if (id) update(params);
    else if (early.length < 100) early.push(params);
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
    get pid() {
      return proc.pid;
    },
    async list(cursor, allDirectories = false, dirsOnly = allDirectories) {
      const hello = await peer.request('initialize', { protocolVersion: 1, clientCapabilities: {} });
      if (
        !hello.agentCapabilities?.sessionCapabilities?.list ||
        (!dirsOnly && !hello.agentCapabilities?.loadSession)
      )
        throw new Error('该 ACP 不支持列出并恢复历史');
      return request('session/list', {
        ...(allDirectories ? {} : { cwd: session.cwd }),
        ...(cursor ? { cursor } : {}),
      });
    },
    async open() {
      const hello = await peer.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { session: { configOptions: { boolean: {} } } },
        clientInfo: { name: 'mek-agents', version: '1' },
      });
      const supports = hello.agentCapabilities?.loadSession;
      if (id && !supports) throw new Error('此 ACP 不支持恢复原会话，请新建聊天');
      const info = await request(id ? 'session/load' : 'session/new', {
        cwd: session.cwd,
        mcpServers: [],
        ...(id ? { sessionId: id } : {}),
      });
      id ||= info.sessionId;
      if (!id) throw new Error('ACP 未返回会话 ID');
      options(info);
      for (const params of early.splice(0)) update(params);
      return {
        nativeId: id,
        resumable: Boolean(supports),
        images: !!hello.agentCapabilities?.promptCapabilities?.image,
      };
    },
    configure,
    async prompt(text, model, images = []) {
      cancelled = false;
      if (model) await configure(controls.find((c) => c.category === 'model')?.id, model);
      if (cancelled) return 'interrupted';
      active = true;
      try {
        const result = await peer.request(
          'session/prompt',
          { sessionId: id, prompt: [...(text ? [{ type: 'text', text }] : []), ...images] },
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
    get pid() {
      return proc?.pid ?? null;
    },
    async open() {
      events.controls(claudeControls(spec.models, session.choices));
      return { nativeId: id, resumable: true, images: true };
    },
    prompt(text, model, images = []) {
      const selected = session.choices || {};
      model ||= selected.model;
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
          selected.mode || 'default',
          ...(selected.effort ? ['--effort', selected.effort] : []),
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
            if (m.type === 'system' && m.subtype === 'init') {
              events.started();
              if (Array.isArray(m.slash_commands)) events.commands(m.slash_commands.map((name) => ({ name })));
            }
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
          message: {
            role: 'user',
            content: images.length
              ? [
                  ...images.map(({ data, mimeType }) => ({
                    type: 'image',
                    source: { type: 'base64', media_type: mimeType, data },
                  })),
                  ...(text ? [{ type: 'text', text }] : []),
                ]
              : text,
          },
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
