/* RCA Workbench – collector.js
 * Module 2: Data Collector. Variable definitions, activity observations (Mode A),
 * journal templates and entries (Mode B), filtering, timeline, CSV export.
 */
'use strict';

RCA.collector = (function () {
  const U = RCA.util, M = RCA.model, S = RCA.store;
  const { el } = U;
  let tab = 'observations';
  let filt = { from: '', to: '', source: '', subject: '', tag: '', text: '' };
  let journalId = null;
  let timelineVars = null;

  // ---------- helpers ----------
  function valuesSummary(p, o, max) {
    const parts = [];
    for (const [vid, v] of Object.entries(o.values || {})) {
      const variable = M.getVar(p, vid);
      parts.push((variable ? variable.name : vid) + ': ' + M.formatValue(variable, v));
    }
    return U.truncate(parts.join(' · '), max || 120);
  }

  function obsLabel(p, o) {
    const src = o.sourceType === 'checklist' ? '☑' : o.sourceType === 'journal' ? '📓' : '✎';
    return src + ' ' + U.fmtDateTime(o.timestamp) + (o.subject ? ' · ' + o.subject : '') + ' · ' + (valuesSummary(p, o, 60) || U.truncate(o.description, 60));
  }

  /** Input widget for one variable value. Returns {node, get}. */
  function valueInput(variable, value) {
    const t = variable ? variable.dataType : 'text';
    let node, get;
    if (t === 'number' || t === 'integer') {
      node = el('input', { type: 'number', step: t === 'integer' ? 1 : 'any', value: value === null || value === undefined ? '' : value, placeholder: variable.unit || '' });
      get = () => M.coerceValue(variable, node.value);
    } else if (t === 'boolean') {
      node = U.select([{ value: '', label: '–' }, { value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }], value === true ? 'true' : value === false ? 'false' : '');
      get = () => M.coerceValue(variable, node.value);
    } else if (t === 'single_select') {
      node = U.select([{ value: '', label: '–' }, ...(variable.allowedValues || []).map(a => ({ value: a, label: a }))], value || '');
      get = () => node.value || null;
    } else if (t === 'multi_select') {
      const cur = new Set(Array.isArray(value) ? value : []);
      const boxes = (variable.allowedValues || []).map(a => { const c = el('input', { type: 'checkbox', checked: cur.has(a) }); c.dataset.v = a; return el('label', { class: 'check inline' }, c, a); });
      node = el('div', { class: 'multi' }, boxes);
      get = () => { const v = boxes.map(b => b.firstChild).filter(c => c.checked).map(c => c.dataset.v); return v.length ? v : null; };
    } else if (t === 'date') {
      node = el('input', { type: 'date', value: value || '' }); get = () => node.value || null;
    } else if (t === 'datetime') {
      node = el('input', { type: 'datetime-local', value: value ? U.toLocalInput(value) : '' }); get = () => node.value ? U.fromLocalInput(node.value) : null;
    } else {
      node = el('input', { type: 'text', value: value || '' }); get = () => node.value.trim() || null;
    }
    if (variable && (variable.min !== null || variable.max !== null) && (t === 'number' || t === 'integer')) {
      if (variable.min !== null && variable.min !== '') node.setAttribute('min', variable.min);
      if (variable.max !== null && variable.max !== '') node.setAttribute('max', variable.max);
    }
    return { node, get };
  }

  function nodePicker(p, selectedIds) {
    const sel = new Set(selectedIds || []);
    const q = el('input', { type: 'search', placeholder: 'Filter nodes…' });
    const items = p.nodes.map(n => { const c = el('input', { type: 'checkbox', checked: sel.has(n.id) }); c.dataset.id = n.id; return el('label', { class: 'check' }, c, n.title, el('span', { class: 'muted small' }, ' ' + M.typeLabel(n.type))); });
    q.addEventListener('input', () => { const s = q.value.toLowerCase(); items.forEach(i => { i.style.display = i.textContent.toLowerCase().includes(s) ? '' : 'none'; }); });
    const box = el('div', { class: 'node-picker' }, p.nodes.length > 6 ? q : null, el('div', { class: 'scroll-box' }, items.length ? items : el('span', { class: 'muted small' }, 'No RCA nodes yet')));
    return { node: box, get: () => items.map(i => i.firstChild).filter(c => c.checked).map(c => c.dataset.id) };
  }

  // ---------- variable dialog ----------
  function variableDialog(p, v, onSaved) {
    const isNew = !v; v = v || M.newVariable();
    const name = el('input', { type: 'text', value: v.name === 'New variable' && isNew ? '' : v.name });
    const desc = el('input', { type: 'text', value: v.description });
    const dtype = U.select(M.DATA_TYPES.map(d => ({ value: d.id, label: d.label })), v.dataType);
    const unit = el('input', { type: 'text', value: v.unit, placeholder: 'e.g. °C, bar, h' });
    const cat = el('input', { type: 'text', value: v.category, placeholder: 'e.g. Process, Environment, Event' });
    const min = el('input', { type: 'number', step: 'any', value: v.min === null ? '' : v.min });
    const max = el('input', { type: 'number', step: 'any', value: v.max === null ? '' : v.max });
    const allowed = el('input', { type: 'text', value: (v.allowedValues || []).join(', '), placeholder: 'Comma-separated, for selections' });
    const def = el('input', { type: 'text', value: v.defaultValue === null ? '' : String(v.defaultValue) });
    const rangeRow = el('div', { class: 'row gap' }, U.field('Valid min', min), U.field('Valid max', max));
    const allowedRow = U.field('Allowed values', allowed);
    const sync = () => { const t = dtype.value; rangeRow.style.display = t === 'number' || t === 'integer' ? '' : 'none'; allowedRow.style.display = t === 'single_select' || t === 'multi_select' ? '' : 'none'; };
    dtype.addEventListener('change', sync); sync();
    U.modal({
      title: isNew ? 'New variable' : 'Edit variable',
      body: el('div', { class: 'form' }, U.field('Name', name), U.field('Description', desc), el('div', { class: 'row gap' }, U.field('Data type', dtype), U.field('Unit', unit)),
        U.field('Category', cat), rangeRow, allowedRow, U.field('Default value (optional)', def)),
      buttons: [{ label: 'Cancel' }, {
        label: 'Save', kind: 'primary', onClick: () => {
          if (!name.value.trim()) { U.toast('Name is required', 'error'); return false; }
          const dup = p.variables.find(x => x.id !== v.id && x.name.toLowerCase() === name.value.trim().toLowerCase());
          if (dup) { U.toast('A variable with this name already exists', 'error'); return false; }
          Object.assign(v, {
            name: name.value.trim(), description: desc.value.trim(), dataType: dtype.value, unit: unit.value.trim(), category: cat.value.trim(),
            min: min.value === '' ? null : Number(min.value), max: max.value === '' ? null : Number(max.value),
            allowedValues: U.splitList(allowed.value), updatedAt: U.nowIso()
          });
          v.defaultValue = def.value === '' ? null : M.coerceValue(v, def.value);
          if (isNew) p.variables.push(v);
          S.touch(p, (isNew ? 'Variable created: ' : 'Variable edited: ') + v.name);
          if (onSaved) onSaved(v);
        }
      }]
    });
  }

  // ---------- observation dialog ----------
  function observationDialog(p, o, opts) {
    opts = opts || {};
    const isNew = !o;
    o = o || M.newObservation(p.id, { sourceType: opts.sourceType || 'activity', timestamp: opts.timestamp || U.nowIso() });
    const tpl = o.sourceType === 'journal' ? M.byId(p.journalTemplates, o.metadata.templateId || opts.templateId) : null;
    if (isNew && tpl) { o.metadata.templateId = tpl.id; if (!o.subject) o.subject = tpl.defaultSubject || ''; }
    const readOnly = o.sourceType === 'checklist';
    const ts = el('input', { type: 'datetime-local', value: U.toLocalInput(o.timestamp), disabled: readOnly });
    const subject = el('input', { type: 'text', value: o.subject, placeholder: 'e.g. Pump P-101, Line 3, Myself', disabled: readOnly, list: 'subject-list' });
    const subjects = [...new Set(p.observations.map(x => x.subject).filter(Boolean))];
    const dl = el('datalist', { id: 'subject-list' }, subjects.map(s => el('option', { value: s })));
    const category = el('input', { type: 'text', value: o.metadata.category || '', placeholder: 'e.g. Inspection, Measurement, Event' });
    const desc = el('textarea', { rows: 3, value: o.description, placeholder: 'Observation (free text)' });
    const comments = el('textarea', { rows: 2, value: o.metadata.comments || '', placeholder: 'Comments' });
    const tags = el('input', { type: 'text', value: (o.tags || []).join(', '), placeholder: 'Comma-separated tags' });
    const rows = [];
    const valuesHost = el('div', { class: 'values' });
    const varOpts = () => p.variables.map(v => ({ value: v.id, label: v.name + (v.unit ? ' (' + v.unit + ')' : '') }));
    function addRow(varId, value, fixed) {
      const variable = M.getVar(p, varId) || p.variables[0];
      if (!variable) { U.toast('Create a variable first', 'warn'); return; }
      const row = { varId: variable.id };
      const inputHost = el('div', { class: 'grow' });
      const setInput = (vv, val) => { U.clear(inputHost); row.input = valueInput(vv, val === undefined ? vv.defaultValue : val); if (readOnly) row.input.node.setAttribute('disabled', ''); inputHost.appendChild(row.input.node); };
      let label;
      if (fixed || readOnly) label = el('span', { class: 'value-label' }, variable.name + (variable.unit ? ' (' + variable.unit + ')' : ''));
      else {
        label = U.select(varOpts(), variable.id);
        label.addEventListener('change', () => { row.varId = label.value; setInput(M.getVar(p, label.value)); });
      }
      setInput(variable, value);
      const rm = fixed || readOnly ? null : el('button', { class: 'icon-btn', title: 'Remove', onclick: () => { rowEl.remove(); rows.splice(rows.indexOf(row), 1); } }, '×');
      const rowEl = el('div', { class: 'value-row' }, label, inputHost, rm);
      rows.push(row); valuesHost.appendChild(rowEl);
    }
    const present = Object.keys(o.values || {});
    if (tpl) { for (const vid of tpl.variableIds) if (M.getVar(p, vid)) addRow(vid, o.values[vid], true); for (const vid of present) if (!tpl.variableIds.includes(vid) && M.getVar(p, vid)) addRow(vid, o.values[vid]); }
    else for (const vid of present) if (M.getVar(p, vid)) addRow(vid, o.values[vid]);
    const nodes = nodePicker(p, M.nodesForEvidence(p, 'observation', o.id).filter(n => !p.evidenceRefs.some(e => e.auto && e.evidenceId === o.id && e.targetId === n.id)).map(n => n.id));
    const autoNodes = p.evidenceRefs.filter(e => e.auto && e.evidenceType === 'observation' && e.evidenceId === o.id).map(e => M.getNode(p, e.targetId)).filter(Boolean);
    const linked = M.nodesForEvidence(p, 'observation', o.id);
    const body = el('div', { class: 'form' },
      readOnly ? el('div', { class: 'banner info' }, 'Generated from a checklist run. Values are edited in the checklist. ',
        el('a', { href: '#/checklists?exec=' + encodeURIComponent(o.metadata.executionId || '') }, 'Open checklist run')) : null,
      tpl ? el('div', { class: 'muted' }, 'Journal: ' + tpl.name) : null,
      el('div', { class: 'row gap' }, U.field('Date and time', ts), U.field('Subject', subject), dl),
      U.field('Category', category),
      el('h4', {}, 'Measurements / variable values'), valuesHost,
      readOnly ? null : el('div', { class: 'row gap' },
        el('button', { class: 'btn small', onclick: () => addRow(p.variables[0] && p.variables[0].id) }, '+ Add value'),
        el('button', { class: 'btn small', onclick: () => variableDialog(p, null, (v) => addRow(v.id)) }, '+ New variable')),
      U.field('Observation', desc), U.field('Comments', comments), U.field('Tags', tags),
      el('h4', {}, 'Related RCA nodes'), nodes.node,
      autoNodes.length ? el('div', { class: 'muted small' }, 'Also linked via checklist run: ' + autoNodes.map(n => n.title).join(', ')) : null,
      linked.length && !isNew ? el('div', { class: 'small' }, 'Open in tree: ', linked.map(n => el('a', { href: '#/tree?node=' + encodeURIComponent(n.id), class: 'chip' }, n.title))) : null,
      !isNew ? el('div', { class: 'muted small' }, 'ID ' + o.id + ' · source ' + o.sourceType + ' · modified ' + U.fmtDateTime(o.updatedAt)) : null);
    const buttons = [];
    if (!isNew && !readOnly) buttons.push({
      label: 'Delete', kind: 'danger', onClick: async () => {
        if (!await U.confirmDialog('Delete this observation?', 'Delete', true)) return false;
        p.observations = p.observations.filter(x => x.id !== o.id); M.removeEvidenceForEntity(p, 'observation', o.id);
        S.touch(p, 'Observation deleted'); refresh(); return true;
      }
    });
    buttons.push({ label: 'Cancel' });
    buttons.push({
      label: 'Save', kind: 'primary', onClick: () => {
        if (!readOnly) {
          const vals = {};
          for (const r of rows) { const v = r.input.get(); if (v !== null && v !== undefined) vals[r.varId] = v; }
          for (const [vid, val] of Object.entries(vals)) { const vv = M.getVar(p, vid); if (M.outOfRange(vv, val)) U.toast(vv.name + ' is outside the valid range', 'warn'); }
          if (!Object.keys(vals).length && !desc.value.trim()) { U.toast('Enter at least one value or an observation text', 'error'); return false; }
          o.values = vals; o.timestamp = U.fromLocalInput(ts.value); o.subject = subject.value.trim();
        }
        o.description = desc.value.trim(); o.tags = U.splitList(tags.value);
        o.metadata.category = category.value.trim() || undefined; o.metadata.comments = comments.value.trim() || undefined;
        o.updatedAt = U.nowIso();
        if (isNew) p.observations.push(o);
        M.setNodeLinks(p, 'observation', o.id, nodes.get(), false);
        S.touch(p, (isNew ? 'Observation added' : 'Observation edited') + (o.subject ? ': ' + o.subject : ''));
        refresh();
        if (opts.onSaved) opts.onSaved(o);
      }
    });
    U.modal({ title: isNew ? (o.sourceType === 'journal' ? 'New journal entry' : 'New observation') : 'Observation', body, buttons, wide: true });
  }

  // ---------- view ----------
  let mainRef = null, pRef = null;
  function refresh() { if (mainRef && pRef && document.body.contains(mainRef) && RCA.app.parseHash().view === 'collector') { U.clear(mainRef); render(mainRef, pRef, {}); } }

  function render(main, p, params) {
    mainRef = main; pRef = p;
    if (params.obs) {
      const o = M.byId(p.observations, params.obs);
      tab = 'observations';
      if (o) setTimeout(() => observationDialog(p, o), 0);
      history.replaceState(null, '', '#/collector');
    }
    if (params.tab) tab = params.tab;
    const tabs = [['observations', 'Observations'], ['journal', 'Journal'], ['variables', 'Variables'], ['timeline', 'Timeline']];
    main.append(el('div', { class: 'page-head' }, el('h1', {}, 'Data Collector'),
      el('div', { class: 'row gap' },
        el('button', { class: 'btn primary', onclick: () => observationDialog(p, null) }, '+ Activity observation'),
        el('button', { class: 'btn', onclick: () => exportCsv(p) }, 'CSV'))),
    el('div', { class: 'tabs' }, tabs.map(([id, label]) => el('button', { class: 'tab' + (tab === id ? ' active' : ''), onclick: () => { tab = id; refresh(); } }, label))));
    const body = el('div', { class: 'tab-body' }); main.appendChild(body);
    if (tab === 'observations') renderObservations(body, p);
    else if (tab === 'journal') renderJournal(body, p);
    else if (tab === 'variables') renderVariables(body, p);
    else renderTimeline(body, p);
  }

  function filteredObservations(p) {
    return p.observations.filter(o => {
      const d = U.dayKey(o.timestamp);
      if (filt.from && d < filt.from) return false;
      if (filt.to && d > filt.to) return false;
      if (filt.source && o.sourceType !== filt.source) return false;
      if (filt.subject && o.subject !== filt.subject) return false;
      if (filt.tag && !(o.tags || []).includes(filt.tag)) return false;
      if (filt.text) { const s = (o.description + ' ' + o.subject + ' ' + valuesSummary(p, o, 9999) + ' ' + (o.tags || []).join(' ')).toLowerCase(); if (!s.includes(filt.text.toLowerCase())) return false; }
      return true;
    }).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  }

  function renderObservations(body, p) {
    const subjects = [...new Set(p.observations.map(o => o.subject).filter(Boolean))].sort();
    const tags = [...new Set(p.observations.flatMap(o => o.tags || []))].sort();
    const from = el('input', { type: 'date', value: filt.from }), to = el('input', { type: 'date', value: filt.to });
    const src = U.select([{ value: '', label: 'All sources' }, ...M.SOURCE_TYPES.map(s => ({ value: s, label: s }))], filt.source);
    const subj = U.select([{ value: '', label: 'All subjects' }, ...subjects], filt.subject);
    const tag = U.select([{ value: '', label: 'All tags' }, ...tags], filt.tag);
    const text = el('input', { type: 'search', placeholder: 'Search…', value: filt.text });
    const listHost = el('div', {});
    const apply = () => { filt = { from: from.value, to: to.value, source: src.value, subject: subj.value, tag: tag.value, text: text.value }; drawList(); };
    [from, to, src, subj, tag].forEach(i => i.addEventListener('change', apply)); text.addEventListener('input', U.debounce(apply, 250));
    function drawList() {
      U.clear(listHost);
      const list = filteredObservations(p);
      listHost.appendChild(el('div', { class: 'muted small' }, list.length + ' of ' + p.observations.length + ' observations'));
      if (!list.length) { listHost.appendChild(el('p', { class: 'muted' }, 'No observations match.')); return; }
      listHost.appendChild(el('div', { class: 'table-wrap' }, el('table', { class: 'table clickable slim' },
        el('thead', {}, el('tr', {}, ['Date/time', 'Source', 'Subject', 'Values', 'Observation', 'Nodes', 'Tags'].map(h => el('th', {}, h)))),
        el('tbody', {}, list.slice(0, 500).map(o => {
          const nodes = M.nodesForEvidence(p, 'observation', o.id);
          const flags = o.metadata && o.metadata.abnormal ? el('span', { class: 'badge danger' }, 'abnormal') : null;
          return el('tr', { onclick: () => observationDialog(p, o) },
            el('td', { class: 'nowrap' }, U.fmtDateTime(o.timestamp)), el('td', {}, el('span', { class: 'badge src-' + o.sourceType }, o.sourceType)),
            el('td', {}, o.subject), el('td', {}, valuesSummary(p, o), flags), el('td', {}, U.truncate(o.description, 80)),
            el('td', {}, nodes.length ? String(nodes.length) : ''), el('td', {}, (o.tags || []).join(', ')));
        })))));
      if (list.length > 500) listHost.appendChild(el('p', { class: 'muted small' }, 'Showing first 500. Narrow the filter to see more.'));
    }
    const active = Object.values(filt).filter(Boolean).length;
    const bar = el('div', { class: 'filter-bar' }, U.field('From', from), U.field('To', to), U.field('Source', src), U.field('Subject', subj), U.field('Tag', tag), U.field('Search', text),
      el('button', { class: 'btn small', onclick: () => { filt = { from: '', to: '', source: '', subject: '', tag: '', text: '' }; refresh(); } }, 'Reset'));
    body.append(el('details', { class: 'filter-details', open: !RCA.isPhone() || active > 0 }, el('summary', {}, 'Filters' + (active ? ' (' + active + ' active)' : '')), bar), listHost);
    drawList();
  }

  // ---------- journal ----------
  function journalDialog(p, t) {
    const isNew = !t; t = t || M.newJournalTemplate();
    const name = el('input', { type: 'text', value: isNew ? '' : t.name, placeholder: 'e.g. Daily operation log' });
    const desc = el('input', { type: 'text', value: t.description });
    const freq = U.select([{ value: 'daily', label: 'Daily' }, { value: 'weekdays', label: 'Weekdays (Mon–Fri)' }, { value: 'weekly', label: 'Weekly' }], t.frequency);
    const start = el('input', { type: 'date', value: t.startDate || '' });
    const subj = el('input', { type: 'text', value: t.defaultSubject });
    const varHost = el('div', { class: 'scroll-box' });
    const drawVars = () => {
      U.clear(varHost);
      if (!p.variables.length) varHost.appendChild(el('span', { class: 'muted small' }, 'No variables yet – create some.'));
      for (const v of p.variables) { const c = el('input', { type: 'checkbox', checked: t.variableIds.includes(v.id) }); c.dataset.id = v.id; varHost.appendChild(el('label', { class: 'check' }, c, v.name, el('span', { class: 'muted small' }, ' ' + M.dataTypeLabel(v.dataType) + (v.unit ? ', ' + v.unit : '')))); }
    };
    drawVars();
    U.modal({
      title: isNew ? 'New journal template' : 'Edit journal template',
      body: el('div', { class: 'form' }, U.field('Name', name), U.field('Description', desc), el('div', { class: 'row gap' }, U.field('Expected frequency', freq), U.field('Start date', start)),
        U.field('Default subject', subj), el('h4', {}, 'Fields (variables)'), varHost,
        el('button', { class: 'btn small', onclick: () => { const checked = [...varHost.querySelectorAll('input:checked')].map(c => c.dataset.id); variableDialog(p, null, (v) => { t.variableIds = [...checked, v.id]; drawVars(); }); } }, '+ New variable')),
      buttons: [
        !isNew ? { label: 'Delete template', kind: 'danger', onClick: async () => { if (!await U.confirmDialog('Delete this journal template? Existing entries are kept as observations.', 'Delete', true)) return false; p.journalTemplates = p.journalTemplates.filter(x => x.id !== t.id); journalId = null; S.touch(p, 'Journal template deleted'); refresh(); } } : null,
        { label: 'Cancel' },
        {
          label: 'Save', kind: 'primary', onClick: () => {
            if (!name.value.trim()) { U.toast('Name is required', 'error'); return false; }
            Object.assign(t, { name: name.value.trim(), description: desc.value.trim(), frequency: freq.value, startDate: start.value, defaultSubject: subj.value.trim(), variableIds: [...varHost.querySelectorAll('input:checked')].map(c => c.dataset.id), updatedAt: U.nowIso() });
            if (isNew) p.journalTemplates.push(t);
            journalId = t.id; S.touch(p, 'Journal template saved: ' + t.name); refresh();
          }
        }].filter(Boolean)
    });
  }

  function expectedDays(t, from, to) {
    const out = [];
    if (t.frequency === 'weekly') return out; // handled separately
    for (let d = from; d <= to; d = U.addDays(d, 1)) {
      const wd = U.dayKeyToDate(d).getDay();
      if (t.frequency === 'weekdays' && (wd === 0 || wd === 6)) continue;
      out.push(d);
    }
    return out;
  }

  function isoWeek(k) { const d = U.dayKeyToDate(k); const t = new Date(d); t.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7)); const w1 = new Date(t.getFullYear(), 0, 4); return t.getFullYear() + '-W' + String(1 + Math.round(((t - w1) / 86400000 - 3 + ((w1.getDay() + 6) % 7)) / 7)).padStart(2, '0'); }

  function missingEntries(p, t) {
    const entries = p.observations.filter(o => o.sourceType === 'journal' && o.metadata.templateId === t.id);
    const days = new Set(entries.map(o => U.dayKey(o.timestamp)));
    const today = U.dayKey(new Date());
    const first = t.startDate || (entries.length ? [...days].sort()[0] : today);
    if (t.frequency === 'weekly') {
      const weeks = new Set([...days].map(isoWeek)); const miss = [];
      for (let d = first; d <= today; d = U.addDays(d, 7)) { const w = isoWeek(d); if (!weeks.has(w) && !miss.includes(w)) miss.push(w); }
      return { entries, days, missing: miss, unit: 'week' };
    }
    return { entries, days, missing: expectedDays(t, first, today).filter(d => !days.has(d)), unit: 'day' };
  }

  function renderJournal(body, p) {
    const tpls = p.journalTemplates;
    if (!journalId || !M.byId(tpls, journalId)) journalId = tpls[0] ? tpls[0].id : null;
    const head = el('div', { class: 'row gap wrap' });
    if (tpls.length) {
      const sel = U.select(tpls.map(t => ({ value: t.id, label: t.name })), journalId);
      sel.addEventListener('change', () => { journalId = sel.value; refresh(); });
      head.append(sel, el('button', { class: 'btn small', onclick: () => journalDialog(p, M.byId(tpls, journalId)) }, 'Edit template'));
    }
    head.appendChild(el('button', { class: 'btn small', onclick: () => journalDialog(p, null) }, '+ New journal template'));
    body.appendChild(head);
    const t = M.byId(tpls, journalId);
    if (!t) { body.appendChild(el('p', { class: 'muted' }, 'Create a journal template to record recurring entries (e.g. one per day) with a fixed set of fields.')); return; }
    const info = missingEntries(p, t);
    const today = U.dayKey(new Date());
    const newEntry = (day) => {
      const ts = day && day !== today ? new Date(U.dayKeyToDate(day).setHours(12, 0, 0, 0)).toISOString() : U.nowIso();
      observationDialog(p, null, { sourceType: 'journal', templateId: t.id, timestamp: ts });
    };
    body.appendChild(el('div', { class: 'row gap' }, el('button', { class: 'btn primary', onclick: () => newEntry(today) }, '+ Entry for today'),
      el('span', { class: 'muted' }, info.entries.length + ' entries · ' + info.missing.length + ' missing ' + info.unit + (info.missing.length === 1 ? '' : 's') + ' since ' + (t.startDate || 'first entry'))));
    // calendar strip (last 56 days)
    const cal = el('div', { class: 'calendar' });
    const counts = {}; for (const o of info.entries) { const d = U.dayKey(o.timestamp); counts[d] = (counts[d] || 0) + 1; }
    const missSet = new Set(info.unit === 'day' ? info.missing : []);
    for (let i = 55; i >= 0; i--) {
      const d = U.addDays(today, -i); const c = counts[d] || 0;
      const cls = c ? 'has' : missSet.has(d) ? 'miss' : 'none';
      cal.appendChild(el('button', { class: 'cal-day ' + cls, title: d + (c ? ': ' + c + ' entr' + (c > 1 ? 'ies' : 'y') : missSet.has(d) ? ': missing – click to add' : ''), onclick: () => newEntry(d) },
        el('span', {}, String(U.dayKeyToDate(d).getDate())), c > 1 ? el('sup', {}, String(c)) : null));
    }
    body.append(el('div', { class: 'card' }, el('h4', {}, 'Last 8 weeks'), cal,
      el('div', { class: 'legend-inline small' }, el('span', { class: 'cal-day has' }, ''), ' entry ', el('span', { class: 'cal-day miss' }, ''), ' missing ', el('span', { class: 'cal-day none' }, ''), ' not expected')));
    if (info.missing.length) body.appendChild(el('details', { class: 'card' }, el('summary', {}, 'Missing ' + info.unit + 's (' + info.missing.length + ')'),
      el('div', { class: 'chips' }, info.missing.slice(-120).reverse().map(d => info.unit === 'day' ? el('button', { class: 'chip', onclick: () => newEntry(d) }, d) : el('span', { class: 'chip' }, d)))));
    const vars = t.variableIds.map(id => M.getVar(p, id)).filter(Boolean);
    const entries = [...info.entries].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    body.appendChild(el('div', { class: 'table-wrap' }, el('table', { class: 'table clickable' },
      el('thead', {}, el('tr', {}, ['Date/time', 'Subject', ...vars.map(v => v.name + (v.unit ? ' (' + v.unit + ')' : '')), 'Notes'].map(h => el('th', {}, h)))),
      el('tbody', {}, entries.map(o => el('tr', { onclick: () => observationDialog(p, o) },
        el('td', { class: 'nowrap' }, U.fmtDateTime(o.timestamp)), el('td', {}, o.subject),
        ...vars.map(v => el('td', { class: M.outOfRange(v, o.values[v.id]) ? 'out-of-range' : '' }, M.formatValue(v, o.values[v.id]))),
        el('td', {}, U.truncate(o.description, 60))))))));
  }

  // ---------- variables ----------
  function usage(p, v) {
    const obs = p.observations.filter(o => o.values && v.id in o.values).length;
    const q = p.checklistTemplates.reduce((s, t) => s + t.questions.filter(qq => qq.variableId === v.id).length, 0);
    const j = p.journalTemplates.filter(t => t.variableIds.includes(v.id)).length;
    return { obs, q, j };
  }

  function renderVariables(body, p) {
    body.appendChild(el('div', { class: 'row gap' }, el('button', { class: 'btn primary', onclick: () => variableDialog(p, null, refresh) }, '+ New variable'),
      el('span', { class: 'muted small' }, 'Variables are reusable across activity observations, journals and checklists.')));
    if (!p.variables.length) { body.appendChild(el('p', { class: 'muted' }, 'No variables yet. Examples: Temperature (°C), Pressure (bar), Failure occurred (boolean), Operating mode (single selection).')); return; }
    body.appendChild(el('div', { class: 'table-wrap' }, el('table', { class: 'table' },
      el('thead', {}, el('tr', {}, ['Name', 'Type', 'Unit', 'Category', 'Range / values', 'Used in', ''].map(h => el('th', {}, h)))),
      el('tbody', {}, [...p.variables].sort((a, b) => (a.category + a.name).localeCompare(b.category + b.name)).map(v => {
        const u = usage(p, v);
        return el('tr', {}, el('td', {}, el('strong', {}, v.name), v.description ? el('div', { class: 'muted small' }, v.description) : null),
          el('td', {}, M.dataTypeLabel(v.dataType)), el('td', {}, v.unit), el('td', {}, v.category),
          el('td', {}, v.dataType === 'single_select' || v.dataType === 'multi_select' ? v.allowedValues.join(', ') : (v.min !== null || v.max !== null ? (v.min ?? '−∞') + ' … ' + (v.max ?? '∞') : '')),
          el('td', { class: 'small' }, u.obs + ' obs · ' + u.j + ' journals · ' + u.q + ' questions'),
          el('td', { class: 'actions' }, el('button', { class: 'btn small', onclick: () => variableDialog(p, v, refresh) }, 'Edit'),
            el('button', {
              class: 'btn small danger', onclick: async () => {
                const msg = u.obs || u.q || u.j ? 'Variable "' + v.name + '" is used in ' + u.obs + ' observation(s), ' + u.j + ' journal(s) and ' + u.q + ' checklist question(s). Deleting removes its values from all observations. Continue?' : 'Delete variable "' + v.name + '"?';
                if (!await U.confirmDialog(msg, 'Delete', true)) return;
                p.variables = p.variables.filter(x => x.id !== v.id);
                for (const o of p.observations) if (o.values && v.id in o.values) delete o.values[v.id];
                for (const t of p.journalTemplates) t.variableIds = t.variableIds.filter(id => id !== v.id);
                for (const t of p.checklistTemplates) for (const q of t.questions) if (q.variableId === v.id) q.variableId = null;
                S.touch(p, 'Variable deleted: ' + v.name); refresh();
              }
            }, 'Delete')));
      })))));
  }

  // ---------- timeline ----------
  function renderTimeline(body, p) {
    const numeric = p.variables.filter(v => M.isNumericType(v.dataType));
    if (timelineVars === null) timelineVars = numeric.slice(0, 3).map(v => v.id);
    const checks = numeric.map(v => { const c = el('input', { type: 'checkbox', checked: timelineVars.includes(v.id) }); c.addEventListener('change', () => { timelineVars = checks.filter(x => x.checked).map(x => x.dataset.id); draw(); }); c.dataset.id = v.id; return c; });
    body.append(el('div', { class: 'card' }, el('h4', {}, 'Variables'), el('div', { class: 'chips' }, numeric.map((v, i) => el('label', { class: 'check inline' }, checks[i], v.name))),
      numeric.length ? null : el('p', { class: 'muted' }, 'No numeric or boolean variables yet.')));
    const c1 = el('canvas', {}); const c2 = el('canvas', {});
    body.append(el('div', { class: 'card chart-card' }, el('h4', {}, 'Values over time'), el('div', { class: 'chart-box' }, c1)),
      el('div', { class: 'card chart-card' }, el('h4', {}, 'Observations per day (by source)'), el('div', { class: 'chart-box short' }, c2)));
    function draw() {
      const datasets = timelineVars.map((vid) => {
        const v = M.getVar(p, vid);
        const pts = p.observations.filter(o => o.values && o.values[vid] !== undefined && o.values[vid] !== null)
          .map(o => ({ x: new Date(o.timestamp).getTime(), y: typeof o.values[vid] === 'boolean' ? (o.values[vid] ? 1 : 0) : Number(o.values[vid]) }))
          .filter(pt => Number.isFinite(pt.y)).sort((a, b) => a.x - b.x);
        return { label: v.name + (v.unit ? ' (' + v.unit + ')' : '') + (v.dataType === 'boolean' ? ' [0/1]' : ''), data: pts, yAxisID: v.dataType === 'boolean' ? 'yb' : 'y', showLine: true, stepped: v.dataType === 'boolean' };
      });
      RCA.charts.timeChart(c1, datasets, { booleanAxis: datasets.some(d => d.yAxisID === 'yb') });
      const days = {}; for (const o of p.observations) { const d = U.dayKey(o.timestamp); days[d] = days[d] || { activity: 0, journal: 0, checklist: 0 }; days[d][o.sourceType] = (days[d][o.sourceType] || 0) + 1; }
      const keys = Object.keys(days).sort();
      RCA.charts.make(c2, {
        type: 'bar', data: { labels: keys, datasets: M.SOURCE_TYPES.map(s => ({ label: s, data: keys.map(k => days[k][s] || 0), stack: 's' })) },
        options: { responsive: true, maintainAspectRatio: false, scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 } } } }
      });
    }
    draw();
  }

  // ---------- CSV ----------
  function exportCsv(p) {
    const vars = p.variables;
    const header = ['observationId', 'timestamp', 'sourceType', 'subject', 'category', 'description', 'tags', 'relatedNodeIds', ...vars.map(v => v.name + (v.unit ? ' [' + v.unit + ']' : ''))];
    const rows = [header];
    for (const o of [...p.observations].sort((a, b) => a.timestamp.localeCompare(b.timestamp))) {
      rows.push([o.id, o.timestamp, o.sourceType, o.subject, o.metadata.category || '', o.description, o.tags, M.nodesForEvidence(p, 'observation', o.id).map(n => n.id),
        ...vars.map(v => { const x = o.values[v.id]; return x === undefined || x === null ? '' : typeof x === 'boolean' ? (x ? 1 : 0) : x; })]);
    }
    U.download('rca_observations_' + U.safeFileName(p.name) + '.csv', '﻿' + U.toCsv(rows), 'text/csv');
  }

  RCA.views.collector = { render };
  return { obsLabel, valuesSummary, valueInput, variableDialog, observationDialog, nodePicker, exportCsv, missingEntries };
})();
