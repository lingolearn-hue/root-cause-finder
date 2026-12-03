/* RCA Workbench – app.js
 * Application shell: routing, navigation, project selector, Dashboard and Project Settings views.
 */
'use strict';

RCA.views = RCA.views || {};

RCA.app = (function () {
  const U = RCA.util, M = RCA.model, S = RCA.store;
  const { el } = U;

  const NAV = [
    { id: 'dashboard', label: 'Dashboard', short: 'Home', icon: '▦' },
    { id: 'tree', label: 'RCA Tree', short: 'Tree', icon: '🌳' },
    { id: 'collector', label: 'Data Collector', short: 'Data', icon: '✎' },
    { id: 'checklists', label: 'Checklists', short: 'Checks', icon: '☑' },
    { id: 'analysis', label: 'Analysis', short: 'Stats', icon: '∿' },
    { id: 'ai', label: 'AI Assistant', short: 'AI', icon: '✦' },
    { id: 'settings', label: 'Project Settings', short: 'Settings', icon: '⚙' }
  ];

  let currentView = null;

  function parseHash() {
    const h = location.hash.replace(/^#\/?/, '');
    const [view, qs] = h.split('?');
    const params = {};
    if (qs) for (const part of qs.split('&')) { const [k, v] = part.split('='); if (k) params[decodeURIComponent(k)] = decodeURIComponent(v || ''); }
    return { view: view || 'dashboard', params };
  }

  function go(view, params) {
    const qs = params ? Object.entries(params).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&') : '';
    const h = '#/' + view + (qs ? '?' + qs : '');
    if (location.hash === h) render(); else location.hash = h;
  }

  function buildShell() {
    const root = document.getElementById('app');
    U.clear(root);
    const nav = el('nav', { id: 'nav', class: 'nav' },
      NAV.map(n => el('a', { href: '#/' + n.id, class: 'nav-link', dataset: { view: n.id } },
        el('span', { class: 'nav-icon', 'aria-hidden': 'true' }, n.icon), el('span', { class: 'nav-label' }, n.label), el('span', { class: 'nav-short' }, n.short))));
    const top = el('header', { class: 'topbar' },
      el('button', { class: 'icon-btn menu-btn', title: 'Menu', onclick: () => document.body.classList.toggle('nav-open') }, '☰'),
      el('div', { class: 'brand' }, el('span', { class: 'brand-mark' }, '⟟'), 'RCA Workbench'),
      el('div', { class: 'project-picker', id: 'project-picker' }),
      el('span', { id: 'save-state', class: 'save-state saved' }, 'Saved'));
    const main = el('main', { id: 'main', class: 'main' });
    root.append(top, el('div', { class: 'body' }, nav, main));
    nav.addEventListener('click', () => document.body.classList.remove('nav-open'));
  }

  function renderPicker() {
    const host = document.getElementById('project-picker'); if (!host) return;
    U.clear(host);
    const projects = S.list();
    if (!projects.length) { host.appendChild(el('span', { class: 'muted' }, 'No project')); return; }
    const opts = projects.map(p => ({ value: p.id, label: p.name + (p.status === 'archived' ? ' (archived)' : '') }));
    const sel = U.select(opts, S.currentId, { 'aria-label': 'Current project' });
    sel.addEventListener('change', () => S.select(sel.value));
    host.append(sel, el('button', { class: 'btn small', title: 'New project', 'aria-label': 'New project', onclick: newProjectDialog }, '+'));
  }

  function render() {
    const { view, params } = parseHash();
    const main = document.getElementById('main');
    if (currentView && RCA.views[currentView] && RCA.views[currentView].leave) RCA.views[currentView].leave();
    currentView = view;
    if (RCA.charts) RCA.charts.destroyAll();
    document.querySelectorAll('.modal-overlay').forEach(m => m.remove());
    document.querySelectorAll('.nav-link').forEach(a => a.classList.toggle('active', a.dataset.view === view));
    U.clear(main);
    main.className = 'main view-' + view;
    const p = S.current();
    if (!p && view !== 'settings') { renderWelcome(main); return; }
    const v = RCA.views[view] || RCA.views.dashboard;
    try { v.render(main, p, params || {}); }
    catch (e) { console.error(e); main.appendChild(el('div', { class: 'error-box' }, 'Error rendering view: ' + e.message)); }
  }

  function renderWelcome(main) {
    main.appendChild(el('div', { class: 'welcome card' },
      el('h1', {}, 'RCA Workbench'),
      el('p', {}, 'Local-first root cause analysis: causal tree, evidence collection, checklists, correlation analysis and AI prompt exchange. All data stays in this browser until you export it.'),
      el('div', { class: 'row gap' },
        el('button', { class: 'btn primary', onclick: newProjectDialog }, 'Create project'),
        el('button', { class: 'btn', onclick: () => RCA.sample.chooser() }, 'Load example project…'),
        el('button', { class: 'btn', onclick: importDialog }, 'Import project / backup'))));
  }

  // ---------- dialogs ----------
  function newProjectDialog() {
    const name = el('input', { type: 'text', value: '' });
    const cat = el('input', { type: 'text', placeholder: 'e.g. Equipment failure, Quality, Health' });
    const desc = el('textarea', { rows: 3, placeholder: 'What problem is investigated?' });
    U.modal({
      title: 'New project',
      body: el('div', { class: 'form' }, U.field('Name', name), U.field('Category', cat), U.field('Description', desc)),
      buttons: [{ label: 'Cancel' }, {
        label: 'Create', kind: 'primary', onClick: async () => {
          if (!name.value.trim()) { U.toast('Please enter a name', 'error'); return false; }
          await S.create({ name: name.value.trim(), category: cat.value.trim(), description: desc.value.trim() });
          go('dashboard');
        }
      }]
    });
  }

  async function importDialog() {
    const f = await U.pickFile('.json,application/json'); if (!f) return;
    let parsed;
    try { parsed = S.parseImport(f.text); } catch (e) { U.modal({ title: 'Import failed', body: el('pre', { class: 'pre-wrap' }, e.message), buttons: [{ label: 'OK' }] }); return; }
    for (const item of parsed.items) {
      let mode = 'replace';
      if (S.get(item.project.id)) {
        const replace = await U.confirmDialog('A project with the id of "' + item.project.name + '" already exists. Replace it? (Cancel imports it as a copy.)', 'Replace', true);
        mode = replace ? 'replace' : 'copy';
      }
      await S.importProject(item.project, mode);
      if (item.warnings.length) U.toast(item.warnings.length + ' warning(s): ' + item.warnings[0], 'warn');
    }
    U.toast('Imported ' + parsed.items.length + ' project(s)', 'success');
    go('dashboard');
  }

  // ---------- Dashboard ----------
  RCA.views.dashboard = {
    render(main, p) {
      const nodes = p.nodes;
      const confirmedCauses = nodes.filter(n => n.status === 'confirmed' && M.nodeType(n.type).zone === 'under');
      const hyps = nodes.filter(n => n.status === 'hypothesis');
      const cyc = p.relationships.filter(r => r.cycleFlag).length;
      const head = el('div', { class: 'page-head' },
        el('div', {}, el('h1', {}, p.name), el('div', { class: 'muted' }, [p.category, 'Status: ' + p.status.replace('_', ' '), 'Updated ' + U.fmtDateTime(p.updatedAt)].filter(Boolean).join(' · '))),
        el('div', { class: 'row gap' }, el('button', { class: 'btn desktop-only', onclick: () => S.exportProject(p.id) }, 'Export project')));
      const stat = (label, value, view, cls) => el('a', { class: 'stat ' + (cls || ''), href: '#/' + view }, el('div', { class: 'stat-value' }, String(value)), el('div', { class: 'stat-label' }, label));
      const stats = el('div', { class: 'stats' },
        stat('RCA nodes', nodes.length, 'tree'),
        stat('Confirmed causes', confirmedCauses.length, 'tree', 'ok'),
        stat('Open hypotheses', hyps.length, 'tree', 'warn'),
        stat('Observations', p.observations.length, 'collector'),
        stat('Checklist runs', p.checklistExecutions.length, 'checklists'),
        stat('Analysis results', p.analysisResults.length, 'analysis'));

      const banners = [];
      if (cyc) banners.push(el('div', { class: 'banner warn' }, cyc + ' relationship(s) form a causal cycle and need review. ', el('a', { href: '#/tree' }, 'Open tree')));
      if (p.description) banners.unshift(el('p', { class: 'project-desc' }, p.description));

      // Confirmed causes and hypotheses list
      const causeList = el('div', { class: 'card' }, el('h3', {}, 'Causes and hypotheses'),
        nodes.length ? el('ul', { class: 'plain-list' },
          [...confirmedCauses, ...hyps.filter(n => M.nodeType(n.type).zone === 'under')].slice(0, 12).map(n =>
            el('li', {}, el('a', { href: '#/tree?node=' + encodeURIComponent(n.id) }, n.title), ' ',
              el('span', { class: 'badge status-' + n.status }, M.statusLabel(n.status)), ' ', el('span', { class: 'muted' }, n.confidence + '%'))))
          : el('p', { class: 'muted' }, 'No nodes yet. ', el('a', { href: '#/tree' }, 'Start the tree')));

      // Questions
      const qInput = el('input', { type: 'text', placeholder: 'Add an open investigation question…' });
      const addQ = () => { const t = qInput.value.trim(); if (!t) return; p.questions.unshift(M.newQuestionItem({ text: t })); S.touch(p, 'Question added'); render(); };
      qInput.addEventListener('keydown', e => { if (e.key === 'Enter') addQ(); });
      const openQ = p.questions.filter(q => q.status === 'open');
      const questions = el('div', { class: 'card' }, el('h3', {}, 'Outstanding investigation questions (' + openQ.length + ')'),
        el('div', { class: 'row gap' }, qInput, el('button', { class: 'btn small', onclick: addQ }, 'Add')),
        el('ul', { class: 'plain-list' }, openQ.slice(0, 15).map(q => el('li', { class: 'q-item' },
          el('input', { type: 'checkbox', title: 'Mark answered', onchange: () => { q.status = 'closed'; q.closedAt = U.nowIso(); S.touch(p, 'Question closed: ' + U.truncate(q.text, 60)); render(); } }),
          el('span', {}, q.text), q.source !== 'user' ? el('span', { class: 'badge' }, q.source) : null))));

      const execs = [...p.checklistExecutions].sort((a, b) => b.executionDate.localeCompare(a.executionDate)).slice(0, 6);
      const execCard = el('div', { class: 'card' }, el('h3', {}, 'Recent checklist executions'),
        execs.length ? el('ul', { class: 'plain-list' }, execs.map(e => {
          const t = M.byId(p.checklistTemplates, e.templateId);
          return el('li', {}, el('a', { href: '#/checklists?exec=' + encodeURIComponent(e.id) }, (t ? t.name : 'Checklist') + ' – ' + U.fmtDateTime(e.executionDate)),
            ' ', el('span', { class: 'badge' }, e.status), e.subject ? el('span', { class: 'muted' }, ' ' + e.subject) : null);
        })) : el('p', { class: 'muted' }, 'None yet.'));

      const results = [...p.analysisResults].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6);
      const resCard = el('div', { class: 'card' }, el('h3', {}, 'Latest analysis results'),
        results.length ? el('ul', { class: 'plain-list' }, results.map(r => el('li', {},
          el('a', { href: '#/analysis?result=' + encodeURIComponent(r.id) }, r.title || r.method), ' ',
          el('span', { class: 'muted' }, r.method + ', n=' + r.n)))) : el('p', { class: 'muted' }, 'None saved yet.'));

      const actCard = el('div', { class: 'card' }, el('h3', {}, 'Recent activity'),
        el('ul', { class: 'plain-list small' }, p.activity.slice(0, 12).map(a => el('li', {}, el('span', { class: 'muted' }, U.fmtDateTime(a.at) + ' '), a.text))));

      main.append(head, ...banners, stats, el('div', { class: 'grid2' }, causeList, questions, execCard, resCard, actCard));
    }
  };

  // ---------- Project settings ----------
  RCA.views.settings = {
    render(main, p) {
      main.appendChild(el('div', { class: 'page-head' }, el('h1', {}, 'Project Settings')));
      main.appendChild(appearanceCard());
      if (p) main.appendChild(projectForm(p));
      main.appendChild(projectList());
      main.appendChild(appDataCard());
    }
  };

  function appearanceCard() {
    const cur = RCA.theme.get();
    return el('div', { class: 'card' }, el('h3', {}, 'Appearance'),
      el('div', { class: 'row between wrap' }, el('span', {}, 'Theme'),
        el('div', { class: 'segmented', role: 'group', 'aria-label': 'Theme' }, [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([id, l]) =>
          el('button', { class: 'seg' + (cur === id ? ' on' : ''), 'aria-pressed': cur === id ? 'true' : 'false', onclick: () => RCA.theme.set(id) }, l)))),
      el('div', { class: 'muted small' }, 'Auto follows your phone or computer setting. Saved on this device.'));
  }

  function projectForm(p) {
    const name = el('input', { type: 'text', value: p.name });
    const cat = el('input', { type: 'text', value: p.category });
    const desc = el('textarea', { rows: 3, value: p.description });
    const status = U.select(M.PROJECT_STATUSES.map(s => ({ value: s, label: s.replace('_', ' ') })), p.status);
    const meta = el('textarea', { rows: 4, value: Object.entries(p.metadata || {}).map(([k, v]) => k + ' = ' + v).join('\n'), placeholder: 'key = value (one per line), e.g. site = Plant 2' });
    const save = () => {
      p.name = name.value.trim() || p.name; p.category = cat.value.trim(); p.description = desc.value; p.status = status.value;
      const md = {};
      for (const line of meta.value.split('\n')) { const i = line.indexOf('='); if (i > 0) md[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
      p.metadata = md;
      S.touch(p, null, 'meta'); renderPicker();
    };
    [name, cat, desc, meta].forEach(i => i.addEventListener('change', save));
    status.addEventListener('change', save);
    return el('div', { class: 'card' }, el('h3', {}, 'Current project'),
      el('div', { class: 'form two-col' }, U.field('Name', name), U.field('Category', cat), U.field('Status', status),
        U.field('Project ID', el('input', { type: 'text', value: p.id, readonly: true })),
        U.field('Description', desc), U.field('Metadata', meta)),
      el('div', { class: 'muted small' }, 'Created ' + U.fmtDateTime(p.createdAt) + ' · Schema v' + p.schemaVersion),
      el('div', { class: 'row gap wrap' },
        el('button', { class: 'btn', onclick: () => S.exportProject(p.id) }, 'Export project (JSON)'),
        el('button', { class: 'btn', onclick: () => RCA.collector.exportCsv(p) }, 'Export observations (CSV)'),
        el('button', { class: 'btn', onclick: () => RCA.checklist.exportCsv(p) }, 'Export checklist answers (CSV)'),
        el('button', { class: 'btn', onclick: () => checkIntegrity(p) }, 'Check data integrity'),
        el('button', { class: 'btn danger', onclick: () => clearDataDialog(p) }, 'Clear collected data…')));
  }

  function clearDataDialog(p) {
    const ana = el('input', { type: 'checkbox', checked: true });
    const ai = el('input', { type: 'checkbox' });
    U.modal({
      title: 'Clear collected data',
      body: el('div', { class: 'stack' },
        el('p', {}, 'Deletes ' + p.observations.length + ' observations and ' + p.checklistExecutions.length + ' checklist runs, plus their evidence links. Keeps the tree, variables/categories, journal and checklist templates.'),
        el('label', { class: 'row gap' }, ana, ' Also delete ' + p.analysisResults.length + ' saved analysis results'),
        el('label', { class: 'row gap' }, ai, ' Also delete AI exchange history'),
        el('p', { class: 'muted small' }, 'Tip: export the project first if you might need the data again. This cannot be undone.')),
      buttons: [{ label: 'Cancel' }, {
        label: 'Clear data', kind: 'danger', onClick: () => {
          const n = M.clearData(p, { analysis: ana.checked, aiHistory: ai.checked });
          S.touch(p, 'Cleared data: ' + n.observations + ' observations, ' + n.runs + ' runs, ' + n.analysis + ' analysis results');
          U.toast('Data cleared – structure kept', 'success'); RCA.app.go('settings');
        }
      }]
    });
  }

  function checkIntegrity(p) {
    const v = M.validateProject(p);
    U.modal({
      title: 'Data integrity', body: el('div', {},
        el('p', {}, v.errors.length ? v.errors.length + ' error(s)' : 'No errors found.'),
        v.errors.length ? el('ul', {}, v.errors.map(e => el('li', {}, e))) : null,
        v.warnings.length ? el('div', {}, el('p', {}, v.warnings.length + ' warning(s):'), el('ul', {}, v.warnings.map(e => el('li', {}, e)))) : null),
      buttons: [{
        label: 'Remove dangling references', onClick: () => { M.cleanup(p); M.refreshCycleFlags(p); S.touch(p, 'Integrity cleanup'); U.toast('Cleanup done', 'success'); }
      }, { label: 'Close', kind: 'primary' }]
    });
  }

  function projectList() {
    const rows = S.list().map(p => el('tr', { class: p.id === S.currentId ? 'current' : '' },
      el('td', {}, p.name), el('td', {}, p.category || ''), el('td', {}, p.status),
      el('td', {}, String(p.nodes.length)), el('td', {}, String(p.observations.length)), el('td', {}, U.fmtDateTime(p.updatedAt)),
      el('td', { class: 'actions' },
        p.id !== S.currentId ? el('button', { class: 'btn small', onclick: () => S.select(p.id) }, 'Open') : el('span', { class: 'badge' }, 'current'),
        el('button', { class: 'btn small', onclick: () => S.duplicate(p.id) }, 'Duplicate'),
        el('button', { class: 'btn small', onclick: () => S.setArchived(p.id, p.status !== 'archived') }, p.status === 'archived' ? 'Unarchive' : 'Archive'),
        el('button', { class: 'btn small', onclick: () => S.exportProject(p.id) }, 'Export'),
        el('button', {
          class: 'btn small danger', onclick: async () => {
            if (await U.confirmDialog('Delete project "' + p.name + '" permanently from this browser? Export it first if you need a backup.', 'Delete', true)) { await S.remove(p.id); U.toast('Project deleted'); }
          }
        }, 'Delete'))));
    return el('div', { class: 'card' }, el('div', { class: 'row between' }, el('h3', {}, 'All projects'),
      el('div', { class: 'row gap' }, el('button', { class: 'btn small primary', onclick: newProjectDialog }, '+ New project'),
        el('button', { class: 'btn small', onclick: importDialog }, 'Import'))),
      el('div', { class: 'table-wrap' }, el('table', { class: 'table' },
        el('thead', {}, el('tr', {}, ['Name', 'Category', 'Status', 'Nodes', 'Obs.', 'Updated', ''].map(h => el('th', {}, h)))),
        el('tbody', {}, rows))));
  }

  function appDataCard() {
    const info = el('div', { class: 'muted small' }, 'Checking storage…');
    (async () => {
      const persistent = await RCA.db.isPersistent();
      const last = await RCA.db.getSetting('lastBackupAt');
      let persisted = false;
      try { persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false; } catch (e) { /* ignore */ }
      info.textContent = 'App ' + RCA.APP_VERSION + ' · ' + (persistent ? 'Storage: IndexedDB' : 'Storage: in-memory only (IndexedDB unavailable, data is lost on reload!)') +
        ' · Persistent storage: ' + (persisted ? 'granted' : 'not granted') + ' · Last full backup: ' + (last ? U.fmtDateTime(last) : 'never');
    })();
    return el('div', { class: 'card' }, el('h3', {}, 'Application data and backup'),
      el('div', { class: 'banner warn' }, 'All data is stored locally in this browser. Clearing browser data, private windows or removing the browser profile deletes it. Export backups regularly.'),
      info,
      el('div', { class: 'row gap wrap' },
        el('button', { class: 'btn primary', onclick: () => S.exportBackup().then(() => RCA.app.render()) }, 'Full backup (all projects)'),
        el('button', { class: 'btn', onclick: importDialog }, 'Restore backup / import project'),
        el('button', {
          class: 'btn', onclick: async () => {
            if (navigator.storage && navigator.storage.persist) { const ok = await navigator.storage.persist(); U.toast(ok ? 'Persistent storage granted' : 'Browser declined persistent storage', ok ? 'success' : 'warn'); render(); }
            else U.toast('Not supported by this browser', 'warn');
          }
        }, 'Request persistent storage'),
        el('button', { class: 'btn', onclick: () => RCA.sample.chooser() }, 'Add example project…')));
  }

  /** Copy header texts into data-label of cells so tables can render as cards on phones. */
  function labelTables(root) {
    root.querySelectorAll('table.table').forEach(t => {
      if (t.dataset.labelled) return;
      const heads = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
      if (!heads.length) return;
      t.querySelectorAll('tbody tr').forEach(tr => [...tr.children].forEach((td, i) => { if (heads[i]) td.setAttribute('data-label', heads[i]); }));
      t.dataset.labelled = '1';
    });
  }

  async function start() {
    buildShell();
    new MutationObserver(() => labelTables(document.body)).observe(document.body, { childList: true, subtree: true });
    try { await S.init(); }
    catch (e) { U.toast('Database error: ' + e.message, 'error'); }
    renderPicker();
    S.onChange((kind) => { renderPicker(); if (kind === 'project') render(); });
    window.addEventListener('hashchange', render);
    render();
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* ignore */ }
  }

  return { go, render, start, newProjectDialog, importDialog, renderPicker, parseHash };
})();

document.addEventListener('DOMContentLoaded', () => RCA.app.start());
