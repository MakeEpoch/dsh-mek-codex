import { useCallback, useEffect, useState, useRef } from 'react';

export function agentEnabled(agent) { return agent?.enabled === true; }

export function setAgentEnabled(client, id, enabled) {
  return client.call('agents.enabled.set', { agentId: id, enabled: Boolean(enabled) });
}

export function useAgents(client, events, connected) {
  const [catalog, setCatalog] = useState([]);
  const [accounts, setAccounts] = useState({});
  const accountSeq = useRef(0);
  const refreshAccounts = useCallback(async () => {
    if (!client.call) return;
    const seq = ++accountSeq.current;
    const rows = await client.call('agents.accounts');
    if (seq === accountSeq.current && rows && !Array.isArray(rows)) setAccounts(rows);
  }, [client]);
  useEffect(() => {
    void refreshAccounts().catch(() => {});
    if (!events) return;
    return events.subscribe('agents.accounts', (event, data) => {
      if (event !== 'accounts') return;
      ++accountSeq.current;
      setAccounts(data);
    });
  }, [events, refreshAccounts]);
  const [sessions, setSessions] = useState([]);
  const [error, setError] = useState('');
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    if (!client.call) return;
    const n = ++seq.current;
    try {
      const rows = await client.call('agents.list');
      if (seq.current === n) {
        setSessions(rows);
        setError('');
      }
    } catch (err) {
      if (seq.current === n) setError(err.message);
    }
  }, [client]);
  const detect = useCallback(async () => {
    if (!client.call) return;
    try {
      setCatalog(await client.call('agents.catalog'));
    } catch (err) {
      setError(err.message);
    }
  }, [client]);
  useEffect(() => {
    void detect();
  }, [detect, connected]);
  const installing=catalog.some(a=>a.job?.running);
  useEffect(()=>{
    if(!installing)return;
    const timer=setInterval(detect,2500);
    return ()=>clearInterval(timer);
  },[installing,detect]);
  useEffect(() => {
    if (!client.call) return;
    void refresh();
    if (!events) {
      const timer = setInterval(() => {
        if (!document.hidden) void refresh();
      }, 4000);
      return () => clearInterval(timer);
    }
    return events.subscribe('agents.sessions', (key, data) => {
      if (key === 'lost') {
        setError('实时连接已断开，正在恢复');
        return;
      }
      if (key === 'sessions') {
        ++seq.current;
        setSessions(Object.values(data));
        setError('');
      }
      if (key === 'session') {
        ++seq.current;
        const updates = Object.values(data);
        setSessions((prev) => [...updates, ...prev.filter((row) => !Object.hasOwn(data, row.id))]);
      }
    });
  }, [client, events, refresh]);
  return { catalog, accounts, refreshAccounts, sessions, error, refresh, detect };
}

export function preferredAgent(project, catalog) {
  try {
    for (const key of [project, '*']) {
      const id = key && window.localStorage.getItem('mek.default.' + key);
      if (id && catalog.some((a) => a.available && agentEnabled(a) && a.id === id)) return id;
    }
  } catch {
    /* storage unavailable */
  }
  return catalog.find((a) => a.available && agentEnabled(a))?.id || (catalog.length ? null : 'codex');
}
export function rememberAgent(project, id) {
  try {
    window.localStorage.setItem('mek.default.' + project, id);
  } catch {
    /* optional */
  }
}
