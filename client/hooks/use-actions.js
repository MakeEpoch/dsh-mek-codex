import { useCallback } from 'react';

export function useActions({ client, pushNotice, setBusy, setPresence, setOccupied, setThreadRuntime, refreshList, knownCwds, setSelectedId, runtimeMap, setRuntimeMap, setHealth, setLiveByThread, setApprovals }) {
  /* ---- actions ---- */
  const refreshPresence = useCallback(
    async (threadId) => {
      try {
        const result = await client.presence({ threadIds: [threadId] });
        const value = result.presence?.[threadId];
        if (value) setPresence((previous) => ({ ...previous, [threadId]: value }));
        return value;
      } catch {
        return null;
      }
    },
    [client],
  );

  const resume = useCallback(
    async (threadId) => {
      setBusy(true);
      try {
        const result = await client.resume({ threadId });
        setPresence((previous) => ({ ...previous, [threadId]: result.presence }));
        setOccupied((previous) => ({ ...previous, [threadId]: false }));
        setThreadRuntime(threadId, { settings: result.settings ?? null, unsafe: null });
      } catch (cause) {
        if (cause?.code === 'active-writer') {
          setOccupied((previous) => ({ ...previous, [threadId]: true }));
          pushNotice('此聊天正在其他客户端中使用，请先停止或关闭那里的会话再试');
        } else {
          pushNotice(`接入失败：${cause?.message || cause}`);
        }
      } finally {
        setBusy(false);
      }
    },
    [client, pushNotice, setThreadRuntime],
  );

  const release = useCallback(
    async (threadId) => {
      try {
        const result = await client.release({ threadId });
        await refreshPresence(threadId);
        pushNotice(result.note ?? '已释放会话');
      } catch (cause) {
        pushNotice(`释放失败：${cause?.message || cause}`);
      }
    },
    [client, pushNotice, refreshPresence],
  );

  const createThread = useCallback(async (cwdValue, projectId, onCreated, accountId) => {
    if (!cwdValue?.trim()) return;
    setBusy(true);
    try {
      const result = await client.start({ cwd: cwdValue.trim(), ...(projectId ? { projectId } : {}), ...(accountId ? { accountId } : {}) });
      const threadId = result.thread?.id;
      pushNotice(`已创建会话 ${String(threadId ?? '').slice(0, 8)}…`);
      if (threadId) {
        onCreated?.(threadId);
        setSelectedId(threadId);
        setPresence((previous) => ({ ...previous, [threadId]: result.presence }));
        setThreadRuntime(threadId, { settings: result.settings ?? null });
      }
      void refreshList({ force: true });
      return threadId;
    } catch (cause) {
      pushNotice(`新建失败：${cause?.message || cause}`);
      if (accountId) throw cause;
    } finally {
      setBusy(false);
    }
  }, [client, refreshList, knownCwds, pushNotice, setThreadRuntime]);

  const renameThread = useCallback(
    async (threadId) => {
      const nameValue = typeof window !== 'undefined' && typeof window.prompt === 'function' ? window.prompt('新的会话标题：') : null;
      if (!nameValue) return;
      try {
        await client.rename({ threadId, name: nameValue.trim() });
        pushNotice('已重命名');
        void refreshList({ force: true });
      } catch (cause) {
        pushNotice(`重命名失败：${cause?.message || cause}`);
      }
    },
    [client, refreshList, pushNotice],
  );

  const archiveThread = useCallback(
    async (threadId, unarchive) => {
      try {
        await (unarchive ? client.unarchive({ threadId }) : client.archive({ threadId }));
        pushNotice(unarchive ? '已取消归档' : '已归档');
        if (!unarchive) setSelectedId(previous => previous === threadId ? null : previous);
        void refreshList({ force: true });
      } catch (cause) {
        pushNotice(`${unarchive ? '取消归档' : '归档'}失败：${cause?.message || cause}`);
      }
    },
    [client, refreshList, pushNotice],
  );

  const pinThread = useCallback(async (threadId, pinned) => {
    setBusy(true);
    try {
      await client.pin({ threadId, pinned });
      await refreshList({ force: true });
      pushNotice(pinned ? '已置顶聊天' : '已取消置顶');
    } catch (cause) {
      pushNotice(`${pinned ? '置顶' : '取消置顶'}失败：${cause?.message || cause}`);
    } finally {
      setBusy(false);
    }
  }, [client, refreshList, pushNotice, setBusy]);

  const deleteThread = useCallback(
    async (threadId) => {
      const ok =
        typeof window !== 'undefined' && typeof window.confirm === 'function'
          ? window.confirm('删除该会话？该操作不可撤销。')
          : true;
      if (!ok) return;
      try {
        await client.remove({ threadId });
        pushNotice('已删除会话');
        setSelectedId(null);
        void refreshList({ force: true });
      } catch (cause) {
        pushNotice(`删除失败：${cause?.message || cause}`);
      }
    },
    [client, refreshList, pushNotice],
  );

  const sendMessage = useCallback(
    async (threadId, text, attachments) => {
      const value = String(text ?? '').trim();
      const files = Array.isArray(attachments) ? attachments : [];
      if (!value && !files.length) return;
      setBusy(true);
      setThreadRuntime(threadId, { pendingDraft: { text: value, images: files.map((file) => file.path) }, unsafe: null });
      try {
        await client.send({ threadId, text: value, images: files.map((file) => file.path) });
        setThreadRuntime(threadId, { pendingDraft: null, unsafe: null });
        return true;
      } catch (cause) {
        if (cause?.code === 'active-writer') {
          setOccupied((previous) => ({ ...previous, [threadId]: true }));
        }
        setThreadRuntime(threadId, { unsafe: { message: cause?.message || String(cause), code: cause?.code } });
        pushNotice(`发送未完成：${cause?.message || cause}`);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [client, pushNotice, setThreadRuntime],
  );

  const steer = useCallback(
    async (threadId, text, attachments = []) => {
      const value = String(text ?? '').trim();
      if (!value && !attachments.length) return;
      setBusy(true);
      try {
        await client.steer({ threadId, text: value, images: attachments.map(file => file.path) });
        return true;
      } catch (cause) {
        pushNotice(`插话失败：${cause?.message || cause}`);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [client, pushNotice],
  );

  const interrupt = useCallback(
    async (threadId) => {
      setBusy(true);
      try {
        await client.interrupt({ threadId });
        pushNotice('已请求中断当前轮次');
      } catch (cause) {
        pushNotice(`中断失败：${cause?.message || cause}`);
      } finally {
        setBusy(false);
      }
    },
    [client, pushNotice],
  );

  const queueAdd = useCallback(
    async (threadId, text, attachments = []) => {
      const value = String(text ?? '').trim();
      if (!value && !attachments.length) return;
      setBusy(true);
      try {
        await client.queueAdd({ threadId, text: value, images: attachments.map(file => file.path) });
        const listed = await client.queueList({ threadId }).catch(() => null);
        if (listed?.data) setThreadRuntime(threadId, { queue: listed.data });
        pushNotice('已加入队列');
        return true;
      } catch (cause) {
        pushNotice(`排队失败：${cause?.message || cause}`);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [client, pushNotice, setThreadRuntime],
  );

  const queueList = useCallback(
    async (threadId, options = {}) => {
      try {
        const listed = await client.queueList({ threadId });
        const queue = listed.data ?? [];
        setThreadRuntime(threadId, { queue });
        if (!options.silent) pushNotice(`队列已更新，共 ${queue.length} 条待发消息`);
        return queue;
      } catch (cause) {
        pushNotice(`读取队列失败：${cause?.message || cause}`);
        return null;
      }
    },
    [client, pushNotice, setThreadRuntime],
  );

  const queueRemove = useCallback(
    async (threadId, queuedSubmissionId) => {
      if (!queuedSubmissionId) return false;
      setBusy(true);
      try {
        await client.queueDelete({ threadId, queuedSubmissionId });
        const listed = await client.queueList({ threadId });
        setThreadRuntime(threadId, { queue: listed.data ?? [] });
        return true;
      } catch (cause) {
        pushNotice(`删除排队消息失败：${cause?.message || cause}`);
        return false;
      } finally {
        setBusy(false);
      }
    },
    [client, pushNotice, setBusy, setThreadRuntime],
  );

  const reconcile = useCallback(
    async (threadId) => {
      let value;
      try { value = await client.reconcile({ threadId }); }
      catch (error) { pushNotice(`核对失败：${error.message}`); return; }
      setPresence((previous) => ({ ...previous, [threadId]: value }));
      if (value?.resumeSafe === true) {
        setThreadRuntime(threadId, { unsafe: null });
        pushNotice('核对完成：没有未确认的发送');
      } else if (value?.sendStatus === 'confirmed') {
        setThreadRuntime(threadId, { unsafe: null });
        pushNotice('消息已确认发送，上一轮尚未核实结束');
      } else if (value?.sendStatus === 'sending') {
        pushNotice('正在等待发送确认，请稍后核对');
      } else {
        pushNotice('仍未确认发送结果，已保留草稿，先不要重发');
      }
    },
    [client, pushNotice, setThreadRuntime],
  );

  const applySettings = useCallback(
    async (threadId, params) => {
      setBusy(true);
      try {
        const result = await client.settings({ threadId, ...params });
        if (result?.presence) setPresence(previous => ({ ...previous, [threadId]: result.presence }));
        const patch = Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined));
        setThreadRuntime(threadId, { settings: { ...(runtimeMap[threadId]?.settings ?? {}), ...patch, ...result?.settings } });
        pushNotice(params.mode ? (params.mode === 'plan' ? '已进入计划模式' : '已退出计划模式') : params.approvalsReviewer ? '已更新审批方式，从下一轮生效' : '已更新模型与推理设置');
        return true;
      } catch (cause) {
        pushNotice(`设置失败：${cause?.message || cause}`);
      } finally {
        setBusy(false);
      }
    },
    [client, pushNotice, runtimeMap, setThreadRuntime],
  );

  const decide = useCallback(
    async (requestId, decision) => {
      setBusy(true);
      try {
        await client.decide({ requestId, decision });
        setApprovals((previous) => previous.filter((request) => request.requestId !== requestId));
      } catch (cause) {
        pushNotice(`审批失败：${cause?.message || cause}`);
      } finally {
        setBusy(false);
      }
    },
    [client, pushNotice],
  );

  const releaseRuntime = useCallback(async () => {
    if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
      const ok = window.confirm('释放运行时：会重启 codex app-server，断开所有已接入会话，把线程交还 Codex 桌面端。继续？');
      if (!ok) return;
    }
    setBusy(true);
    try {
      const result = await client.releaseAll();
      setHealth(result.snapshot ?? null);
      setPresence({});
      setOccupied({});
      setRuntimeMap({});
      setLiveByThread({});
      setApprovals([]);
      pushNotice('已释放运行时：app-server 已重启，线程交还给其他客户端');
    } catch (cause) {
      pushNotice(`释放失败：${cause?.message || cause}`);
    } finally {
      setBusy(false);
    }
  }, [client, pushNotice]);

  return { resume, release, createThread, renameThread, archiveThread, pinThread, deleteThread, sendMessage, steer, interrupt, queueAdd, queueList, queueRemove, reconcile, applySettings, decide, releaseRuntime };
}
