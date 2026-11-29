/* RCA Workbench – data-model.js
 * Unified, versioned data model: entity factories, enums, graph helpers,
 * evidence links, migration and integrity validation.
 */
'use strict';

RCA.model = (function () {
  const U = RCA.util;
  const SCHEMA_VERSION = 1;

  const NODE_TYPES = [
    { id: 'root_cause', label: 'Root cause', zone: 'under', base: -2 },
    { id: 'contributing_factor', label: 'Contributing factor', zone: 'under', base: -1 },
    { id: 'external_factor', label: 'External factor', zone: 'under', base: -1 },
    { id: 'central_problem', label: 'Central problem', zone: 'trunk', base: 0 },
    { id: 'intermediate_effect', label: 'Intermediate effect', zone: 'above', base: 1 },
    { id: 'observable_symptom', label: 'Observable symptom', zone: 'above', base: 2 }
  ];
  const NODE_TYPE_IDS = NODE_TYPES.map(t => t.id);
  const STATUSES = [
    { id: 'confirmed', label: 'Confirmed' },
    { id: 'hypothesis', label: 'Hypothesis' },
    { id: 'rejected', label: 'Rejected' }
  ];
  const STATUS_IDS = STATUSES.map(s => s.id);
  const PROJECT_STATUSES = ['active', 'on_hold', 'closed', 'archived'];

  const DATA_TYPES = [
    { id: 'number', label: 'Number' }, { id: 'integer', label: 'Integer' },
    { id: 'boolean', label: 'Boolean' }, { id: 'text', label: 'Text' },
    { id: 'single_select', label: 'Single selection' }, { id: 'multi_select', label: 'Multiple selection' },
    { id: 'date', label: 'Date' }, { id: 'datetime', label: 'Date/time' }
  ];
  const DATA_TYPE_IDS = DATA_TYPES.map(t => t.id);

  const QUESTION_TYPES = [
    { id: 'yes_no', label: 'Yes / No', dataType: 'boolean' },
    { id: 'yes_no_na', label: 'Yes / No / N/A', dataType: 'boolean' },
    { id: 'single_select', label: 'Single selection', dataType: 'single_select' },
    { id: 'multi_select', label: 'Multiple selection', dataType: 'multi_select' },
    { id: 'number', label: 'Numeric input', dataType: 'number' },
    { id: 'text', label: 'Text input', dataType: 'text' },
    { id: 'date', label: 'Date', dataType: 'date' },
    { id: 'datetime', label: 'Date/time', dataType: 'datetime' }
  ];

  const SOURCE_TYPES = ['activity', 'journal', 'checklist'];
  const EVIDENCE_TYPES = ['observation', 'checklistExecution', 'checklistAnswer', 'analysisResult', 'note'];

  const nodeType = (id) => NODE_TYPES.find(t => t.id === id) || NODE_TYPES[0];
  const typeLabel = (id) => (NODE_TYPES.find(t => t.id === id) || { label: id }).label;
  const statusLabel = (id) => (STATUSES.find(t => t.id === id) || { label: id }).label;
  const dataTypeLabel = (id) => (DATA_TYPES.find(t => t.id === id) || { label: id }).label;

  // ---------- factories ----------
  function newProject(fields) {
    const t = U.nowIso();
    return Object.assign({
      schemaVersion: SCHEMA_VERSION,
      id: U.uid('project'),
      name: 'New investigation',
      description: '',
      category: '',
      status: 'active',
      createdAt: t,
      updatedAt: t,
      metadata: {},
      nodes: [],
      relationships: [],
      observations: [],
      variables: [],
      journalTemplates: [],
      checklistTemplates: [],
      checklistExecutions: [],
      analysisResults: [],
      evidenceRefs: [],
      aiHistory: [],
      questions: [],
      activity: []
    }, fields || {});
  }

  function newNode(fields) {
    const t = U.nowIso();
    return Object.assign({
      id: U.uid('node'), title: 'New node', description: '', type: 'contributing_factor',
      status: 'hypothesis', confidence: 50, notes: '', x: null, y: null, manual: false,
      collapsed: false, origin: 'user', createdAt: t, updatedAt: t
    }, fields || {});
  }

  function newRelationship(fields) {
    const t = U.nowIso();
    return Object.assign({
      id: U.uid('rel'), sourceNodeId: '', targetNodeId: '', description: '', confidence: 50,
      cycleFlag: false, origin: 'user', createdAt: t, updatedAt: t
    }, fields || {});
  }

  function newVariable(fields) {
    const t = U.nowIso();
    return Object.assign({
      id: U.uid('var'), name: 'New variable', description: '', dataType: 'number', unit: '',
      category: '', min: null, max: null, allowedValues: [], defaultValue: null, createdAt: t, updatedAt: t
    }, fields || {});
  }

  function newObservation(projectId, fields) {
    const t = U.nowIso();
    return Object.assign({
      id: U.uid('obs'), projectId, timestamp: t, sourceType: 'activity', subject: '', values: {},
      description: '', tags: [], metadata: {}, createdAt: t, updatedAt: t
    }, fields || {});
  }

  function newJournalTemplate(fields) {
    const t = U.nowIso();
    return Object.assign({
      id: U.uid('jtpl'), name: 'Daily journal', description: '', frequency: 'daily',
      variableIds: [], defaultSubject: '', startDate: U.dayKey(new Date()), createdAt: t, updatedAt: t
    }, fields || {});
  }

  function newChecklistTemplate(fields) {
    const t = U.nowIso();
    return Object.assign({
      id: U.uid('ctpl'), name: 'New checklist', description: '', questions: [], createdAt: t, updatedAt: t
    }, fields || {});
  }

  function newQuestion(fields) {
    return Object.assign({
      id: U.uid('q'), title: 'New question', description: '', type: 'yes_no', mandatory: false,
      allowedValues: [], variableId: null, countVariableId: null, thresholds: { min: null, max: null, abnormalValue: null },
      condition: null // {questionId, operator:'equals'|'not_equals', value}
    }, fields || {});
  }

  function newExecution(projectId, fields) {
    const t = U.nowIso();
    return Object.assign({
      id: U.uid('exec'), templateId: '', projectId, executionDate: t, subject: '', answers: [],
      comments: '', status: 'draft', createdAt: t, updatedAt: t
    }, fields || {});
  }

  function newAnswer(fields) {
    return Object.assign({ id: U.uid('ans'), questionId: '', value: null, comment: '' }, fields || {});
  }

  function newEvidenceRef(fields) {
    return Object.assign({
      id: U.uid('ev'), targetType: 'node', targetId: '', evidenceType: 'observation', evidenceId: '',
      note: '', auto: false, createdAt: U.nowIso()
    }, fields || {});
  }

  function newAnalysisResult(fields) {
    return Object.assign({
      id: U.uid('ana'), createdAt: U.nowIso(), title: '', method: '', variables: [], n: 0,
      period: { from: null, to: null }, statistic: {}, missing: {}, limitations: [], settings: {}, notes: ''
    }, fields || {});
  }

  function newQuestionItem(fields) {
    return Object.assign({ id: U.uid('iq'), text: '', status: 'open', source: 'user', createdAt: U.nowIso() }, fields || {});
  }

  // ---------- lookups ----------
  const byId = (arr, id) => (arr || []).find(x => x.id === id) || null;
  const getNode = (p, id) => byId(p.nodes, id);
  const getVar = (p, id) => byId(p.variables, id);

  function evidenceFor(p, targetType, targetId) {
    return p.evidenceRefs.filter(e => e.targetType === targetType && e.targetId === targetId);
  }

  /** Nodes linked to a given evidence entity. */
  function nodesForEvidence(p, evidenceType, evidenceId) {
    const ids = new Set(p.evidenceRefs.filter(e => e.targetType === 'node' && e.evidenceType === evidenceType && e.evidenceId === evidenceId).map(e => e.targetId));
    return p.nodes.filter(n => ids.has(n.id));
  }

  /** Replace the set of nodes linked to one evidence entity (used by forms). */
  function setNodeLinks(p, evidenceType, evidenceId, nodeIds, auto) {
    p.evidenceRefs = p.evidenceRefs.filter(e => !(e.targetType === 'node' && e.evidenceType === evidenceType && e.evidenceId === evidenceId && (auto === undefined || !!e.auto === !!auto)));
    for (const nid of new Set(nodeIds || [])) {
      if (getNode(p, nid)) p.evidenceRefs.push(newEvidenceRef({ targetType: 'node', targetId: nid, evidenceType, evidenceId, auto: !!auto }));
    }
  }

  function addEvidence(p, targetType, targetId, evidenceType, evidenceId, note) {
    if (p.evidenceRefs.some(e => e.targetType === targetType && e.targetId === targetId && e.evidenceType === evidenceType && e.evidenceId === evidenceId)) return null;
    const ref = newEvidenceRef({ targetType, targetId, evidenceType, evidenceId, note: note || '' });
    p.evidenceRefs.push(ref);
    return ref;
  }

  function removeEvidenceForEntity(p, evidenceType, evidenceId) {
    p.evidenceRefs = p.evidenceRefs.filter(e => !(e.evidenceType === evidenceType && e.evidenceId === evidenceId));
  }

  // ---------- graph ----------
  function adjacency(p, rels) {
    const out = new Map(), inc = new Map();
    for (const n of p.nodes) { out.set(n.id, []); inc.set(n.id, []); }
    for (const r of (rels || p.relationships)) {
      if (out.has(r.sourceNodeId) && inc.has(r.targetNodeId)) {
        out.get(r.sourceNodeId).push(r.targetNodeId);
        inc.get(r.targetNodeId).push(r.sourceNodeId);
      }
    }
    return { out, inc };
  }

  function reachable(adj, start) {
    const seen = new Set(), stack = [start];
    while (stack.length) {
      const c = stack.pop();
      for (const nx of (adj.get(c) || [])) if (!seen.has(nx)) { seen.add(nx); stack.push(nx); }
    }
    return seen;
  }

  /** True if adding source→target would close a cycle. */
  function wouldCreateCycle(p, source, target, rels) {
    if (source === target) return true;
    const { out } = adjacency(p, rels);
    return reachable(out, target).has(source);
  }

  /** Relationship IDs that lie on a directed cycle (Tarjan SCC). */
  function cyclicRelationshipIds(p, rels, nodes) {
    rels = rels || p.relationships;
    const ids = (nodes || p.nodes).map(n => n.id);
    const out = new Map(ids.map(i => [i, []]));
    for (const r of rels) if (out.has(r.sourceNodeId) && out.has(r.targetNodeId)) out.get(r.sourceNodeId).push(r.targetNodeId);
    let index = 0; const idx = new Map(), low = new Map(), on = new Set(), st = [], comp = new Map(); let c = 0;
    function strong(v) {
      idx.set(v, index); low.set(v, index); index++; st.push(v); on.add(v);
      for (const w of out.get(v)) {
        if (!idx.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
        else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
      }
      if (low.get(v) === idx.get(v)) {
        let w; do { w = st.pop(); on.delete(w); comp.set(w, c); } while (w !== v); c++;
      }
    }
    for (const v of ids) if (!idx.has(v)) strong(v);
    const res = new Set();
    for (const r of rels) {
      if (r.sourceNodeId === r.targetNodeId) res.add(r.id);
      else if (comp.has(r.sourceNodeId) && comp.get(r.sourceNodeId) === comp.get(r.targetNodeId)) res.add(r.id);
    }
    return res;
  }

  function refreshCycleFlags(p) {
    const cyc = cyclicRelationshipIds(p);
    for (const r of p.relationships) r.cycleFlag = cyc.has(r.id);
    return cyc.size;
  }

  // ---------- trunk rule: causes reach effects only through the central problem ----------
  const zoneOf = (n) => (n ? nodeType(n.type).zone : null);

  /** True if a link source→target would bypass the trunk (cause ↔ effect directly). */
  function crossesGround(p, sourceId, targetId) {
    const zs = zoneOf(getNode(p, sourceId)), zt = zoneOf(getNode(p, targetId));
    return (zs === 'under' && zt === 'above') || (zs === 'above' && zt === 'under');
  }

  function trunkViolations(p) { return p.relationships.filter(r => crossesGround(p, r.sourceNodeId, r.targetNodeId)); }

  function centralProblems(p) { return p.nodes.filter(n => n.type === 'central_problem'); }

  /**
   * Replace a direct cause→effect link by cause→problem and problem→effect (existing links are reused).
   * Works on an existing relationship object or on plain {sourceNodeId,targetNodeId,description,confidence}.
   * Returns {ok, created:[rels], reason}.
   */
  function routeViaProblem(p, link, problemId, extra) {
    const problem = problemId ? getNode(p, problemId) : centralProblems(p)[0];
    if (!problem) return { ok: false, created: [], reason: 'No central problem node exists.' };
    let cause = link.sourceNodeId, effect = link.targetNodeId;
    if (zoneOf(getNode(p, cause)) === 'above') { const x = cause; cause = effect; effect = x; } // reversed link
    p.relationships = p.relationships.filter(r => r !== link && r.id !== link.id);
    const created = [];
    const ensure = (s, t) => {
      if (s === t || p.relationships.some(r => r.sourceNodeId === s && r.targetNodeId === t)) return;
      const r = newRelationship(Object.assign({ sourceNodeId: s, targetNodeId: t, description: link.description || '', confidence: link.confidence ?? 50 }, extra || {}));
      p.relationships.push(r); created.push(r);
    };
    ensure(cause, problem.id); ensure(problem.id, effect);
    return { ok: true, created, problem };
  }

  function fixTrunkViolations(p) {
    let fixed = 0;
    for (const r of trunkViolations(p)) if (routeViaProblem(p, r).ok) fixed++;
    return fixed;
  }

  // ---------- variables ----------
  function isNumericType(t) { return t === 'number' || t === 'integer' || t === 'boolean'; }

  function coerceValue(variable, raw) {
    if (raw === undefined || raw === null || raw === '') return null;
    switch (variable.dataType) {
      case 'number': { const n = Number(raw); return Number.isFinite(n) ? n : null; }
      case 'integer': { const n = Math.round(Number(raw)); return Number.isFinite(n) ? n : null; }
      case 'boolean':
        if (raw === true || raw === 'true' || raw === 'yes' || raw === 1 || raw === '1') return true;
        if (raw === false || raw === 'false' || raw === 'no' || raw === 0 || raw === '0') return false;
        return null;
      case 'multi_select': return Array.isArray(raw) ? raw.map(String) : U.splitList(raw);
      default: return String(raw);
    }
  }

  function formatValue(variable, v) {
    if (v === null || v === undefined || v === '') return '–';
    if (!variable) return Array.isArray(v) ? v.join(', ') : String(v);
    if (variable.dataType === 'boolean') return v ? 'Yes' : 'No';
    if (Array.isArray(v)) return v.join(', ');
    if (variable.dataType === 'datetime') return U.fmtDateTime(v);
    return String(v) + (variable.unit ? ' ' + variable.unit : '');
  }

  function outOfRange(variable, v) {
    if (!variable || typeof v !== 'number') return false;
    return (variable.min !== null && variable.min !== '' && v < Number(variable.min)) ||
      (variable.max !== null && variable.max !== '' && v > Number(variable.max));
  }

  // ---------- migration & validation ----------
  /** Bring any project object up to the current schema (idempotent). */
  function migrate(raw) {
    const p = newProject();
    Object.assign(p, raw || {});
    const arrays = ['nodes', 'relationships', 'observations', 'variables', 'journalTemplates', 'checklistTemplates',
      'checklistExecutions', 'analysisResults', 'evidenceRefs', 'aiHistory', 'questions', 'activity'];
    for (const k of arrays) if (!Array.isArray(p[k])) p[k] = [];
    if (!p.metadata || typeof p.metadata !== 'object') p.metadata = {};
    p.nodes = p.nodes.map(n => newNode(n));
    p.relationships = p.relationships.map(r => newRelationship(r));
    p.variables = p.variables.map(v => newVariable(v));
    p.observations = p.observations.map(o => newObservation(p.id, o));
    p.checklistTemplates = p.checklistTemplates.map(t => { const tt = newChecklistTemplate(t); tt.questions = (tt.questions || []).map(q => newQuestion(q)); return tt; });
    p.checklistExecutions = p.checklistExecutions.map(e => { const ee = newExecution(p.id, e); ee.answers = (ee.answers || []).map(a => newAnswer(a)); return ee; });
    p.evidenceRefs = p.evidenceRefs.map(e => newEvidenceRef(e));
    p.schemaVersion = SCHEMA_VERSION;
    return p;
  }

  /** Integrity check. Returns {errors:[], warnings:[]} – does not modify. */
  function validateProject(p) {
    const errors = [], warnings = [];
    if (!p || typeof p !== 'object') return { errors: ['Not an object'], warnings };
    if (!p.id) errors.push('Project has no id');
    const seen = new Set();
    const coll = ['nodes', 'relationships', 'observations', 'variables', 'journalTemplates', 'checklistTemplates', 'checklistExecutions', 'analysisResults', 'evidenceRefs'];
    for (const k of coll) for (const x of (p[k] || [])) {
      if (!x.id) errors.push(k + ': entry without id');
      else if (seen.has(x.id)) errors.push('Duplicate id: ' + x.id);
      else seen.add(x.id);
    }
    const nodeIds = new Set((p.nodes || []).map(n => n.id));
    for (const n of (p.nodes || [])) {
      if (!NODE_TYPE_IDS.includes(n.type)) errors.push('Node ' + n.id + ': unknown type ' + n.type);
      if (!STATUS_IDS.includes(n.status)) errors.push('Node ' + n.id + ': unknown status ' + n.status);
    }
    for (const r of (p.relationships || [])) {
      if (!nodeIds.has(r.sourceNodeId) || !nodeIds.has(r.targetNodeId)) errors.push('Relationship ' + r.id + ' references a missing node');
    }
    if (p.nodes && p.relationships) {
      const cyc = cyclicRelationshipIds(p);
      if (cyc.size) warnings.push(cyc.size + ' relationship(s) are part of a cycle and are flagged for review');
    }
    if (p.nodes && p.relationships) {
      const tv = trunkViolations(p).length;
      if (tv) warnings.push(tv + ' relationship(s) link causes directly to effects instead of going through the central problem');
    }
    const ok = new Set([...seen]);
    for (const e of (p.evidenceRefs || [])) {
      if (!ok.has(e.targetId)) warnings.push('Evidence ' + e.id + ' points to missing target ' + e.targetId);
      if (e.evidenceType !== 'note' && e.evidenceType !== 'checklistAnswer' && !ok.has(e.evidenceId)) warnings.push('Evidence ' + e.id + ' points to missing ' + e.evidenceType + ' ' + e.evidenceId);
    }
    return { errors, warnings };
  }

  /** Remove dangling references (after deletions). */
  function cleanup(p) {
    const ids = new Set();
    for (const k of ['nodes', 'relationships', 'observations', 'checklistExecutions', 'analysisResults']) for (const x of p[k]) ids.add(x.id);
    const nodeIds = new Set(p.nodes.map(n => n.id));
    p.relationships = p.relationships.filter(r => nodeIds.has(r.sourceNodeId) && nodeIds.has(r.targetNodeId));
    const answerIds = new Set(); for (const e of p.checklistExecutions) for (const a of e.answers) answerIds.add(a.id);
    p.evidenceRefs = p.evidenceRefs.filter(e => ids.has(e.targetId) && (e.evidenceType === 'note' || ids.has(e.evidenceId) || (e.evidenceType === 'checklistAnswer' && answerIds.has(e.evidenceId))));
  }

  /** Remove collected data (observations, checklist runs, analysis results) but keep tree, variables and templates. */
  function clearData(p, opts) {
    const o = Object.assign({ analysis: true, aiHistory: false }, opts || {});
    const n = { observations: p.observations.length, runs: p.checklistExecutions.length, analysis: o.analysis ? p.analysisResults.length : 0 };
    const kinds = new Set(['observation', 'checklistExecution', 'checklistAnswer']); if (o.analysis) kinds.add('analysisResult');
    p.evidenceRefs = p.evidenceRefs.filter(e => !kinds.has(e.evidenceType));
    p.observations = []; p.checklistExecutions = [];
    if (o.analysis) p.analysisResults = [];
    if (o.aiHistory && Array.isArray(p.aiHistory)) p.aiHistory = [];
    return n;
  }

  return {
    clearData,
    SCHEMA_VERSION, NODE_TYPES, NODE_TYPE_IDS, STATUSES, STATUS_IDS, PROJECT_STATUSES, DATA_TYPES, DATA_TYPE_IDS,
    QUESTION_TYPES, SOURCE_TYPES, EVIDENCE_TYPES, nodeType, typeLabel, statusLabel, dataTypeLabel,
    newProject, newNode, newRelationship, newVariable, newObservation, newJournalTemplate, newChecklistTemplate,
    newQuestion, newExecution, newAnswer, newEvidenceRef, newAnalysisResult, newQuestionItem,
    byId, getNode, getVar, evidenceFor, nodesForEvidence, setNodeLinks, addEvidence, removeEvidenceForEntity,
    crossesGround, trunkViolations, centralProblems, routeViaProblem, fixTrunkViolations,
    adjacency, reachable, wouldCreateCycle, cyclicRelationshipIds, refreshCycleFlags,
    isNumericType, coerceValue, formatValue, outOfRange, migrate, validateProject, cleanup
  };
})();
