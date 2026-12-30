import { ENDPOINT } from '../shared/identity.js';
import { readEventStream } from './event-stream.js';
import { quotaMemory } from './quota-memory.js';

export function createClient(connection) {
  return {
    async call(method, payload = {}, signal) {
      const wire = await connection.rpc.call('/api', ENDPOINT, { method, payload }, signal);
      const response = wire?.result ?? wire;
      if (!response?.ok) {
        const error = new Error(response?.error?.message || 'Codex 面板请求失败');
        error.code = response?.error?.code;
        throw error;
      }
      if (method === 'agents.accounts.enable' || method === 'agents.accounts.logout') {
        quotaMemory(this).delete(`${payload.agentId}:${payload.accountId}`);
      }
      return response.value;
    },
    health(signal) {
      return this.call('health', {}, signal);
    },
    rateLimits(signal, accountId, force) {
      return this.call('rate-limits.read', { ...(accountId ? { accountId } : {}), ...(force ? { force: true } : {}) }, signal);
    },
    rateLimitResetCards(signal) {
      return this.call('rate-limits.reset-cards', {}, signal);
    },
    consumeRateLimitResetCard(cardId) {
      return this.call('rate-limits.reset', { cardId, confirmed: true });
    },
    restart() {
      return this.call('restart', {});
    },
    releaseAll() {
      return this.call('release.all', {});
    },
    list(params, signal) {
      return this.call('list', params, signal);
    },
    editProject(params) {
      return this.call('project.edit', params);
    },
    updateProjectSidebar(params) {
      return this.call('project.sidebar.update', params);
    },
    archiveProjectChats(params) {
      return this.call('project.archiveChats', params);
    },
    removeProject(params) {
      return this.call('project.remove', params);
    },
    turns(params, signal) {
      return this.call('turns', params, signal);
    },
    threadWindow(params, signal) {
      return this.call('thread.window', params, signal);
    },
    itemDetail(params, signal) {
      return this.call('item.detail', params, signal);
    },
    read(params, signal) {
      return this.call('read', params, signal);
    },
    markRead(params) {
      return this.call('read.mark', params);
    },
    filePreview(params, signal) { return this.call('file.preview', params, signal); },
    fileUrl(params) {
      const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value !== undefined && value !== null));
      return `/api/${ENDPOINT}/file?${query}`;
    },
    sync(params, signal) {
      return this.call('sync', params, signal);
    },
    catchupThread(params, signal) {
      return this.call('thread.catchup', params, signal);
    },
    models(accountId) {
      return this.call('models', accountId ? { accountId } : {});
    },
    settings(params) {
      return this.call('settings', params);
    },
    resume(params) {
      return this.call('resume', params);
    },
    release(params) {
      return this.call('release', params);
    },
    send(params) {
      return this.call('send', params);
    },
    steer(params) {
      return this.call('steer', params);
    },
    interrupt(params) {
      return this.call('interrupt', params);
    },
    queueAdd(params) {
      return this.call('queue.add', params);
    },
    queueList(params) {
      return this.call('queue.list', params);
    },
    queueDelete(params) {
      return this.call('queue.delete', params);
    },
    events(params, signal) {
      return this.call('events', params, signal);
    },
    eventsStream: readEventStream,
    reconcile(params) { return this.call('reconcile', params); },
    presence(params) {
      return this.call('presence', params);
    },
    decide(params) {
      return this.call('approval.decide', params);
    },
    upload(params) {
      return this.call('upload.image', params);
    },
    start(params) {
      return this.call('start', params);
    },
    rename(params) {
      return this.call('rename', params);
    },
    pin(params) {
      return this.call('thread.pin', params);
    },
    archive(params) {
      return this.call('archive', params);
    },
    unarchive(params) {
      return this.call('unarchive', params);
    },
    remove(params) {
      return this.call('remove', params);
    },
  };
}
