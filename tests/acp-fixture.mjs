import { createInterface } from 'node:readline';
const send = (frame) => console.log(JSON.stringify({ jsonrpc: '2.0', ...frame }));
let pending;
for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params, result } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  if (method === 'initialize') reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
  if (method === 'session/new' || method === 'session/load') reply({ sessionId: 'same' });
  if (method === 'session/prompt') {
    pending = id;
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
