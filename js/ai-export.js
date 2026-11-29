/* RCA Workbench – ai-export.js
 * AI integration (export side): response JSON schema, project serialization,
 * prompt generator for Expand / Challenge / Analyze, and the AI Assistant view shell.
 */
'use strict';

RCA.ai = RCA.ai || {};

(function () {
  const U = RCA.util, M = RCA.model, S = RCA.store;
  const { el } = U;
  const AI_SCHEMA_VERSION = '1.0';

  const str = { type: 'string' }, strArr = { type: 'array', items: { type: 'string' } };
  const conf = { type: 'number', minimum: 0, maximum: 100 };
  const ISSUE_TYPES = ['unsupported_assumption', 'missing_evidence', 'contradiction', 'alternative_explanation', 'missing_connection', 'confirmation_bias', 'data_quality', 'trend', 'leading_indicator', 'other'];

  /** Complete response schema (JSON Schema draft-07 subset; validated by ai-import.js). */
  const RESPONSE_SCHEMA = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'RCA Workbench AI response',
    type: 'object',
    required: ['schemaVersion', 'projectId', 'operation', 'changes'],
    properties: {
      schemaVersion: { type: 'string', enum: [AI_SCHEMA_VERSION] },
      projectId: str,
      operation: { type: 'string', enum: ['expand', 'challenge', 'analyze'] },
      generatedBy: str,
      summary: str,
      changes: {
        type: 'object',
        properties: {
          addNodes: {
            type: 'array', items: {
              type: 'object', required: ['id', 'title', 'type'],
              properties: {
                id: str, title: str, description: str, type: { type: 'string', enum: M.NODE_TYPE_IDS }, status: { type: 'string', enum: ['hypothesis'] },
                confidence: conf, evidenceRefs: strArr, relatedObservationIds: strArr, relatedChecklistAnswerIds: strArr, rationale: str
              }
            }
          },
          addRelationships: {
            type: 'array', items: {
              type: 'object', required: ['id', 'sourceNodeId', 'targetNodeId'],
              properties: { id: str, sourceNodeId: str, targetNodeId: str, description: str, confidence: conf, evidenceRefs: strArr }
            }
          },
          updateNodes: {
            type: 'array', items: {
              type: 'object', required: ['id'],
              properties: { id: str, title: str, description: str, type: { type: 'string', enum: M.NODE_TYPE_IDS }, status: { type: 'string', enum: ['hypothesis', 'rejected'] }, confidence: conf, notes: str, reason: str }
            }
          },
          updateRelationships: {
            type: 'array', items: { type: 'object', required: ['id'], properties: { id: str, description: str, confidence: conf, reason: str } }
          },
          suggestedObservations: {
            type: 'array', items: {
              type: 'object', required: ['description'],
              properties: { description: str, variableId: str, variableName: str, relatedNodeIds: strArr, rationale: str }
            }
          },
          suggestedVariables: {
            type: 'array', items: {
              type: 'object', required: ['id', 'name', 'dataType'],
              properties: { id: str, name: str, dataType: { type: 'string', enum: M.DATA_TYPE_IDS }, unit: str, description: str, category: str, allowedValues: strArr, rationale: str }
            }
          }
        }
      },
      issues: { type: 'array', items: { type: 'object', required: ['type', 'description'], properties: { type: { type: 'string', enum: ISSUE_TYPES }, description: str, nodeIds: strArr } } },
      followUpQuestions: strArr
    }
  };

  const EXAMPLE = {
    schemaVersion: AI_SCHEMA_VERSION, projectId: '<projectId>', operation: 'expand', generatedBy: 'external-ai',
    summary: 'Suggested additional causes and relationships.',
    changes: {
      addNodes: [{ id: 'ai-node-001', title: 'Insufficient lubrication', description: 'Potential contributing factor.', type: 'root_cause', status: 'hypothesis', confidence: 40, evidenceRefs: [], relatedObservationIds: [], relatedChecklistAnswerIds: [], rationale: 'Bearing wear is commonly caused by lubrication deficits.' }],
      addRelationships: [{ id: 'ai-rel-001', sourceNodeId: 'ai-node-001', targetNodeId: '<existing node id>', description: 'Insufficient lubrication may contribute to bearing wear.', confidence: 40, evidenceRefs: [] }],
      updateNodes: [], updateRelationships: [], suggestedObservations: [{ description: 'Record lubricant level daily', variableName: 'Lubricant level', relatedNodeIds: ['ai-node-001'], rationale: 'Tests the lubrication hypothesis.' }], suggestedVariables: []
    },
    issues: [{ type: 'missing_evidence', description: 'The lubrication condition has not been measured.', nodeIds: ['ai-node-001'] }],
    followUpQuestions: ['When was the lubrication system last inspected?']
  };

  const OPS = {
    expand: {
      label: 'Expand', short: 'Suggest additional causes, effects, symptoms and relationships.',
      text: 'TASK: EXPAND the causal graph. Add plausible, testable root causes, contributing factors, effects, symptoms and links to existing nodes (keep asking "why?"). Give a short rationale per node. Suggest data to collect.'
    },
    challenge: {
      label: 'Challenge', short: 'Find weak assumptions, missing evidence, contradictions and bias.',
      text: 'TASK: CHALLENGE the analysis as a sceptical reviewer: unsupported assumptions, missing evidence, contradictions, alternative explanations, missing links, confirmation bias. Report mainly as issues; you may lower confidence or reject nodes (updateNodes with reason) and add alternative explanations.'
    },
    analyze: {
      label: 'Analyze', short: 'Interpret observations, checklist results and statistics.',
      text: 'TASK: ANALYZE the observations, checklist runs and statistics. Suggest causal links supported by data (cite observation/answer IDs), missing variables, data to collect, trends and leading indicators (as issues), and next investigation steps.'
    }
  };

  // ---------- serialization (compact) ----------
  /** Remove null/undefined/''/empty arrays/empty objects recursively. */
  function prune(v) {
    if (Array.isArray(v)) return v.map(prune);
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, x] of Object.entries(v)) {
        const y = prune(x);
        if (y === null || y === undefined || y === '' || (Array.isArray(y) && !y.length) || (y && typeof y === 'object' && !Array.isArray(y) && !Object.keys(y).length)) continue;
        o[k] = y;
      }
      return o;
    }
    if (typeof v === 'number' && !Number.isInteger(v)) return Number(v.toFixed(3));
    return v;
  }

  const shortTime = (iso) => U.fmtDateTime(iso);
  const cut = (s, n) => (s ? U.truncate(String(s).replace(/\s+/g, ' '), n) : undefined);
  const bool01 = (v) => (v === true ? 1 : v === false ? 0 : v);

  /**
   * Compact project snapshot for prompts. Keys are short; a legend is given in the prompt.
   * Observations are a table (cols + rows); checklist-generated observations are omitted
   * because the checklist runs carry the same answers.
   */
  function serialize(p, scope) {
    scope = scope || {};
    const nodeEv = (id, type) => p.evidenceRefs.filter(e => e.targetType === 'node' && e.targetId === id && e.evidenceType === type).map(e => e.evidenceId);
    const data = { project: { name: p.name, desc: cut(p.description, 300), cat: p.category } };
    if (scope.graph !== false) {
      data.nodes = p.nodes.map(n => ({ id: n.id, ty: n.type, st: n.status, cf: n.confidence, ti: n.title, de: cut(n.description, 200), no: cut(n.notes, 200), ob: nodeEv(n.id, 'observation'), an: nodeEv(n.id, 'checklistAnswer'), ru: nodeEv(n.id, 'checklistExecution'), ar: nodeEv(n.id, 'analysisResult') }));
      data.links = p.relationships.map(r => ({ id: r.id, s: r.sourceNodeId, t: r.targetNodeId, cf: r.confidence, de: cut(r.description, 120), cyc: r.cycleFlag ? 1 : undefined }));
    }
    if (scope.variables !== false) data.vars = p.variables.map(v => ({ id: v.id, nm: v.name, ty: v.dataType, u: v.unit, al: v.allowedValues }));
    if (scope.observations && scope.observations !== 'none') {
      let obs = p.observations.filter(o => !(scope.checklists !== false && o.sourceType === 'checklist'));
      obs.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      if (scope.observations === 'linked') { const linked = new Set(p.evidenceRefs.filter(e => e.evidenceType === 'observation').map(e => e.evidenceId)); obs = obs.filter(o => linked.has(o.id)); }
      if (scope.observations === 'recent') { const lim = U.addDays(U.dayKey(new Date()), -(Number(scope.days) || 30)); obs = obs.filter(o => U.dayKey(o.timestamp) >= lim); }
      const max = Number(scope.maxObservations) || 500;
      obs = obs.slice(0, max).reverse();
      const varIds = p.variables.map(v => v.id).filter(id => obs.some(o => o.values && o.values[id] !== undefined && o.values[id] !== null));
      data.obs = {
        cols: ['id', 'time', 'src', 'subj', 'note', ...varIds],
        rows: obs.map(o => [o.id, shortTime(o.timestamp), o.sourceType[0], o.subject || '', cut(o.description, 100) || '', ...varIds.map(id => { const x = o.values[id]; return x === undefined ? null : bool01(x); })])
      };
    }
    if (scope.checklists !== false) {
      data.checklists = p.checklistTemplates.map(t => ({ id: t.id, nm: t.name, q: t.questions.map(q => [q.id, q.title, q.type, q.variableId || '']) }));
      data.runs = p.checklistExecutions.map(e => ({
        id: e.id, tpl: e.templateId, time: shortTime(e.executionDate), subj: e.subject, st: e.status === 'completed' ? undefined : e.status,
        nodes: M.nodesForEvidence(p, 'checklistExecution', e.id).map(n => n.id),
        a: e.answers.map(a => [a.id, a.questionId, a.count > 1 ? a.value + 'x' + a.count : a.value, ...(a.comment ? [cut(a.comment, 80)] : [])])
      }));
    }
    if (scope.analysis !== false) data.stats = p.analysisResults.map(r => ({ id: r.id, ti: r.title, me: r.method, n: r.n, per: r.period && r.period.from ? r.period.from + '..' + r.period.to : undefined, st: trimStat(r.statistic), in: r.interpretation, nodes: M.nodesForEvidence(p, 'analysisResult', r.id).map(n => n.id) }));
    if (scope.questions !== false) data.openQ = p.questions.filter(q => q.status === 'open').map(q => q.text);
    return prune(data);
  }

  function trimStat(s) {
    if (!s) return s; const c = Object.assign({}, s);
    delete c.lags; delete c.perVariable;
    if (Array.isArray(c.trends)) c.trends = c.trends.map(t => ({ v: t.name, n: t.n, slope30d: t.slopePer30d, rho: t.spearmanRho, p: t.p }));
    return c;
  }

  const LEGEND = 'Keys: ty=type st=status cf=confidence% ti=title de=description no=notes ob=observation ids an=checklist answer ids ru=checklist run ids ar=analysis ids; links: s=cause t=effect; vars: nm=name u=unit al=allowed values; obs: src a=activity j=journal, value columns are variable ids, booleans 1/0; runs.a=[answerId,questionId,value("yesx3"=yes counted 3 times),comment?]; checklists.q=[id,title,type,variableId].';

  const RESPONSE_TEMPLATE = (pid, op) => '{"schemaVersion":"1.0","projectId":"' + pid + '","operation":"' + op + '","summary":"…","changes":{' +
    '"addNodes":[{"id":"ai-n1","title":"…","type":"root_cause|contributing_factor|external_factor|intermediate_effect|observable_symptom","confidence":40,"description":"…","rationale":"…","relatedObservationIds":[],"relatedChecklistAnswerIds":[]}],' +
    '"addRelationships":[{"id":"ai-r1","sourceNodeId":"<cause id>","targetNodeId":"<effect id>","confidence":40,"description":"…"}],' +
    '"updateNodes":[{"id":"<existing>","confidence":30,"status":"hypothesis|rejected","reason":"…"}],"updateRelationships":[{"id":"<existing>","confidence":30,"reason":"…"}],' +
    '"suggestedVariables":[{"id":"ai-v1","name":"…","dataType":"number|integer|boolean|text|single_select|multi_select|date|datetime","unit":"…"}],' +
    '"suggestedObservations":[{"description":"…","variableName":"…"}]},' +
    '"issues":[{"type":"' + ISSUE_TYPES.join('|') + '","description":"…","nodeIds":[]}],"followUpQuestions":["…"]}';

  function buildPrompt(p, op, scope, extra, focusNodeId) {
    const data = serialize(p, scope);
    const focus = focusNodeId ? M.getNode(p, focusNodeId) : null;
    return [
      'Act as an expert root cause analysis facilitator. ' + OPS[op].text,
      focus ? 'Focus on node ' + focus.id + ' ("' + focus.title + '").' : '',
      extra ? 'Investigator note: ' + extra : '',
      'RULES: Reply with ONE minified JSON object in a ```json block, nothing else, matching the TEMPLATE; omit empty fields/arrays. ' +
      'Never change or reuse existing IDs; new IDs start with "ai-". New nodes are hypotheses; never set status "confirmed". ' +
      'Links go cause→effect. Causes (root_cause, contributing_factor, external_factor) reach effects (intermediate_effect, observable_symptom) only via the central_problem node. No cycles. ' +
      'Cite only existing IDs as evidence. Correlation is not causation.',
      LEGEND,
      'DATA:' + JSON.stringify(data),
      'TEMPLATE:' + RESPONSE_TEMPLATE(p.id, op)
    ].filter(Boolean).join('\n');
  }

  // ---------- view ----------
  let tab = 'export';
  let state = { op: 'expand', graph: true, variables: true, observations: 'all', days: 30, maxObservations: 500, checklists: true, analysis: true, questions: true, extra: '', focus: '' };
  let mainRef = null, pRef = null;

  function refresh() { if (mainRef && pRef && RCA.app.parseHash().view === 'ai') { U.clear(mainRef); render(mainRef, pRef, {}); } }

  function render(main, p, params) {
    mainRef = main; pRef = p;
    if (params.tab) tab = params.tab;
    main.append(el('div', { class: 'page-head' }, el('h1', {}, 'AI Assistant'),
      el('span', { class: 'muted small' }, 'No AI API is used. Copy the prompt into any chatbot, then paste its JSON answer here.')),
    el('div', { class: 'tabs' }, [['export', '1. Export prompt'], ['import', '2. Import response'], ['history', 'History (' + p.aiHistory.length + ')']].map(([id, l]) => el('button', { class: 'tab' + (tab === id ? ' active' : ''), onclick: () => { tab = id; refresh(); } }, l))));
    const body = el('div', { class: 'tab-body' }); main.appendChild(body);
    if (tab === 'export') renderExport(body, p);
    else if (tab === 'import') RCA.ai.renderImport(body, p, refresh);
    else RCA.ai.renderHistory(body, p);
  }

  function renderExport(body, p) {
    const opRadios = Object.entries(OPS).map(([id, o]) => {
      const r = el('input', { type: 'radio', name: 'aiop', value: id, checked: state.op === id }); r.addEventListener('change', () => { state.op = id; });
      return el('label', { class: 'op-card' + (state.op === id ? ' active' : '') }, r, el('strong', {}, o.label), el('span', { class: 'muted small' }, o.short));
    });
    const chk = (key, label) => { const c = el('input', { type: 'checkbox', checked: state[key] }); c.addEventListener('change', () => { state[key] = c.checked; }); return el('label', { class: 'check' }, c, label); };
    const obsSel = U.select([{ value: 'all', label: 'All observations' }, { value: 'recent', label: 'Recent (last N days)' }, { value: 'linked', label: 'Only observations linked to nodes' }, { value: 'none', label: 'No observations' }], state.observations);
    obsSel.addEventListener('change', () => { state.observations = obsSel.value; });
    const days = el('input', { type: 'number', min: 1, value: state.days }); days.addEventListener('change', () => { state.days = Number(days.value); });
    const maxO = el('input', { type: 'number', min: 10, value: state.maxObservations }); maxO.addEventListener('change', () => { state.maxObservations = Number(maxO.value); });
    const focus = U.select([{ value: '', label: '(whole tree)' }, ...p.nodes.map(n => ({ value: n.id, label: U.truncate(n.title, 50) }))], state.focus); focus.addEventListener('change', () => { state.focus = focus.value; });
    const extra = el('textarea', { rows: 3, value: state.extra, placeholder: 'Optional: context or questions for the AI' }); extra.addEventListener('input', () => { state.extra = extra.value; });
    const out = el('textarea', { rows: 16, class: 'mono', readonly: true, placeholder: 'Generated prompt appears here' });
    const info = el('div', { class: 'muted small' });
    const gen = () => {
      const scope = { graph: state.graph, variables: state.variables, observations: state.observations, days: state.days, maxObservations: state.maxObservations, checklists: state.checklists, analysis: state.analysis, questions: state.questions };
      const text = buildPrompt(p, state.op, scope, state.extra.trim(), state.focus);
      out.value = text;
      info.textContent = text.length.toLocaleString() + ' characters (≈ ' + Math.round(text.length / 4).toLocaleString() + ' tokens). Large prompts may exceed some chatbots\' limits – reduce observations if needed.';
      p.aiHistory.unshift({ id: U.uid('ai'), at: U.nowIso(), type: 'export', operation: state.op, chars: text.length, scope });
      if (p.aiHistory.length > 200) p.aiHistory.length = 200;
      S.touch(p, 'AI prompt generated (' + state.op + ')');
      return text;
    };
    body.append(el('div', { class: 'grid2 ai-grid' },
      el('div', { class: 'card' }, el('h3', {}, 'Operation'), el('div', { class: 'op-cards' }, opRadios), U.field('Focus node', focus), U.field('Extra instructions', extra)),
      el('div', { class: 'card' }, el('h3', {}, 'Included data'),
        chk('graph', 'RCA graph (nodes, relationships, evidence references)'), chk('variables', 'Variable definitions'),
        U.field('Observations', obsSel), el('div', { class: 'row gap' }, U.field('N days', days), U.field('Max observations', maxO)),
        chk('checklists', 'Checklist templates and executions'), chk('analysis', 'Analysis results (methods and limitations)'), chk('questions', 'Open investigation questions'),
        el('p', { class: 'muted small' }, 'The prompt contains the actual data. Nothing is sent anywhere by this app – you decide where to paste it.'))),
    el('div', { class: 'card' }, el('div', { class: 'row gap wrap' },
      el('button', { class: 'btn primary', onclick: gen }, 'Generate prompt'),
      el('button', { class: 'btn', onclick: async () => { const t = out.value || gen(); U.toast(await U.copyText(t) ? 'Prompt copied to clipboard' : 'Copy failed – select the text manually', 'success'); } }, 'Copy'),
      el('button', { class: 'btn', onclick: () => { const t = out.value || gen(); U.download('rca_prompt_' + state.op + '_' + U.safeFileName(p.name) + '.txt', t, 'text/plain'); } }, 'Download .txt'),
      el('button', { class: 'btn', onclick: () => U.download('rca_ai_response_schema.json', JSON.stringify(RESPONSE_SCHEMA, null, 2), 'application/json') }, 'Download schema')),
    info, out,
    el('p', { class: 'muted small' }, 'Next: paste the prompt into your AI chatbot, copy its JSON answer, and open “2. Import response”.')));
  }

  Object.assign(RCA.ai, { AI_SCHEMA_VERSION, RESPONSE_SCHEMA, ISSUE_TYPES, OPS, serialize, buildPrompt });
  RCA.views.ai = { render };
})();
