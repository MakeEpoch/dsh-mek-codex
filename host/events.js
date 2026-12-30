import {
  EVENT_BUFFER_MAX_THREADS,
  EVENT_BUFFER_PER_THREAD,
  EVENT_BUFFER_TERMINAL,
  MAX_EVENT_REPLAY_BYTES,
  MAX_EVENT_REPLAY_COUNT,
} from './constants.js';
import { randomUUID } from 'node:crypto';
import { withoutGeneratedImageResult, withoutGeneratedImageResults } from './turn-items.js';

export class EventHub {
  constructor() {
    this.seq = 0;
    this.streamId = randomUUID();
    this.evictedThrough = 0;
    this.buffers = new Map();
    this.listeners = new Set();
    this.waiters = new Set();
    this.turnState = new Map();
    this.touched = new Map();
  }

  trim(key, limit) {
    const buffer = this.buffers.get(key);
    if (!buffer || buffer.length <= limit) return;
    const removed = buffer.splice(0, buffer.length - limit);
    this.evictedThrough = Math.max(this.evictedThrough, removed.at(-1)?.seq ?? 0);
  }

  prune() {
    const keys = [...this.buffers.keys()].filter(key => key !== '(global)');
    if (keys.length <= EVENT_BUFFER_MAX_THREADS) return;
    const candidates = keys
      .filter(key => this.threadState(key).running !== true)
      .sort((a, b) => (this.touched.get(a) ?? 0) - (this.touched.get(b) ?? 0));
    while (this.buffers.size - (this.buffers.has('(global)') ? 1 : 0) > EVENT_BUFFER_MAX_THREADS && candidates.length) {
      const key = candidates.shift();
      const buffer = this.buffers.get(key);
      this.evictedThrough = Math.max(this.evictedThrough, buffer?.at(-1)?.seq ?? 0);
      this.buffers.delete(key);
      this.turnState.delete(key);
      this.touched.delete(key);
    }
  }

  push(method, params = {}) {
    const item = withoutGeneratedImageResult(params?.item);
    const turn = withoutGeneratedImageResults(params?.turn);
    if (item !== params?.item) params = { ...params, item };
    if (turn !== params?.turn) params = { ...params, turn };
    const threadId = params?.threadId ?? null;
    const event = { seq: ++this.seq, method, at: Date.now(), params };
    const key = threadId ?? '(global)';
    const buffer = this.buffers.get(key) ?? [];
    buffer.push(event);
    this.touched.set(key, event.at);
    this.trim(key, EVENT_BUFFER_PER_THREAD);
    this.buffers.set(key, buffer);

    if (threadId) {
      const state = this.turnState.get(threadId) ?? {};
      if (method === 'turn/started') {
        state.turnId = params.turn?.id ?? state.turnId ?? null;
        state.running = true;
        state.status = params.turn?.status ?? 'inProgress';
      } else if (method === 'turn/completed') {
        state.turnId = params.turn?.id ?? state.turnId ?? null;
        state.running = false;
        state.status = params.turn?.status ?? 'completed';
      } else if (method === 'thread/status/changed') {
        state.threadStatus = params.status?.type ?? null;
      } else if (method === 'observer/activity') {
        // Observer notifications are the only lifecycle source for turns
        // owned by another Codex CLI. Keep that state in the baseline too,
        // so reconnects do not make an external active chat disappear until
        // its next notification arrives.
        state.running = params.running === true;
        state.threadStatus = state.running ? 'active' : 'idle';
      }
      this.turnState.set(threadId, state);
      if (method === 'turn/completed' || (method === 'thread/status/changed' && state.threadStatus !== 'active')) {
        this.trim(key, EVENT_BUFFER_TERMINAL);
      }
    }
    this.prune();
    for (const wake of [...this.waiters]) wake();
    for (const listener of this.listeners) listener(event);
    return event;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get lastSeq() {
    return this.seq;
  }

  eventsSince(since, threadId) {
    const out = [];
    for (const [key, buffer] of this.buffers) {
      if (threadId && key !== threadId && key !== '(global)') continue;
      for (const event of buffer) if (event.seq > since) out.push(event);
    }
    return out.sort((a, b) => a.seq - b.seq);
  }

  recover(since, streamId, threadId) {
    const valid = Number.isSafeInteger(since) && since >= 0;
    const initial = !streamId && (!valid || since === 0);
    const reset = !initial && (!valid || streamId && streamId !== this.streamId || since > this.seq || since < this.evictedThrough);
    if (initial || reset) return { events: [], reset: Boolean(reset), baseline: true };
    if (since === this.seq) return { events: [], reset: false, baseline: false };

    let bytes = 2;
    const events = [];
    for (const [key, buffer] of this.buffers) {
      if (threadId && key !== threadId && key !== '(global)') continue;
      for (let index = buffer.length - 1; index >= 0; index--) {
        const event = buffer[index];
        if (event.seq <= since) break;
        bytes += Buffer.byteLength(JSON.stringify(event)) + 1;
        if (bytes > MAX_EVENT_REPLAY_BYTES || events.length >= MAX_EVENT_REPLAY_COUNT) {
          return { events: [], reset: true, baseline: true };
        }
        events.push(event);
      }
    }
    return { events: events.sort((a, b) => a.seq - b.seq), reset: false, baseline: false };
  }

  waitForEvent(timeoutMs) {
    return new Promise((resolve) => {
      let timer;
      const wake = () => {
        clearTimeout(timer);
        this.waiters.delete(wake);
        resolve();
      };
      timer = setTimeout(() => {
        this.waiters.delete(wake);
        resolve();
      }, Math.max(0, timeoutMs));
      this.waiters.add(wake);
    });
  }

  threadState(threadId) {
    return this.turnState.get(threadId) ?? {};
  }
}
