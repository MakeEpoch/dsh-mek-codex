import { useCallback, useEffect, useState, useRef } from 'react';

export function useAgents(client, events, connected) {
  const [catalog, setCatalog] = useState([]);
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
  const detect = useCallback(() => {
    if (client.call)
      client
        .call('agents.catalog')
        .then(setCatalog)
        .catch((err) => setError(err.message));
  }, [client]);
  useEffect(detect, [detect, connected]);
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
  return { catalog, sessions, error, refresh, detect };
}

export function mergeProjects(navigation, sessions) {
  const projects = [...(navigation?.projects ?? [])];
  for (const row of sessions) {
    if (!row.projectId || projects.some((p) => p.id === row.projectId)) continue;
    projects.push({
      id: row.projectId,
      name: row.cwd.split('/').filter(Boolean).at(-1) || row.cwd,
      roots: [row.cwd],
      local: true,
    });
  }
  return { ...navigation, projects };
}

export function preferredAgent(project, catalog) {
  try {
    for (const key of [project, '*']) {
      const id = key && window.localStorage.getItem('mek.default.' + key);
      if (id && catalog.some((a) => a.available && a.id === id)) return id;
    }
  } catch {
    /* storage unavailable */
  }
  return catalog.find((a) => a.available)?.id || 'codex';
}
export function rememberAgent(project, id) {
  try {
    window.localStorage.setItem('mek.default.' + project, id);
  } catch {
    /* optional */
  }
}
