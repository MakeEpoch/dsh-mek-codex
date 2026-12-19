import { createInterface } from 'node:readline';
const send = (frame) => console.log(JSON.stringify({ jsonrpc: '2.0', ...frame }));
let pending;
const options = [
  {
    id: 'model',
    type: 'select',
    category: 'model',
    currentValue: 'a',
    options: [
      {
        name: 'models',
        options: [
          { value: 'a', name: 'First' },
          { value: 'b', name: 'Second' },
        ],
      },
    ],
  },
  {
    id: 'effort',
    type: 'select',
    category: 'thought_level',
    currentValue: 'low',
    options: [{ value: 'low' }, { value: 'high' }],
  },
  {
    id: 'mode',
    type: 'select',
    category: 'mode',
    currentValue: 'default',
    options: [{ value: 'default' }, { value: 'plan' }, { value: 'yolo' }],
  },
  { id: 'fast', type: 'boolean', category: 'speed', currentValue: false },
];
const update = (sessionUpdate, data) =>
  send({ method: 'session/update', params: { sessionId: 'same', update: { sessionUpdate, ...data } } });
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params, result } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  if (method === 'initialize')
    reply({ protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: { image: true } } });
  if (method === 'session/new' || method === 'session/load') {
    update('available_commands_update', { availableCommands: [{ name: 'compact', description: 'Compact' }] });
    reply({ sessionId: 'same', configOptions: options });
    update('usage_update', { used: 50, size: 200 });
  }
  if (method === 'session/set_config_option') {
    const item = options.find((o) => o.id === params.configId);
    item.currentValue = params.value;
    if (params.value === 'b') options.splice(1, 1);
    reply({ configOptions: options });
  }
  if (method === 'session/prompt') {
    pending = id;
    if (params.prompt.some((p) => p.type === 'image' && p.mimeType === 'image/png' && p.data)) {
      update('plan', { entries: [{ content: 'Check image', status: 'completed' }] });
      update('tool_call', { title: 'check', toolCallId: 'tool', status: 'pending' });
      update('tool_call_update', {
        toolCallId: 'tool',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'OK' } }],
      });
    }
    if (params.prompt[0].text === 'crash') process.exit(1);
    send({
      method: 'session/update',
      params: {
        sessionId: 'same',
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'testing' } },
      },
    });
    send({
      id: 91,
      method: 'session/request_permission',
      params: {
        sessionId: 'same',
        toolCall: { title: 'edit' },
        options: [
          { kind: 'allow_once', optionId: 'ok', name: 'Allow' },
          { kind: 'allow_always', optionId: 'all', name: 'Always' },
        ],
      },
    });
  }
  if (result?.outcome?.optionId === 'ok') send({ id: pending, result: { stopReason: 'end_turn' } });
  if (method === 'session/cancel') send({ id: pending, result: { stopReason: 'cancelled' } });
}
