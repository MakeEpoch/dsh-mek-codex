import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createProjectSidebar } from '../host/project-sidebar.js';
import { buildSessionRows } from '../client/helpers.js';

function fixture(t) {
  const stateDir = mkdtempSync(join(tmpdir(), 'mek-project-sidebar-'));
  t.after(() => rmSync(stateDir, { recursive: true, force: true }));
  return stateDir;
}

const canonical = {
  projects: [
    { id: 'first', name: 'Existing pin', pinned: true, pinnedOrder: 0, sectionId: 'work', nativeId: 'first' },
    { id: 'second', name: 'Second', pinned: false, pinnedOrder: -1, sectionId: 'work', nativeId: 'second' },
    { id: 'third', name: 'Third', pinned: false, pinnedOrder: -1, sectionId: null },
  ],
  sections: [
    { id: 'work', name: 'Work', items: ['thread:keep', 'project:first', 'project:second'] },
    { id: 'other', name: 'Other', items: ['thread:there'] },
  ],
  pinnedItems: ['thread:pinned', 'project:first'],
};

test('project pin overrides and section moves persist through another instance without changing canonical navigation', t => {
  const stateDir = fixture(t);
  const sidebar = createProjectSidebar({ stateDir });
  const other = createProjectSidebar({ stateDir });
  assert.equal(sidebar.apply(canonical), canonical);
  assert.equal(existsSync(join(stateDir, 'project-sidebar.sqlite')), false);
  assert.deepEqual(sidebar.update(canonical, { projectId: 'second', pinned: true }), {
    projectId: 'second', pinned: true, sectionId: 'work',
  });
  assert.deepEqual(other.update(canonical, { projectId: 'second', sectionId: 'other' }), {
    projectId: 'second', pinned: true, sectionId: 'other',
  });
  assert.deepEqual(sidebar.update(canonical, { projectId: 'first', pinned: false }), {
    projectId: 'first', pinned: false, sectionId: 'work',
  });

  const result = createProjectSidebar({ stateDir }).apply(canonical);
  assert.deepEqual(result.projects.map(({ id, pinned, sectionId }) => [id, pinned, sectionId]), [
    ['first', false, 'work'], ['second', true, 'other'], ['third', false, null],
  ]);
  assert.deepEqual(result.pinnedItems, ['thread:pinned']);
  assert.deepEqual(result.sections.map(section => section.items), [
    ['thread:keep', 'project:first'], ['thread:there', 'project:second'],
  ]);
  assert.deepEqual(canonical.sections[0].items, ['thread:keep', 'project:first', 'project:second']);
  assert.equal(canonical.projects[0].pinned, true);
  assert.deepEqual(buildSessionRows([], { navigation: result }).map(row => row.label), [
    '置顶', 'Second', 'Work', 'Existing pin', 'Other', '项目', 'Third',
  ]);
  assert.deepEqual(other.update(result, { projectId: 'second', sectionId: null, pinned: false }), {
    projectId: 'second', pinned: false, sectionId: null,
  });
  const returned = sidebar.apply(canonical);
  assert.equal(returned.projects[1].sectionId, null);
  assert.deepEqual(returned.sections.map(section => section.items), [['thread:keep', 'project:first'], ['thread:there']]);
});

test('invalid writes are rejected and temporarily missing sections fall back to the Codex layout', t => {
  const stateDir = fixture(t);
  const sidebar = createProjectSidebar({ stateDir });
  assert.throws(() => sidebar.update(canonical, { projectId: 'missing', pinned: true }), { code: 'unknown-project' });
  assert.throws(() => sidebar.update(canonical, { projectId: 'third', sectionId: 'missing' }), { code: 'unknown-section' });
  assert.throws(() => sidebar.update(canonical, { projectId: 'third', pinned: 'false' }), { code: 'bad-request' });
  assert.throws(() => sidebar.update(canonical, { projectId: 'third' }), { code: 'bad-request' });
  assert.equal(existsSync(join(stateDir, 'project-sidebar.sqlite')), false);
  sidebar.update(canonical, { projectId: 'second', sectionId: 'other' });

  const withoutOther = { ...canonical, sections: canonical.sections.slice(0, 1) };
  assert.equal(sidebar.apply(withoutOther).projects[1].sectionId, 'work');
  assert.equal(sidebar.apply(canonical).projects[1].sectionId, 'other');
});

test('unreadable project preferences leave the Codex navigation and original data available', t => {
  const stateDir = fixture(t);
  const file = join(stateDir, 'project-sidebar.sqlite');
  writeFileSync(file, 'invalid data');
  const sidebar = createProjectSidebar({ stateDir });
  assert.deepEqual(sidebar.apply({ ...canonical, warnings: ['Codex warning'] }), {
    ...canonical,
    warnings: ['Codex warning', '项目侧栏设置暂不可读'],
  });
  assert.throws(() => sidebar.update(canonical, { projectId: 'second', pinned: true }));
  assert.equal(readFileSync(file, 'utf8'), 'invalid data');
});
