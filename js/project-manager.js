/* RCA Workbench – project-manager.js
 * In-memory project registry backed by IndexedDB, autosave, activity log,
 * project lifecycle (create, duplicate, archive, delete), import/export and full backup.
 */
'use strict';

RCA.store = (function () {
  const U = RCA.util, M = RCA.model;
  const projects = new Map();
  let currentId = null;
  const listeners = new Set();
  const dirty = new Set();
  let saveState = 'saved';

  async function init() {
    await RCA.db.open();
    const all = await RCA.db.getAllProjects();
    for (const raw of all) { const p = M.migrate(raw); projects.set(p.id, p); }
    const last = await RCA.db.getSetting('currentProjectId');
    if (last && projects.has(last)) currentId = last;
    else if (projects.size) currentId = [...projects.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0].id;
  }

  const current = () => (currentId ? projects.get(currentId) : null);
  const list = () => [...projects.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const get = (id) => projects.get(id) || null;

  function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
  function emit(kind) { for (const fn of listeners) { try { fn(kind); } catch (e) { console.error(e); } } }

  const flush = U.debounce(async () => {
    const ids = [...dirty]; dirty.clear();
    try {
      for (const id of ids) { const p = projects.get(id); if (p) await RCA.db.putProject(p); }
      setSaveState('saved');
    } catch (e) {
      console.error(e); setSaveState('error');
      U.toast('Saving failed: ' + e.message, 'error');
    }
  }, 400);

  function setSaveState(s) { saveState = s; const ind = document.getElementById('save-state'); if (ind) { ind.textContent = s === 'saved' ? 'Saved' : s === 'saving' ? 'Saving…' : 'Save error'; ind.className = 'save-state ' + s; } }

  /** Mark project modified and schedule save. Optionally log an activity line. */
  function touch(p, activityText, kind) {
    p = p || current(); if (!p) return;
    p.updatedAt = U.nowIso();
    if (activityText) {
      p.activity.unshift({ at: p.updatedAt, text: activityText });
      if (p.activity.length > 300) p.activity.length = 300;
    }
    dirty.add(p.id); setSaveState('saving'); flush();
    emit(kind || 'data');
  }

  async function select(id) {
    if (!projects.has(id)) return;
    currentId = id; await RCA.db.setSetting('currentProjectId', id); emit('project');
  }

  async function create(fields) {
    const p = M.newProject(fields);
    projects.set(p.id, p); dirty.add(p.id);
    touch(p, 'Project created');
    await select(p.id);
    return p;
  }

  async function duplicate(id) {
    const src = projects.get(id); if (!src) return null;
    const p = U.clone(src);
    p.id = U.uid('project'); p.name = src.name + ' (copy)';
    p.createdAt = p.updatedAt = U.nowIso();
    for (const o of p.observations) o.projectId = p.id;
    for (const e of p.checklistExecutions) e.projectId = p.id;
    p.activity = [{ at: p.createdAt, text: 'Duplicated from "' + src.name + '"' }];
    projects.set(p.id, p); touch(p);
    await select(p.id);
    return p;
  }

  async function remove(id) {
    projects.delete(id); dirty.delete(id);
    await RCA.db.deleteProject(id);
    if (currentId === id) currentId = list()[0] ? list()[0].id : null;
    await RCA.db.setSetting('currentProjectId', currentId);
    emit('project');
  }

  function setArchived(id, archived) {
    const p = projects.get(id); if (!p) return;
    p.status = archived ? 'archived' : 'active';
    touch(p, archived ? 'Project archived' : 'Project restored from archive', 'project');
  }

  // ---------- export / import ----------
  function exportEnvelope(kind, payload) {
    return { format: 'rca-workbench', kind, schemaVersion: M.SCHEMA_VERSION, exportedAt: U.nowIso(), ...payload };
  }

  function exportProject(id) {
    const p = projects.get(id || currentId); if (!p) return;
    const json = JSON.stringify(exportEnvelope('project', { project: p }), null, 2);
    U.download('rca_' + U.safeFileName(p.name) + '_' + U.dayKey(new Date()) + '.json', json, 'application/json');
  }

  async function exportBackup() {
    const settings = await RCA.db.getAllSettings();
    const json = JSON.stringify(exportEnvelope('backup', { projects: list(), settings }), null, 2);
    U.download('rca_backup_' + U.dayKey(new Date()) + '.json', json, 'application/json');
    await RCA.db.setSetting('lastBackupAt', U.nowIso());
  }

  /** Parse an import file. Returns {projects:[...], kind} or throws with a clear message. */
  function parseImport(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('File is not valid JSON: ' + e.message); }
    let raws;
    if (data && data.format === 'rca-workbench' && data.kind === 'backup') raws = data.projects || [];
    else if (data && data.format === 'rca-workbench' && data.project) raws = [data.project];
    else if (data && Array.isArray(data.nodes) && data.id) raws = [data]; // bare project
    else throw new Error('Unrecognized file. Expected an RCA Workbench project or backup export.');
    if (data.schemaVersion && data.schemaVersion > M.SCHEMA_VERSION) throw new Error('File was created by a newer app version (schema ' + data.schemaVersion + ').');
    const out = [];
    for (const raw of raws) {
      const p = M.migrate(raw);
      const v = M.validateProject(p);
      if (v.errors.length) throw new Error('Project "' + (raw.name || raw.id) + '" failed validation:\n• ' + v.errors.slice(0, 10).join('\n• '));
      out.push({ project: p, warnings: v.warnings });
    }
    return { kind: data.kind || 'project', items: out };
  }

  /** mode: 'replace' keeps id (overwrites), 'copy' assigns a new id. */
  async function importProject(p, mode) {
    if (mode === 'copy' && projects.has(p.id)) {
      p.id = U.uid('project'); p.name += ' (imported)';
      for (const o of p.observations) o.projectId = p.id;
      for (const e of p.checklistExecutions) e.projectId = p.id;
    }
    projects.set(p.id, p);
    touch(p, 'Project imported');
    await select(p.id);
  }

  return {
    init, current, list, get, onChange, emit, touch, select, create, duplicate, remove, setArchived,
    exportProject, exportBackup, parseImport, importProject, get saveState() { return saveState; },
    get currentId() { return currentId; }
  };
})();
