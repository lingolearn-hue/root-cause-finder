/* RCA Workbench – ai-import.js
 * AI integration (import side): JSON extraction, schema validation, reference / duplicate /
 * cycle checks, change preview with per-item accept/reject, non-destructive apply, history.
 */
'use strict';

(function () {
  const U = RCA.util, M = RCA.model, S = RCA.store;
  const { el } = U;

  // ---------- generic schema validator (subset of JSON Schema) ----------
  function validateSchema(schema, data, path, errors) {
    path = path || '$'; errors = errors || [];
    const t = schema.type;
    const actual = Array.isArray(data) ? 'array' : data === null ? 'null' : typeof data;
    if (t) {
      const ok = t === 'integer' ? Number.isInteger(data) : t === 'number' ? typeof data === 'number' && Number.isFinite(data) : actual === t;
      if (!ok) { errors.push(path + ': expected ' + t + ', got ' + actual); return errors; }
    }
    if (schema.enum && !schema.enum.includes(data)) errors.push(path + ': value "' + data + '" not allowed (allowed: ' + schema.enum.join(', ') + ')');
    if (typeof data === 'number') {
      if (schema.minimum !== undefined && data < schema.minimum) errors.push(path + ': must be ≥ ' + schema.minimum);
      if (schema.maximum !== undefined && data > schema.maximum) errors.push(path + ': must be ≤ ' + schema.maximum);
    }
    if (actual === 'object') {
      for (const r of (schema.required || [])) if (!(r in data)) errors.push(path + ': missing required property "' + r + '"');
      for (const [k, sub] of Object.entries(schema.properties || {})) if (k in data && data[k] !== undefined) validateSchema(sub, data[k], path + '.' + k, errors);
    }
    if (actual === 'array' && schema.items) data.forEach((x, i) => validateSchema(schema.items, x, path + '[' + i + ']', errors));
    return errors;
  }

  function extractJson(text) {
    let s = String(text || '').trim();
    const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) s = fence[1].trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b < a) throw new Error('No JSON object found in the response.');
    return s.slice(a, b + 1);
  }

  // ---------- validation pipeline ----------
  /**
   * Returns {fatal:[], warnings:[], items:[], response}. Items are individually selectable changes.
   * Steps: syntax → schema version → project ID → schema → types/references → duplicates → cycles.
   */
  function analyze(p, text, opts) {
    opts = opts || {};
    const fatal = [], warnings = [], items = [];
    let resp;
    try { resp = JSON.parse(extractJson(text)); }
    catch (e) { fatal.push('1. JSON syntax: ' + e.message); return { fatal, warnings, items }; }
    if (!resp || typeof resp !== 'object' || Array.isArray(resp)) { fatal.push('Response must be a JSON object.'); return { fatal, warnings, items }; }
    if (resp.schemaVersion !== RCA.ai.AI_SCHEMA_VERSION) fatal.push('2. Schema version: expected "' + RCA.ai.AI_SCHEMA_VERSION + '", got "' + resp.schemaVersion + '".');
    if (resp.projectId !== p.id) { if (opts.ignoreProjectId) warnings.push('3. Project ID mismatch ignored (response: "' + resp.projectId + '").'); else fatal.push('3. Project ID: response is for "' + resp.projectId + '", current project is "' + p.id + '". (You can override below.)'); }
    // tolerate missing optional arrays, then validate
    resp.changes = resp.changes || {};
    const se = validateSchema(RCA.ai.RESPONSE_SCHEMA, resp);
    // status/type errors on individual items are handled per item below, so split them out
    const itemLevel = /^\$\.changes\.(addNodes|addRelationships|updateNodes|updateRelationships|suggestedVariables|suggestedObservations)\[\d+\]/;
    const itemErrors = {};
    for (const e of se) {
      const m = e.match(/^\$\.changes\.(\w+)\[(\d+)\]/);
      if (m && itemLevel.test(e)) (itemErrors[m[1] + ':' + m[2]] = itemErrors[m[1] + ':' + m[2]] || []).push(e.replace(/^\$\.changes\./, ''));
      else if (/^\$\.issues\[/.test(e)) warnings.push('Schema: ' + e);
      else fatal.push('4. Schema: ' + e);
    }
    if (fatal.length) return { fatal, warnings, items, response: resp };

    const ch = resp.changes;
    const arr = (k) => Array.isArray(ch[k]) ? ch[k] : [];
    const existingIds = new Set();
    for (const k of ['nodes', 'relationships', 'observations', 'variables', 'checklistTemplates', 'checklistExecutions', 'analysisResults', 'evidenceRefs']) for (const x of p[k]) existingIds.add(x.id);
    const answerIds = new Set(p.checklistExecutions.flatMap(e => e.answers.map(a => a.id)));
    const obsIds = new Set(p.observations.map(o => o.id));
    const seenNew = new Set(); const idMap = {};
    const mkId = (orig, prefix, warn) => {
      let id = orig;
      if (!id || existingIds.has(id) || seenNew.has(id)) { id = U.uid(prefix); warn.push((orig ? 'ID "' + orig + '" collides with an existing or duplicate ID' : 'Missing ID') + ' → new ID ' + id); }
      seenNew.add(id); if (orig && !(orig in idMap)) idMap[orig] = id; return id;
    };

    // 5/6: nodes
    arr('addNodes').forEach((n, i) => {
      const errs = (itemErrors['addNodes:' + i] || []).filter(e => !/\.status: value/.test(e)); const warn = [];
      if (n && n.status && n.status !== 'hypothesis') warn.push('Status "' + n.status + '" changed to "hypothesis" (AI suggestions start as hypotheses).');
      if (!n || typeof n !== 'object') { items.push({ kind: 'addNode', label: 'Invalid node #' + (i + 1), errors: ['Not an object'], warnings: [], checked: false }); return; }
      if (!M.NODE_TYPE_IDS.includes(n.type)) errs.push('Unknown node type "' + n.type + '"');
      if (!n.title || !String(n.title).trim()) errs.push('Missing title');
      if (p.nodes.some(x => x.title.trim().toLowerCase() === String(n.title || '').trim().toLowerCase())) warn.push('A node with the same title already exists.');
      if (n.id && M.getNode(p, n.id)) errs.push('ID "' + n.id + '" is an existing node – existing items must not be re-added (use updateNodes).');
      const newId = errs.length && n.id && M.getNode(p, n.id) ? U.uid('node') : mkId(n.id, 'node', warn);
      const obsRefs = [...new Set([...(n.relatedObservationIds || []), ...(n.evidenceRefs || []).filter(x => obsIds.has(x))])];
      const ansRefs = [...new Set([...(n.relatedChecklistAnswerIds || []), ...(n.evidenceRefs || []).filter(x => answerIds.has(x))])];
      const badObs = obsRefs.filter(x => !obsIds.has(x)), badAns = ansRefs.filter(x => !answerIds.has(x));
      const otherRefs = (n.evidenceRefs || []).filter(x => !obsIds.has(x) && !answerIds.has(x) && !existingIds.has(x));
      if (badObs.length) warn.push('Unknown observation IDs ignored: ' + badObs.join(', '));
      if (badAns.length) warn.push('Unknown checklist answer IDs ignored: ' + badAns.join(', '));
      if (otherRefs.length) warn.push('Unresolvable evidence references kept as notes: ' + otherRefs.join(', '));
      items.push({
        kind: 'addNode', origId: n.id, id: newId, label: 'Add ' + M.typeLabel(n.type) + ': ' + (n.title || '(untitled)'),
        detail: [n.description, n.rationale ? 'Rationale: ' + n.rationale : '', 'Confidence ' + (n.confidence === undefined ? 50 : Number(n.confidence) || 0) + '%'].filter(Boolean).join('\n'),
        data: { title: String(n.title || '').slice(0, 200), description: String(n.description || ''), type: n.type, confidence: n.confidence === undefined ? 50 : Math.max(0, Math.min(100, Number(n.confidence) || 0)), notes: n.rationale ? 'AI rationale: ' + n.rationale : '',
          obs: obsRefs.filter(x => obsIds.has(x)), ans: ansRefs.filter(x => answerIds.has(x)), notesRefs: otherRefs },
        errors: errs, warnings: warn, checked: !errs.length
      });
    });
    const newNodeIds = new Set(items.filter(x => x.kind === 'addNode' && !x.errors.length).map(x => x.id));
    const resolveNode = (id) => idMap[id] && newNodeIds.has(idMap[id]) ? idMap[id] : id;
    const nodeExists = (id) => !!M.getNode(p, id) || newNodeIds.has(id);

    // relationships (with cycle simulation)
    const simRels = p.relationships.map(r => ({ id: r.id, sourceNodeId: r.sourceNodeId, targetNodeId: r.targetNodeId }));
    const simNodes = [...p.nodes.map(n => ({ id: n.id })), ...[...newNodeIds].map(id => ({ id }))];
    const simP = { nodes: simNodes, relationships: simRels };
    arr('addRelationships').forEach((r, i) => {
      const errs = (itemErrors['addRelationships:' + i] || []).slice(); const warn = [];
      if (!r || typeof r !== 'object') { items.push({ kind: 'addRel', label: 'Invalid relationship #' + (i + 1), errors: ['Not an object'], warnings: [], checked: false }); return; }
      const s = resolveNode(r.sourceNodeId), t = resolveNode(r.targetNodeId);
      if (!nodeExists(s)) errs.push('Source node "' + r.sourceNodeId + '" does not exist');
      if (!nodeExists(t)) errs.push('Target node "' + r.targetNodeId + '" does not exist');
      if (s === t) errs.push('Self-relationship');
      if (p.relationships.some(x => x.sourceNodeId === s && x.targetNodeId === t)) errs.push('Relationship already exists');
      const id = mkId(r.id, 'rel', warn);
      const zoneOfId = (x) => { const n = M.getNode(p, x); if (n) return M.nodeType(n.type).zone; const it = items.find(q => q.kind === 'addNode' && q.id === x); return it ? M.nodeType(it.data.type).zone : null; };
      const zs = zoneOfId(s), zt = zoneOfId(t);
      const route = (zs === 'under' && zt === 'above') || (zs === 'above' && zt === 'under');
      if (route) { if (M.centralProblems(p).length) warn.push('Links a cause directly to an effect – will be routed through the central problem.'); else errs.push('Links a cause directly to an effect, and there is no central problem to route through.'); }
      let cycle = false;
      if (!errs.length && !route) {
        if (M.wouldCreateCycle(simP, s, t, simRels)) { cycle = true; warn.push('Creates a causal cycle – will be flagged for review if accepted.'); }
        simRels.push({ id, sourceNodeId: s, targetNodeId: t });
      }
      const nm = (x) => (M.getNode(p, x) || {}).title || (items.find(it => it.kind === 'addNode' && it.id === x) || { data: { title: x } }).data.title;
      items.push({
        kind: 'addRel', id, label: 'Link: ' + nm(s) + ' → ' + nm(t), detail: (r.description || '') + (r.confidence !== undefined ? '\nConfidence ' + r.confidence + '%' : ''),
        data: { sourceNodeId: s, targetNodeId: t, description: String(r.description || ''), confidence: Math.max(0, Math.min(100, Number(r.confidence) || 50)), route },
        errors: errs, warnings: warn, checked: !errs.length && !cycle
      });
    });

    // updates
    arr('updateNodes').forEach((u, i) => {
      const errs = (itemErrors['updateNodes:' + i] || []).filter(e => !/\.status: value/.test(e)); const warn = [];
      const n = u && M.getNode(p, u.id);
      if (!n) { items.push({ kind: 'updateNode', label: 'Update unknown node "' + (u && u.id) + '"', errors: ['Node does not exist'], warnings: [], checked: false }); return; }
      const diff = {};
      for (const k of ['title', 'description', 'type', 'status', 'confidence', 'notes']) if (k in u && u[k] !== n[k]) diff[k] = u[k];
      if (diff.status === 'confirmed') { delete diff.status; warn.push('AI may not confirm nodes – status change ignored.'); }
      if (diff.status && !M.STATUS_IDS.includes(diff.status)) { errs.push('Invalid status "' + diff.status + '"'); }
      if (diff.type && !M.NODE_TYPE_IDS.includes(diff.type)) errs.push('Invalid type "' + diff.type + '"');
      if (diff.confidence !== undefined) diff.confidence = Math.max(0, Math.min(100, Number(diff.confidence) || 0));
      if (!Object.keys(diff).length) return;
      if (n.status === 'confirmed') warn.push('Node is CONFIRMED – review carefully; not selected by default.');
      items.push({
        kind: 'updateNode', id: n.id, label: 'Update node: ' + n.title,
        detail: Object.entries(diff).map(([k, v]) => k + ': "' + U.truncate(String(n[k]), 60) + '" → "' + U.truncate(String(v), 60) + '"').join('\n') + (u.reason ? '\nReason: ' + u.reason : ''),
        data: { diff, reason: u.reason || '' }, errors: errs, warnings: warn, checked: !errs.length && n.status !== 'confirmed'
      });
    });
    arr('updateRelationships').forEach((u, i) => {
      const errs = (itemErrors['updateRelationships:' + i] || []).slice();
      const r = u && M.byId(p.relationships, u.id);
      if (!r) { items.push({ kind: 'updateRel', label: 'Update unknown relationship "' + (u && u.id) + '"', errors: ['Relationship does not exist'], warnings: [], checked: false }); return; }
      const diff = {}; for (const k of ['description', 'confidence']) if (k in u && u[k] !== r[k]) diff[k] = k === 'confidence' ? Math.max(0, Math.min(100, Number(u[k]) || 0)) : String(u[k]);
      if (!Object.keys(diff).length) return;
      const s = M.getNode(p, r.sourceNodeId), t = M.getNode(p, r.targetNodeId);
      items.push({ kind: 'updateRel', id: r.id, label: 'Update link: ' + (s ? s.title : '?') + ' → ' + (t ? t.title : '?'), detail: Object.entries(diff).map(([k, v]) => k + ': "' + r[k] + '" → "' + v + '"').join('\n') + (u.reason ? '\nReason: ' + u.reason : ''), data: { diff, reason: u.reason || '' }, errors: errs, warnings: [], checked: !errs.length });
    });

    // variables
    arr('suggestedVariables').forEach((v, i) => {
      const errs = (itemErrors['suggestedVariables:' + i] || []).slice(); const warn = [];
      if (!v || typeof v !== 'object') return;
      if (!M.DATA_TYPE_IDS.includes(v.dataType)) errs.push('Unknown data type "' + v.dataType + '"');
      const exists = p.variables.some(x => x.name.toLowerCase() === String(v.name || '').toLowerCase());
      if (exists) warn.push('A variable with this name already exists.');
      const id = mkId(v.id, 'var', warn);
      items.push({ kind: 'addVariable', id, label: 'Add variable: ' + v.name + ' (' + M.dataTypeLabel(v.dataType) + (v.unit ? ', ' + v.unit : '') + ')', detail: [v.description, v.rationale].filter(Boolean).join('\n'),
        data: { name: String(v.name || 'Variable'), dataType: v.dataType, unit: String(v.unit || ''), description: String(v.description || ''), category: String(v.category || 'AI suggested'), allowedValues: Array.isArray(v.allowedValues) ? v.allowedValues.map(String) : [] },
        errors: errs, warnings: warn, checked: !errs.length && !exists });
    });
    arr('suggestedObservations').forEach((o) => {
      if (!o || !o.description) return;
      items.push({ kind: 'question', label: 'Data to collect: ' + o.description, detail: o.rationale || '', data: { text: 'Collect data: ' + o.description + (o.variableName ? ' (' + o.variableName + ')' : '') + (o.rationale ? ' – ' + o.rationale : '') }, errors: [], warnings: [], checked: true });
    });
    (Array.isArray(resp.issues) ? resp.issues : []).forEach((x) => {
      if (!x || !x.description) return;
      const nodes = (x.nodeIds || []).map(id => M.getNode(p, id) || null).filter(Boolean).map(n => n.title);
      items.push({ kind: 'question', label: 'Issue [' + (x.type || 'other') + ']: ' + x.description, detail: nodes.length ? 'Nodes: ' + nodes.join(', ') : '', data: { text: '[' + (x.type || 'issue').replace(/_/g, ' ') + '] ' + x.description + (nodes.length ? ' (nodes: ' + nodes.join(', ') + ')' : ''), issue: x }, errors: [], warnings: [], checked: true });
    });
    (Array.isArray(resp.followUpQuestions) ? resp.followUpQuestions : []).forEach((q) => {
      if (typeof q !== 'string' || !q.trim()) return;
      items.push({ kind: 'question', label: 'Question: ' + q, data: { text: q }, errors: [], warnings: [], checked: true });
    });
    items.forEach((it, i) => { it.key = 'i' + i; });
    return { fatal, warnings, items, response: resp };
  }

  /** Apply selected items. Never overwrites observations, checklist results or confirmed nodes without explicit selection. */
  function apply(p, result, selectedKeys) {
    const sel = new Set(selectedKeys);
    const chosen = result.items.filter(it => sel.has(it.key) && !it.errors.length);
    const counts = { nodes: 0, relationships: 0, nodeUpdates: 0, relUpdates: 0, variables: 0, questions: 0, skipped: [] };
    const appliedNodeIds = [], appliedRelIds = [];
    const t = U.nowIso(); const stamp = U.fmtDate(t);
    const importId = U.uid('ai');
    for (const it of chosen.filter(x => x.kind === 'addNode')) {
      const n = M.newNode({ id: it.id, title: it.data.title, description: it.data.description, type: it.data.type, status: 'hypothesis', confidence: it.data.confidence, notes: it.data.notes, origin: 'ai', aiImportId: importId });
      p.nodes.push(n); appliedNodeIds.push(n.id); counts.nodes++;
      for (const o of it.data.obs) M.addEvidence(p, 'node', n.id, 'observation', o, 'Cited by AI');
      for (const a of it.data.ans) M.addEvidence(p, 'node', n.id, 'checklistAnswer', a, 'Cited by AI');
      for (const r of it.data.notesRefs) p.evidenceRefs.push(M.newEvidenceRef({ targetType: 'node', targetId: n.id, evidenceType: 'note', note: 'AI reference: ' + r }));
    }
    for (const it of chosen.filter(x => x.kind === 'addRel')) {
      if (!M.getNode(p, it.data.sourceNodeId) || !M.getNode(p, it.data.targetNodeId)) { counts.skipped.push(it.label + ' (a linked node was not accepted)'); continue; }
      if (p.relationships.some(r => r.sourceNodeId === it.data.sourceNodeId && r.targetNodeId === it.data.targetNodeId)) { counts.skipped.push(it.label + ' (duplicate)'); continue; }
      if (M.crossesGround(p, it.data.sourceNodeId, it.data.targetNodeId)) {
        const res = M.routeViaProblem(p, { sourceNodeId: it.data.sourceNodeId, targetNodeId: it.data.targetNodeId, description: it.data.description, confidence: it.data.confidence }, null, { origin: 'ai', aiImportId: importId });
        if (!res.ok) { counts.skipped.push(it.label + ' (' + res.reason + ')'); continue; }
        for (const r of res.created) { appliedRelIds.push(r.id); counts.relationships++; }
        continue;
      }
      const r = M.newRelationship({ id: it.id, origin: 'ai', aiImportId: importId, sourceNodeId: it.data.sourceNodeId, targetNodeId: it.data.targetNodeId, description: it.data.description, confidence: it.data.confidence });
      p.relationships.push(r); appliedRelIds.push(r.id); counts.relationships++;
    }
    for (const it of chosen.filter(x => x.kind === 'updateNode')) {
      const n = M.getNode(p, it.id); if (!n) continue;
      const { diff, reason } = it.data;
      for (const [k, v] of Object.entries(diff)) { if (k === 'notes') n.notes = (n.notes ? n.notes + '\n' : '') + '[AI ' + stamp + '] ' + v; else n[k] = v; }
      n.notes = (n.notes ? n.notes + '\n' : '') + '[AI ' + stamp + '] changed ' + Object.keys(diff).join(', ') + (reason ? ': ' + reason : '');
      n.updatedAt = t; counts.nodeUpdates++; appliedNodeIds.push(n.id);
    }
    for (const it of chosen.filter(x => x.kind === 'updateRel')) {
      const r = M.byId(p.relationships, it.id); if (!r) continue;
      Object.assign(r, it.data.diff); r.updatedAt = t; counts.relUpdates++; appliedRelIds.push(r.id);
    }
    for (const it of chosen.filter(x => x.kind === 'addVariable')) {
      p.variables.push(M.newVariable(Object.assign({ id: it.id }, it.data))); counts.variables++;
    }
    for (const it of chosen.filter(x => x.kind === 'question')) {
      p.questions.unshift(M.newQuestionItem({ text: it.data.text, source: 'ai' })); counts.questions++;
    }
    const cyc = M.refreshCycleFlags(p);
    const resp = result.response || {};
    p.aiHistory.unshift({
      id: importId, at: t, type: 'import', operation: resp.operation, summary: resp.summary || '', generatedBy: resp.generatedBy || '',
      counts, appliedNodeIds, appliedRelIds, proposed: result.items.length, accepted: chosen.length,
      issues: Array.isArray(resp.issues) ? resp.issues : [], followUpQuestions: Array.isArray(resp.followUpQuestions) ? resp.followUpQuestions : []
    });
    S.touch(p, 'AI suggestions imported (' + (resp.operation || '?') + '): ' + counts.nodes + ' nodes, ' + counts.relationships + ' links, ' + (counts.nodeUpdates + counts.relUpdates) + ' updates');
    return { counts, cycles: cyc, importId };
  }

  // ---------- UI ----------
  let draft = ''; let ignorePid = false; let current = null;

  function renderImport(body, p, refresh) {
    const ta = el('textarea', { rows: 10, class: 'mono', value: draft, placeholder: 'Paste the AI chatbot\'s JSON answer here (code fences are fine)…' });
    ta.addEventListener('input', () => { draft = ta.value; });
    const pid = el('input', { type: 'checkbox', checked: ignorePid }); pid.addEventListener('change', () => { ignorePid = pid.checked; });
    const out = el('div', {});
    const validate = () => { current = analyze(p, draft, { ignoreProjectId: ignorePid }); drawPreview(out, p, refresh); };
    body.append(el('div', { class: 'card' },
      el('div', { class: 'row gap wrap' },
        el('button', { class: 'btn', onclick: async () => { const f = await U.pickFile('.json,.txt,application/json,text/plain'); if (f) { draft = f.text; ta.value = f.text; validate(); } } }, 'Upload JSON file'),
        el('label', { class: 'check inline' }, pid, 'Ignore project ID mismatch'),
        el('button', { class: 'btn primary', onclick: validate }, 'Validate & preview')),
      ta), out);
    if (current) drawPreview(out, p, refresh);
  }

  function drawPreview(host, p, refresh) {
    U.clear(host);
    const r = current; if (!r) return;
    if (r.fatal.length) { host.appendChild(el('div', { class: 'card error-box' }, el('strong', {}, 'Import blocked'), el('ul', {}, r.fatal.map(e => el('li', {}, e))))); return; }
    const resp = r.response;
    const groups = [['addNode', 'New nodes'], ['addRel', 'New relationships'], ['updateNode', 'Node updates'], ['updateRel', 'Relationship updates'], ['addVariable', 'New variables'], ['question', 'Issues, questions and data to collect (added to open questions)']];
    const boxes = [];
    const cards = groups.map(([kind, title]) => {
      const its = r.items.filter(i => i.kind === kind); if (!its.length) return null;
      return el('div', { class: 'card' }, el('h4', {}, title + ' (' + its.length + ')'), el('ul', { class: 'change-list' }, its.map(it => {
        const c = el('input', { type: 'checkbox', checked: it.checked && !it.errors.length, disabled: it.errors.length ? true : null }); c.dataset.key = it.key; boxes.push(c);
        return el('li', { class: it.errors.length ? 'has-error' : it.warnings.length ? 'has-warn' : '' },
          el('label', { class: 'check' }, c, el('span', {}, it.label)),
          it.detail ? el('div', { class: 'muted small pre-wrap' }, it.detail) : null,
          it.errors.map(e => el('div', { class: 'err small' }, '✕ ' + e)), it.warnings.map(w => el('div', { class: 'warn-text small' }, '⚠ ' + w)));
      })));
    }).filter(Boolean);
    const setAll = (v) => boxes.forEach(b => { if (!b.disabled) b.checked = v; });
    host.append(el('div', { class: 'card' },
      el('h3', {}, 'Preview: ' + (resp.operation || '') + (resp.generatedBy ? ' · ' + resp.generatedBy : '')),
      resp.summary ? el('p', {}, resp.summary) : null,
      r.warnings.length ? el('div', { class: 'banner warn' }, el('ul', {}, r.warnings.map(w => el('li', {}, w)))) : null,
      el('p', { class: 'muted small' }, r.items.length + ' proposed change(s). Validation passed: JSON syntax, schema version, project ID, schema, node types, references, duplicate IDs and cycles. New nodes are added as hypotheses. Existing observations and checklist results are never modified.'),
      el('div', { class: 'row gap' }, el('button', { class: 'btn small', onclick: () => setAll(true) }, 'Select all'), el('button', { class: 'btn small', onclick: () => setAll(false) }, 'Select none'))),
    ...cards,
    el('div', { class: 'row gap' }, el('button', {
      class: 'btn primary', onclick: () => {
        const keys = boxes.filter(b => b.checked).map(b => b.dataset.key);
        if (!keys.length) { U.toast('Nothing selected', 'warn'); return; }
        const res = apply(p, current, keys);
        U.toast('Applied: ' + res.counts.nodes + ' nodes, ' + res.counts.relationships + ' links, ' + (res.counts.nodeUpdates + res.counts.relUpdates) + ' updates, ' + res.counts.variables + ' variables, ' + res.counts.questions + ' questions' + (res.counts.skipped.length ? '; skipped ' + res.counts.skipped.length : ''), 'success');
        if (res.cycles) U.toast(res.cycles + ' relationship(s) in cycles – flagged for review', 'warn');
        current = null; draft = '';
        RCA.app.go('ai', { tab: 'history' });
      }
    }, 'Apply selected changes'), el('button', { class: 'btn', onclick: () => { current = null; refresh(); } }, 'Discard')));
  }

  function renderHistory(body, p) {
    if (!p.aiHistory.length) { body.appendChild(el('p', { class: 'muted' }, 'No AI interactions yet.')); return; }
    body.appendChild(el('div', { class: 'stack' }, p.aiHistory.map(h => {
      if (h.type === 'export') return el('div', { class: 'card compact' }, el('strong', {}, '↗ Prompt exported'), el('span', { class: 'muted' }, ' · ' + h.operation + ' · ' + U.fmtDateTime(h.at) + ' · ' + (h.chars || 0).toLocaleString() + ' chars'));
      const nodes = (h.appliedNodeIds || []).map(id => M.getNode(p, id)).filter(Boolean);
      return el('div', { class: 'card' }, el('div', {}, el('strong', {}, '↙ AI response imported'), el('span', { class: 'muted' }, ' · ' + (h.operation || '?') + ' · ' + U.fmtDateTime(h.at) + ' · accepted ' + h.accepted + ' of ' + h.proposed)),
        h.summary ? el('p', {}, h.summary) : null,
        el('div', { class: 'small' }, h.counts.nodes + ' nodes, ' + h.counts.relationships + ' relationships, ' + (h.counts.nodeUpdates + h.counts.relUpdates) + ' updates, ' + h.counts.variables + ' variables, ' + h.counts.questions + ' questions'),
        nodes.length ? el('div', { class: 'chips' }, nodes.map(n => el('a', { class: 'chip', href: '#/tree?node=' + encodeURIComponent(n.id) }, n.title))) : null,
        h.issues && h.issues.length ? el('details', {}, el('summary', {}, 'Issues (' + h.issues.length + ')'), el('ul', { class: 'small' }, h.issues.map(i => el('li', {}, '[' + i.type + '] ' + i.description)))) : null,
        h.counts.skipped && h.counts.skipped.length ? el('div', { class: 'muted small' }, 'Skipped: ' + h.counts.skipped.join('; ')) : null);
    })));
  }

  Object.assign(RCA.ai, { validateSchema, extractJson, analyze, apply, renderImport, renderHistory });
})();
