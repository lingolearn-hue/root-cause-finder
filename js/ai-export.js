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
              type: 'object', required: ['id', 'title', 'type', 'status', 'confidence'],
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
      text: 'OPERATION: EXPAND\nExtend the causal graph. Suggest additional root causes, contributing factors, intermediate effects, observable symptoms and causal relationships. Connect new nodes to existing nodes where plausible (keep asking "why?" until you reach fundamental root causes). Prefer specific, testable hypotheses. For each new node say in "rationale" why it is plausible and what evidence would confirm or refute it. Put data that should be collected to test the hypotheses into suggestedObservations and suggestedVariables.'
    },
    challenge: {
      label: 'Challenge', short: 'Find weak assumptions, missing evidence, contradictions and bias.',
      text: 'OPERATION: CHALLENGE\nCritically review the current analysis like a sceptical reviewer. Identify unsupported assumptions, missing evidence, contradictions between nodes and data, alternative explanations, missing causal connections and signs of confirmation bias. Report findings mainly in "issues" (use the issue types from the schema and reference nodeIds). You may propose updateNodes that lower confidence or set status "rejected" (with a "reason"), addNodes for alternative explanations, and suggestedObservations for evidence that would discriminate between explanations.'
    },
    analyze: {
      label: 'Analyze', short: 'Interpret observations, checklist results and statistics.',
      text: 'OPERATION: ANALYZE\nAnalyze the existing observations, checklist results and statistical analysis results. Suggest potential causal relationships supported by the data, relevant variables that are missing (suggestedVariables), additional data collection (suggestedObservations), interesting trends and potential leading indicators (as issues of type "trend" or "leading_indicator"), and further investigation activities (followUpQuestions). Reference supporting observation IDs and checklist answer IDs in evidenceRefs / relatedObservationIds / relatedChecklistAnswerIds. Always remember that correlation does not prove causation.'
    }
  };

  // ---------- serialization ----------
  function serialize(p, scope) {
    scope = scope || {};
    const nodeEv = (id, type) => p.evidenceRefs.filter(e => e.targetType === 'node' && e.targetId === id && e.evidenceType === type).map(e => e.evidenceId);
    const data = {
      schemaVersion: AI_SCHEMA_VERSION, projectId: p.id, exportedAt: U.nowIso(),
      project: { name: p.name, description: p.description, category: p.category, status: p.status, metadata: p.metadata, createdAt: p.createdAt, updatedAt: p.updatedAt },
      nodeTypes: M.NODE_TYPES.map(t => ({ id: t.id, label: t.label, zone: t.zone === 'under' ? 'cause (below ground)' : t.zone === 'trunk' ? 'central problem (trunk)' : 'consequence (above ground)' }))
    };
    if (scope.graph !== false) {
      data.nodes = p.nodes.map(n => ({
        id: n.id, title: n.title, description: n.description, type: n.type, status: n.status, confidence: n.confidence, notes: n.notes, origin: n.origin,
        evidenceRefs: p.evidenceRefs.filter(e => e.targetType === 'node' && e.targetId === n.id).map(e => e.id),
        relatedObservationIds: nodeEv(n.id, 'observation'), relatedChecklistAnswerIds: nodeEv(n.id, 'checklistAnswer'),
        relatedChecklistExecutionIds: nodeEv(n.id, 'checklistExecution'), relatedAnalysisResultIds: nodeEv(n.id, 'analysisResult'),
        createdAt: n.createdAt, updatedAt: n.updatedAt
      }));
      data.relationships = p.relationships.map(r => ({ id: r.id, sourceNodeId: r.sourceNodeId, targetNodeId: r.targetNodeId, description: r.description, confidence: r.confidence, cycleFlag: r.cycleFlag || undefined, evidenceRefs: p.evidenceRefs.filter(e => e.targetType === 'relationship' && e.targetId === r.id).map(e => e.id) }));
      data.evidenceReferences = p.evidenceRefs.map(e => ({ id: e.id, targetType: e.targetType, targetId: e.targetId, evidenceType: e.evidenceType, evidenceId: e.evidenceId || undefined, note: e.note || undefined }));
    }
    if (scope.variables !== false) data.variables = p.variables.map(v => ({ id: v.id, name: v.name, description: v.description, dataType: v.dataType, unit: v.unit, category: v.category, min: v.min, max: v.max, allowedValues: v.allowedValues.length ? v.allowedValues : undefined }));
    if (scope.observations && scope.observations !== 'none') {
      let obs = [...p.observations].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      if (scope.observations === 'linked') { const linked = new Set(p.evidenceRefs.filter(e => e.evidenceType === 'observation').map(e => e.evidenceId)); obs = obs.filter(o => linked.has(o.id)); }
      if (scope.observations === 'recent') { const lim = U.addDays(U.dayKey(new Date()), -(Number(scope.days) || 30)); obs = obs.filter(o => U.dayKey(o.timestamp) >= lim); }
      const max = Number(scope.maxObservations) || 500;
      data.observationsIncluded = Math.min(obs.length, max) + ' of ' + p.observations.length;
      data.observations = obs.slice(0, max).reverse().map(o => ({
        id: o.id, timestamp: o.timestamp, sourceType: o.sourceType, subject: o.subject || undefined, values: o.values, description: o.description || undefined,
        tags: o.tags && o.tags.length ? o.tags : undefined, relatedNodeIds: M.nodesForEvidence(p, 'observation', o.id).map(n => n.id), abnormal: o.metadata && o.metadata.abnormal ? true : undefined,
        checklistAnswerId: o.metadata && o.metadata.answerId ? o.metadata.answerId : undefined
      }));
    }
    if (scope.checklists !== false) {
      data.checklistTemplates = p.checklistTemplates.map(t => ({ id: t.id, name: t.name, description: t.description, questions: t.questions.map(q => ({ id: q.id, title: q.title, description: q.description || undefined, type: q.type, mandatory: q.mandatory, allowedValues: q.allowedValues.length ? q.allowedValues : undefined, variableId: q.variableId || undefined, thresholds: q.thresholds, condition: q.condition || undefined })) }));
      data.checklistExecutions = p.checklistExecutions.map(e => {
        const t = M.byId(p.checklistTemplates, e.templateId);
        return { id: e.id, templateId: e.templateId, executionDate: e.executionDate, subject: e.subject || undefined, status: e.status, comments: e.comments || undefined, relatedNodeIds: M.nodesForEvidence(p, 'checklistExecution', e.id).map(n => n.id),
          answers: e.answers.map(a => { const q = t && t.questions.find(x => x.id === a.questionId); return { id: a.id, questionId: a.questionId, value: a.value, comment: a.comment || undefined, abnormal: q && RCA.checklist.isAbnormal(q, a.value) ? true : undefined }; }) };
      });
    }
    if (scope.analysis !== false) data.analysisResults = p.analysisResults.map(r => ({ id: r.id, title: r.title, method: r.method, variables: r.variables, n: r.n, period: r.period, statistic: trimStat(r.statistic), interpretation: r.interpretation || undefined, missingData: r.missing, limitations: r.limitations, relatedNodeIds: M.nodesForEvidence(p, 'analysisResult', r.id).map(n => n.id), createdAt: r.createdAt }));
    if (scope.questions !== false) data.openQuestions = p.questions.filter(q => q.status === 'open').map(q => q.text);
    return data;
  }

  function trimStat(s) {
    if (!s) return s; const c = Object.assign({}, s);
    if (Array.isArray(c.lags)) c.lags = c.lags.filter(l => Number.isFinite(l.r)).map(l => ({ lag: l.lag, r: Number(l.r.toFixed(3)), n: l.n }));
    return JSON.parse(JSON.stringify(c, (k, v) => typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(4)) : v));
  }

  function buildPrompt(p, op, scope, extra, focusNodeId) {
    const data = serialize(p, scope);
    const focus = focusNodeId ? M.getNode(p, focusNodeId) : null;
    const ex = JSON.parse(JSON.stringify(EXAMPLE).replace('<projectId>', p.id));
    ex.operation = op;
    const lines = [
      'You are an experienced root cause analysis (RCA) facilitator and reliability engineer. You help investigate the problem described in the project data below.',
      '',
      OPS[op].text,
      focus ? '\nFOCUS: Concentrate on node "' + focus.title + '" (id ' + focus.id + ') and its causes/effects.' : '',
      extra ? '\nADDITIONAL INSTRUCTIONS FROM THE INVESTIGATOR:\n' + extra : '',
      '',
      'RULES (mandatory):',
      '1. Reply with exactly ONE JSON object that conforms to the RESPONSE JSON SCHEMA below. Put it in a single ```json code block. No other text before or after.',
      '2. Use "schemaVersion": "' + AI_SCHEMA_VERSION + '", "projectId": "' + p.id + '", "operation": "' + op + '".',
      '3. Preserve existing data: never rename, re-number or delete existing IDs, and do not repeat existing nodes or relationships in addNodes/addRelationships. Reference existing items by their exact IDs.',
      '4. Every NEW item (node, relationship, variable) needs a unique ID that starts with "ai-" (e.g. "ai-node-001", "ai-rel-001", "ai-var-001") and does not exist in the project data.',
      '5. All new nodes must have "status": "hypothesis". Never set any status to "confirmed" – only the investigator confirms causes.',
      '6. To change existing nodes or relationships use updateNodes / updateRelationships with the "id", only the changed fields, and a "reason". Be very cautious with nodes whose status is "confirmed".',
      '7. Relationship direction: sourceNodeId is the CAUSE, targetNodeId is the EFFECT. Do not create causal cycles.',
      '7a. TRUNK RULE: causes (root_cause, contributing_factor, external_factor) never link directly to consequences (intermediate_effect, observable_symptom). Every path from causes to consequences goes through a central_problem node: cause → central_problem → effect. Causes may link to other causes, effects to other effects.',
      '8. Node types: root_cause = fundamental underlying cause; contributing_factor = increases likelihood/severity; external_factor = outside the investigated system; central_problem = the main investigated problem; intermediate_effect = consequence of another event; observable_symptom = measurable/observable result.',
      '9. "confidence" (0–100) expresses how well the item is supported by the evidence. Statistical correlation alone is not proof of causation.',
      '10. Only cite evidence (evidenceRefs, relatedObservationIds, relatedChecklistAnswerIds) using IDs that exist in the project data and that actually support the item.',
      '11. Use "issues" for problems found and "followUpQuestions" for questions to the investigator. Use empty arrays where you have nothing to add.',
      '',
      'PROJECT DATA (JSON):',
      '```json', JSON.stringify(data, null, 1), '```',
      '',
      'RESPONSE JSON SCHEMA:',
      '```json', JSON.stringify(RESPONSE_SCHEMA), '```',
      '',
      'EXAMPLE RESPONSE (illustrative only – replace with your own content):',
      '```json', JSON.stringify(ex, null, 1), '```'
    ];
    return lines.filter(l => l !== '').join('\n').replace(/\nRULES/, '\n\nRULES').replace(/\nPROJECT DATA/, '\n\nPROJECT DATA').replace(/\nRESPONSE JSON SCHEMA/, '\n\nRESPONSE JSON SCHEMA').replace(/\nEXAMPLE RESPONSE/, '\n\nEXAMPLE RESPONSE');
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
