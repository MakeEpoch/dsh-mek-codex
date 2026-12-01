import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { badRequest } from './helpers.js';

const projectKey = id => `project:${id}`;
const projectIdFromKey = key => key.startsWith('project:') ? key.slice('project:'.length) : null;

function projectPlacement(project, preference, sections) {
  return {
    pinned: preference.pinned === null ? Boolean(project.pinned) : preference.pinned === 1,
    sectionId: preference.section_overridden && (preference.section_id === null || sections.has(preference.section_id))
      ? preference.section_id : project.sectionId ?? null,
  };
}

export function createProjectSidebar({ stateDir }) {
  const file = join(stateDir, 'project-sidebar.sqlite');

  function read() {
    if (!existsSync(file)) return [];
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 500');
      return db.prepare('SELECT * FROM project_preferences ORDER BY rowid').all();
    } finally {
      db.close();
    }
  }

  function apply(value) {
    let preferences;
    try {
      preferences = read();
    } catch {
      return { ...value, warnings: [...(value.warnings ?? []), '项目侧栏设置暂不可读'] };
    }
    if (!preferences.length) return value;
    const sections = new Set(value.sections.map(section => section.id));
    const original = new Map(value.projects.map(project => [project.id, project]));
    const projected = new Map();
    const moved = new Map();
    let pinnedOrder = Math.max(-1, ...value.projects.filter(project => project.pinned).map(project => project.pinnedOrder ?? -1));
    for (const preference of preferences) {
      const project = original.get(preference.project_id);
      if (!project) continue;
      const placement = projectPlacement(project, preference, sections);
      if (placement.sectionId !== (project.sectionId ?? null)) moved.set(project.id, placement.sectionId);
      projected.set(project.id, { ...project, ...placement, pinnedOrder: placement.pinned
        ? project.pinned ? project.pinnedOrder : ++pinnedOrder
        : -1 });
    }
    return {
      ...value,
      projects: value.projects.map(project => projected.get(project.id) ?? project),
      pinnedItems: (value.pinnedItems ?? []).filter(key => projected.get(projectIdFromKey(key))?.pinned !== false),
      sections: moved.size ? value.sections.map(section => ({
        ...section,
        items: [...(section.items ?? []).filter(key => !moved.has(projectIdFromKey(key))),
          ...[...moved].filter(([, target]) => target === section.id).map(([id]) => projectKey(id))],
      })) : value.sections,
    };
  }

  function update(value, { projectId, pinned, sectionId } = {}) {
    const project = value.projects.find(entry => entry.id === projectId);
    if (!project) throw badRequest('项目不存在', 'unknown-project');
    const sections = new Set(value.sections.map(section => section.id));
    if (sectionId !== undefined && sectionId !== null && !sections.has(sectionId)) {
      throw badRequest('分区不存在', 'unknown-section');
    }
    if ((pinned !== undefined && typeof pinned !== 'boolean') || (pinned === undefined && sectionId === undefined)) {
      throw badRequest('缺少有效的项目侧栏设置');
    }

    mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const db = new DatabaseSync(file);
    try {
      db.exec(`
        PRAGMA busy_timeout = 500;
        CREATE TABLE IF NOT EXISTS project_preferences (
          project_id TEXT NOT NULL PRIMARY KEY,
          pinned INTEGER,
          section_id TEXT,
          section_overridden INTEGER NOT NULL
        )
      `);
      const preference = db.prepare(`
        INSERT INTO project_preferences (project_id, pinned, section_id, section_overridden)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(project_id) DO UPDATE SET
          pinned = COALESCE(excluded.pinned, project_preferences.pinned),
          section_id = CASE WHEN excluded.section_overridden THEN excluded.section_id ELSE project_preferences.section_id END,
          section_overridden = MAX(excluded.section_overridden, project_preferences.section_overridden)
        RETURNING *
      `).get(projectId, pinned === undefined ? null : Number(pinned), sectionId ?? null, Number(sectionId !== undefined));
      return { projectId, ...projectPlacement(project, preference, sections) };
    } finally {
      db.close();
    }
  }

  return { apply, update };
}
