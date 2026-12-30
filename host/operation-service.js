import { createHash } from 'node:crypto';
import { badRequest } from './helpers.js';
import { readTurnPage } from './turn-history.js';

const terminal = new Set(['completed', 'failed', 'interrupted']);
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 160;
const threadIdOf = ({ threadId }) => {
  if (!validId(threadId)) throw badRequest('缺少有效的会话 ID');
  return threadId;
};
const textOf = ({ text }) => {
  const value = typeof text === 'string' ? text.trim() : '';
  if (!value || value.length > 32000) throw badRequest('缺少有效的指令');
  return value;
};

function turnView(turn, pendingApproval = false) {
  const text = (Array.isArray(turn.items) ? turn.items : []).filter(item => item?.type === 'agentMessage' && typeof item.text === 'string').map(item => item.text).join('\n\n');
  return { turnId: turn.id, status: terminal.has(turn.status) ? turn.status : pendingApproval ? 'waiting-approval' : turn.status ?? 'unknown',
    text: text.slice(-12000), truncated: text.length > 12000 || ['summary', 'notLoaded'].includes(turn.itemsView) };
}

export function createOperationService({ runtime, store, hub, approvals, sync, operations, handlers, follow, threadFeed }) {
  function receiptOf(threadId, requestId) {
    const receipts = store.get(threadId).requestReceipts ?? {};
    return Object.hasOwn(receipts, requestId) ? receipts[requestId] : null;
  }

  function pendingApproval(threadId, turnId) {
    return approvals.snapshot().some(request => request.threadId === threadId && (!request.turnId || request.turnId === turnId));
  }

  async function enter(threadId) {
    if (runtime.isOwned(threadId)) return;
    const { observation } = await sync.read(threadId, 1);
    if (observation.state === 'running') throw badRequest('原客户端正在运行此会话', 'active-writer');
    await operations.resumeThread({ threadId });
    if (operations.presenceOf(threadId).lastTurnId) await operations.reconcile({ threadId });
  }

  function control(args, run) {
    const threadId = threadIdOf(args);
    if (!validId(args.turnId)) throw badRequest('缺少有效的轮次 ID');
    return operations.mutate(threadId, () => run({ threadId, expectedTurnId: args.turnId }));
  }

  return {
    version: 1,
    ...(follow ? { follow } : {}),
    async list({ searchTerm, cursor, cwd, archived } = {}) {
      return listOperations(handlers.list, { searchTerm, cursor, cwd, archived });
    },
    async create({ cwd }) {
      const { thread } = await operations.startBotThread({ cwd });
      return { threadId: thread.id, title: thread.title, cwd: thread.cwd };
    },
    async attach(args) {
      const threadId = threadIdOf(args);
      return operations.mutate(threadId, async () => {
        await enter(threadId);
        return { threadId, owned: runtime.isOwned(threadId) };
      });
    },
    async status(args) {
      const threadId = threadIdOf(args);
      const { requestId } = args;
      const receipt = validId(requestId) ? receiptOf(threadId, requestId) : null;
      const { owned, sendStatus } = operations.presenceOf(threadId);
      const live = hub.threadState(threadId);
      const { observation, turns } = owned ? {} : await sync.read(threadId, 1);
      const turnId = owned ? live.running ? live.turnId : null : observation.state === 'running' ? turns[0]?.id ?? null : null;
      return {
        threadId, turnId, state: owned
          ? turnId && pendingApproval(threadId, turnId) ? 'waiting-approval' : live.running || live.threadStatus === 'active' ? 'running' : 'idle'
          : observation.state,
        owned, sendStatus,
        receipt: receipt ? { requestId, turnId: receipt.turnId, status: receipt.turnId ? 'accepted' : sendStatus === 'sending' ? 'sending' : 'unknown' } : null,
      };
    },
    async send(args) {
      const threadId = threadIdOf(args);
      const text = textOf(args);
      const { requestId } = args;
      if (!validId(requestId)) throw badRequest('缺少有效的请求 ID');
      return operations.mutate(threadId, async () => {
        const digest = createHash('sha256').update(text).digest('hex');
        const existing = receiptOf(threadId, requestId);
        if (existing) {
          if (existing.digest !== digest) throw badRequest('同一个请求 ID 已用于另一条指令', 'request-conflict');
          return { threadId, requestId, turnId: existing.turnId, status: existing.turnId ? 'accepted' : 'unknown' };
        }
        await enter(threadId);
        try {
          const { turnId } = await operations.sendTurn({ threadId, text }, { requestId, digest, turnId: null });
          return { threadId, requestId, turnId, status: 'accepted' };
        } catch (error) {
          if (error?.code !== 'unsafe-send') throw error;
          return { threadId, requestId, turnId: null, status: 'unknown' };
        }
      });
    },
    async queue(args) {
      const threadId = threadIdOf(args);
      const text = textOf(args);
      if (!validId(args.requestId)) throw badRequest('缺少有效的请求 ID');
      const { submission } = await handlers['queue.add']({ threadId, text, clientUserMessageId: args.requestId });
      return { threadId, requestId: args.requestId, status: submission ? 'queued' : 'unknown' };
    },
    steer(args) {
      const text = textOf(args);
      return control(args, payload => operations.steerTurn({ ...payload, text }));
    },
    interrupt(args) {
      return control(args, operations.interruptTurn);
    },
    async readTurn(args) {
      const threadId = threadIdOf(args);
      const { turnId } = args;
      if (!validId(turnId)) throw badRequest('缺少有效的轮次 ID');
      if (!runtime.isOwned(threadId)) {
        // The active writer can have newer progress than its saved history.
        const { snapshot } = threadFeed?.recover({ threadId }) ?? {};
        const current = snapshot?.observation?.source === 'shared' && snapshot.turnIds?.[0] === turnId ? snapshot['turn:' + turnId] : null;
        if (current?.id === turnId && Array.isArray(current.items) && !['summary', 'notLoaded'].includes(current.itemsView)) {
          return { threadId, ...turnView(current, pendingApproval(threadId, turnId)) };
        }
      }
      let cursor;
      for (let page = 0; page < 5; page++) {
        const result = await readTurnPage(runtime, { threadId, limit: 20, itemsView: 'full', sortDirection: 'desc', ...(cursor ? { cursor } : {}) }, 30_000);
        const turn = result.data?.find(item => item.id === turnId);
        if (turn) return { threadId, ...turnView(turn, pendingApproval(threadId, turnId)) };
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      return { threadId, turnId, status: 'unknown' };
    },
    async history(args) {
      const threadId = threadIdOf(args);
      const { turns, nextCursor } = await handlers.turns({ threadId, cursor: args.cursor, limit: 10 });
      return { threadId, turns: turns.map(turn => turnView(turn, pendingApproval(threadId, turn.id))), nextCursor };
    },
    subscribe(listener) {
      return subscribeOperationChanges(hub, listener);
    },
  };
}

export async function listOperations(list, { searchTerm, cursor, cwd, archived } = {}) {
  const result = await list({ searchTerm, cursor, cwd, archived, limit: 30 });
  return { threads: result.data.map(({ id, title, cwd, status }) => ({ threadId: id, title, cwd, status })), nextCursor: result.nextCursor };
}

export function subscribeOperationChanges(hub, listener) {
  return hub.subscribe(({ method }) => {
    if (['turn/started', 'turn/completed', 'approval/requested', 'approval/resolved', 'runtime/changed'].includes(method)) {
      void Promise.resolve().then(listener).catch(() => {});
    }
  });
}
