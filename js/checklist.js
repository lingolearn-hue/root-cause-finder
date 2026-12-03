/* RCA Workbench – checklist.js
 * Module 3: Checklist Manager. Template builder (question types, variables, thresholds,
 * conditional display), executions, and de-duplicated observation generation for analysis.
 */
'use strict';

RCA.checklist = (function () {
  const U = RCA.util, M = RCA.model, S = RCA.store;
  const { el } = U;
  let tab = 'executions';
  let tplFilter = '';
  let mainRef = null, pRef = null;

  // ---------- answer helpers ----------
  /** Step/unit of a counter question (Yes taps add one step). */
  const stepOf = (q) => (q && Number(q.step) > 0 ? Number(q.step) : 1);
  const hasAmount = (q) => !!(q && (q.unit || stepOf(q) !== 1));
  function amountText(q, count) {
    const amt = Math.round(count * stepOf(q) * 1000) / 1000;
    return q.unit ? amt + ' ' + q.unit : '×' + amt;
  }
  function answerText(q, v, count) {
    if (v === 'yes' && typeof count === 'number' && count >= 1 && (count > 1 || hasAmount(q))) return 'Yes ' + amountText(q, count);
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '–';
    if (q && (q.type === 'yes_no' || q.type === 'yes_no_na')) return v === 'yes' ? 'Yes' : v === 'no' ? 'No' : v === 'na' ? 'N/A' : String(v);
    if (Array.isArray(v)) return v.join(', ');
    if (q && q.type === 'datetime') return U.fmtDateTime(v);
    return String(v);
  }

  function isAbnormal(q, v) {
    if (v === null || v === undefined || v === '') return false;
    const th = q.thresholds || {};
    if (q.type === 'number') {
      const n = Number(v);
      return (th.min !== null && th.min !== undefined && th.min !== '' && n < Number(th.min)) || (th.max !== null && th.max !== undefined && th.max !== '' && n > Number(th.max));
    }
    if (th.abnormalValue === null || th.abnormalValue === undefined || th.abnormalValue === '') return false;
    if (Array.isArray(v)) return v.includes(th.abnormalValue);
    return String(v) === String(th.abnormalValue);
  }

  function isVisible(q, answersByQ) {
    const c = q.condition; if (!c || !c.questionId) return true;
    const v = answersByQ[c.questionId];
    const eq = Array.isArray(v) ? v.map(String).includes(String(c.value)) : String(v === undefined || v === null ? '' : v) === String(c.value);
    return c.operator === 'not_equals' ? !eq : eq;
  }

  function toVariableValue(variable, q, v) {
    if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return null;
    if (q.type === 'yes_no' || q.type === 'yes_no_na') {
      if (variable.dataType === 'boolean') return v === 'yes' ? true : v === 'no' ? false : null;
      if (v === 'na') return null;
      return M.coerceValue(variable, v);
    }
    return M.coerceValue(variable, v);
  }

  function findAnswer(p, answerId) {
    for (const e of p.checklistExecutions) {
      const a = e.answers.find(x => x.id === answerId);
      if (a) { const t = M.byId(p.checklistTemplates, e.templateId); return { execution: e, answer: a, template: t, question: t ? t.questions.find(q => q.id === a.questionId) : null }; }
    }
    return null;
  }

  /** Create/update/remove observations generated from an execution. Idempotent: keyed by answer ID. */
  function syncObservations(p, exec) {
    const tpl = M.byId(p.checklistTemplates, exec.templateId);
    const existing = p.observations.filter(o => o.sourceType === 'checklist' && o.metadata && o.metadata.executionId === exec.id);
    const keep = new Set();
    const nodeIds = M.nodesForEvidence(p, 'checklistExecution', exec.id).map(n => n.id);
    if (tpl && exec.status === 'completed') {
      const byQ = {}; for (const a of exec.answers) byQ[a.questionId] = a.value;
      for (const a of exec.answers) {
        const q = tpl.questions.find(x => x.id === a.questionId);
        if (!q || !isVisible(q, byQ)) continue;
        const variable = q.variableId ? M.getVar(p, q.variableId) : null;
        const val = variable ? toVariableValue(variable, q, a.value) : null;
        // Counter (Yes taps) → numeric companion variable "<name> (count)" or "<name> (<unit>)" for analysis
        const counted = isYesNo(q) && typeof a.count === 'number' && (a.value === 'yes' || a.value === 'no');
        if ((val === null || val === undefined) && !counted) continue;
        let o = existing.find(x => x.metadata.answerId === a.id);
        if (!o) { o = M.newObservation(p.id, { sourceType: 'checklist' }); p.observations.push(o); }
        o.timestamp = exec.executionDate; o.subject = exec.subject; o.values = {};
        if (val !== null && val !== undefined) o.values[variable.id] = val;
        if (counted) {
          let cv = q.countVariableId ? M.getVar(p, q.countVariableId) : null;
          if (!cv) {
            const base = variable ? variable.name : q.title.trim();
            const nm = q.unit ? base + (variable ? ' amount' : '') : base + ' (count)';
            const dt = Number.isInteger(stepOf(q)) ? 'integer' : 'number';
            cv = p.variables.find(x => x.name === nm && M.isNumericType(x.dataType)) || M.newVariable({ name: nm, dataType: dt, unit: q.unit || '', category: tpl.name, min: 0, description: hasAmount(q) ? 'Amount from checklist "' + tpl.name + '" (each Yes tap = ' + stepOf(q) + (q.unit ? ' ' + q.unit : '') + ')' : 'How often "Yes" was tapped in checklist "' + tpl.name + '"' });
            if (!M.getVar(p, cv.id)) p.variables.push(cv);
            q.countVariableId = cv.id;
          }
          o.values[cv.id] = a.value === 'yes' ? Math.round(Math.max(1, a.count) * stepOf(q) * 1000) / 1000 : 0;
        }
        o.description = 'Checklist "' + tpl.name + '": ' + q.title + (a.comment ? ' – ' + a.comment : '');
        o.tags = ['checklist']; o.updatedAt = U.nowIso();
        o.metadata = { executionId: exec.id, answerId: a.id, questionId: q.id, templateId: tpl.id, abnormal: isAbnormal(q, a.value) || undefined };
        keep.add(o.id);
        M.setNodeLinks(p, 'observation', o.id, nodeIds, true);
      }
    }
    // Calorie total for templates whose items have kcal per step
    if (tpl && exec.status === 'completed' && tpl.questions.some(q => Number(q.kcal) > 0)) {
      const total = calorieTotal(tpl, exec.answers);
      if (total !== null) {
        let kv = tpl.kcalVariableId ? M.getVar(p, tpl.kcalVariableId) : null;
        if (!kv) {
          kv = p.variables.find(x => x.name === 'Calories' && M.isNumericType(x.dataType)) || M.newVariable({ name: 'Calories', dataType: 'integer', unit: 'kcal', category: 'Nutrition', min: 0, description: 'Sum of food items in checklist "' + tpl.name + '"' });
          if (!M.getVar(p, kv.id)) p.variables.push(kv);
          tpl.kcalVariableId = kv.id;
        }
        let o = existing.find(x => x.metadata.answerId === 'kcal:' + exec.id);
        if (!o) { o = M.newObservation(p.id, { sourceType: 'checklist' }); p.observations.push(o); }
        o.timestamp = exec.executionDate; o.subject = exec.subject; o.values = { [kv.id]: total };
        o.description = 'Checklist "' + tpl.name + '": calorie total'; o.tags = ['checklist']; o.updatedAt = U.nowIso();
        o.metadata = { executionId: exec.id, answerId: 'kcal:' + exec.id, templateId: tpl.id };
        keep.add(o.id); M.setNodeLinks(p, 'observation', o.id, nodeIds, true);
      }
    }
    const remove = existing.filter(o => !keep.has(o.id)).map(o => o.id);
    if (remove.length) {
      p.observations = p.observations.filter(o => !remove.includes(o.id));
      for (const id of remove) M.removeEvidenceForEntity(p, 'observation', id);
    }
    return { generated: keep.size, removed: remove.length };
  }

  /** Sum of kcal over answered counter items; null when no item with kcal was answered. */
  function calorieTotal(tpl, answers) {
    let total = 0, any = false;
    for (const a of answers) {
      const q = tpl.questions.find(x => x.id === a.questionId);
      if (!q || !(Number(q.kcal) >= 0) || q.kcal === null || q.kcal === undefined || q.kcal === '') continue;
      if (a.value === 'yes') { total += Math.max(1, a.count || 1) * Number(q.kcal); any = true; } else if (a.value === 'no') any = true;
    }
    return any ? Math.round(total) : null;
  }

  /** Picker for standard foods; returns new counter questions. */
  function foodPicker(onAdd) {
    const chosen = new Set();
    const search = el('input', { type: 'search', placeholder: 'Search foods…' });
    const list = el('div', { class: 'food-list' });
    const draw = () => {
      U.clear(list); const t = search.value.trim().toLowerCase(); let group = '';
      for (const f of RCA.FOODS) {
        if (t && !f.name.toLowerCase().includes(t)) continue;
        if (f.group !== group) { group = f.group; list.appendChild(el('div', { class: 'food-group' }, group)); }
        const cb = el('input', { type: 'checkbox', checked: chosen.has(f) }); cb.addEventListener('change', () => { if (cb.checked) chosen.add(f); else chosen.delete(f); });
        list.appendChild(el('label', { class: 'check food-item' }, cb, el('span', { class: 'grow' }, f.name), el('span', { class: 'muted small nowrap' }, f.step + ' ' + f.unit + ' = ' + f.kcal + ' kcal')));
      }
    };
    search.addEventListener('input', draw); draw();
    U.modal({
      title: 'Add standard foods', body: el('div', { class: 'stack' }, el('p', { class: 'muted small' }, 'Approximate typical values. Each Yes tap adds one step. You can edit step and kcal afterwards.'), search, list),
      buttons: [{ label: 'Cancel' }, { label: 'Add selected', kind: 'primary', onClick: () => onAdd([...chosen].map(f => M.newQuestion({ title: f.name, type: 'yes_no', step: f.step, unit: f.unit, kcal: f.kcal, variableId: null }))) }]
    });
  }

  // ---------- template editor ----------
  function variableModeOptions(p, q) {
    const qt = M.QUESTION_TYPES.find(t => t.id === q.type);
    const compatible = p.variables.filter(v => q.type === 'text' ? v.dataType === 'text' : v.dataType === qt.dataType || (qt.dataType === 'number' && v.dataType === 'integer') || (q.type === 'yes_no_na' && v.dataType === 'single_select'));
    return [{ value: '', label: '(not used for analysis)' }, { value: '__auto', label: '(create a variable automatically)' }, ...compatible.map(v => ({ value: v.id, label: 'Variable: ' + v.name }))];
  }

  function templateEditor(p, t) {
    const isNew = !t;
    const work = U.clone(t || M.newChecklistTemplate());
    const name = el('input', { type: 'text', value: isNew ? '' : work.name, placeholder: 'e.g. Pump inspection' });
    const desc = el('textarea', { rows: 2, value: work.description });
    const qHost = el('div', { class: 'questions' });
    if (isNew && !work.questions.length) work.questions.push(M.newQuestion({ title: '', variableId: '__auto' }));

    function drawQuestions() {
      U.clear(qHost);
      work.questions.forEach((q, i) => {
        const title = el('input', { type: 'text', value: q.title, placeholder: 'Question' }); title.addEventListener('input', () => { q.title = title.value; });
        const qdesc = el('input', { type: 'text', value: q.description, placeholder: 'Help text (optional)' }); qdesc.addEventListener('input', () => { q.description = qdesc.value; });
        const type = U.select(M.QUESTION_TYPES.map(x => ({ value: x.id, label: x.label })), q.type);
        type.addEventListener('change', () => { q.type = type.value; if (q.variableId && q.variableId !== '__auto') q.variableId = '__auto'; drawQuestions(); });
        const mand = el('input', { type: 'checkbox', checked: q.mandatory }); mand.addEventListener('change', () => { q.mandatory = mand.checked; });
        const allowed = el('input', { type: 'text', value: (q.allowedValues || []).join(', '), placeholder: 'Option A, Option B' }); allowed.addEventListener('input', () => { q.allowedValues = U.splitList(allowed.value); });
        const varSel = U.select(variableModeOptions(p, q), q.variableId || ''); varSel.addEventListener('change', () => { q.variableId = varSel.value || null; });
        const thMin = el('input', { type: 'number', step: 'any', value: q.thresholds.min ?? '', placeholder: 'min' }); thMin.addEventListener('input', () => { q.thresholds.min = thMin.value === '' ? null : Number(thMin.value); });
        const thMax = el('input', { type: 'number', step: 'any', value: q.thresholds.max ?? '', placeholder: 'max' }); thMax.addEventListener('input', () => { q.thresholds.max = thMax.value === '' ? null : Number(thMax.value); });
        let abnOpts = [{ value: '', label: '(none)' }];
        if (q.type === 'yes_no' || q.type === 'yes_no_na') abnOpts.push({ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' });
        if (q.type === 'single_select' || q.type === 'multi_select') abnOpts.push(...(q.allowedValues || []).map(a => ({ value: a, label: a })));
        const abn = U.select(abnOpts, q.thresholds.abnormalValue || ''); abn.addEventListener('change', () => { q.thresholds.abnormalValue = abn.value || null; });
        const prev = work.questions.slice(0, i);
        const condQ = U.select([{ value: '', label: 'Always show' }, ...prev.map(x => ({ value: x.id, label: 'Show if: ' + U.truncate(x.title || '(untitled)', 30) }))], q.condition ? q.condition.questionId : '');
        const condOp = U.select([{ value: 'equals', label: '=' }, { value: 'not_equals', label: '≠' }], q.condition ? q.condition.operator : 'equals');
        const condVal = el('input', { type: 'text', value: q.condition ? q.condition.value : '', placeholder: 'yes / no / na / option / number' });
        const updCond = () => { q.condition = condQ.value ? { questionId: condQ.value, operator: condOp.value, value: condVal.value.trim() } : null; condOp.style.display = condVal.style.display = condQ.value ? '' : 'none'; };
        [condQ, condOp].forEach(x => x.addEventListener('change', updCond)); condVal.addEventListener('input', updCond); updCond();
        const move = (d) => { const j = i + d; if (j < 0 || j >= work.questions.length) return; [work.questions[i], work.questions[j]] = [work.questions[j], work.questions[i]]; drawQuestions(); };
        const showAllowed = q.type === 'single_select' || q.type === 'multi_select';
        const numIn = (key, ph) => { const x = el('input', { type: 'number', step: 'any', min: 0, value: q[key] ?? '', placeholder: ph }); x.addEventListener('input', () => { q[key] = x.value === '' ? null : Number(x.value); }); return x; };
        const unitIn = el('input', { type: 'text', value: q.unit || '', placeholder: 'e.g. g, ml, cups' }); unitIn.addEventListener('input', () => { q.unit = unitIn.value.trim(); });
        const counterRow = (q.type === 'yes_no' || q.type === 'yes_no_na') ? el('div', { class: 'row gap wrap' },
          U.field('Each Yes tap adds', numIn('step', '1')), U.field('Unit', unitIn), U.field('kcal per tap', numIn('kcal', 'optional'))) : null;
        qHost.appendChild(el('div', { class: 'q-card' },
          el('div', { class: 'row between' }, el('strong', {}, 'Q' + (i + 1)),
            el('div', { class: 'row gap' }, el('button', { class: 'icon-btn', title: 'Up', onclick: () => move(-1) }, '↑'), el('button', { class: 'icon-btn', title: 'Down', onclick: () => move(1) }, '↓'),
              el('button', { class: 'icon-btn', title: 'Remove', onclick: () => { work.questions.splice(i, 1); for (const x of work.questions) if (x.condition && x.condition.questionId === q.id) x.condition = null; drawQuestions(); } }, '×'))),
          el('div', { class: 'form' }, title, qdesc,
            el('div', { class: 'row gap wrap' }, U.field('Type', type), el('label', { class: 'check' }, mand, 'Mandatory'), U.field('Analysis variable', varSel)),
            showAllowed ? U.field('Allowed values', allowed) : null, counterRow,
            el('div', { class: 'row gap wrap' },
              q.type === 'number' ? U.field('Normal range (outside = abnormal)', el('div', { class: 'row gap' }, thMin, thMax)) : null,
              abnOpts.length > 1 ? U.field('Abnormal answer', abn) : null,
              U.field('Conditional display', el('div', { class: 'row gap' }, condQ, condOp, condVal))))));
      });
    }
    drawQuestions();
    U.modal({
      title: isNew ? 'New checklist template' : 'Edit checklist template', wide: true, sticky: true,
      body: el('div', { class: 'form' }, U.field('Name', name), U.field('Description', desc), el('h4', {}, 'Questions'), qHost,
        el('div', { class: 'row gap wrap' },
          el('button', { class: 'btn small', onclick: () => { work.questions.push(M.newQuestion({ title: '', variableId: '__auto' })); drawQuestions(); } }, '+ Add question'),
          el('button', { class: 'btn small', onclick: () => foodPicker(qs => { work.questions.push(...qs); drawQuestions(); }) }, '+ Add standard foods'))),
      buttons: [{ label: 'Cancel' }, {
        label: 'Save template', kind: 'primary', onClick: () => {
          if (!name.value.trim()) { U.toast('Name is required', 'error'); return false; }
          work.questions = work.questions.filter(q => q.title.trim());
          if (!work.questions.length) { U.toast('Add at least one question', 'error'); return false; }
          for (const q of work.questions) {
            if ((q.type === 'single_select' || q.type === 'multi_select') && !q.allowedValues.length) { U.toast('"' + q.title + '" needs allowed values', 'error'); return false; }
          }
          for (const q of work.questions) {
            if (q.variableId === '__auto') {
              const qt = M.QUESTION_TYPES.find(t => t.id === q.type);
              let v = p.variables.find(x => x.name.toLowerCase() === q.title.trim().toLowerCase() && x.dataType === qt.dataType);
              if (!v) { v = M.newVariable({ name: uniqueVarName(p, q.title.trim()), dataType: qt.dataType, category: 'Checklist', allowedValues: q.allowedValues.slice(), description: 'From checklist "' + name.value.trim() + '"' }); p.variables.push(v); }
              q.variableId = v.id;
            }
          }
          work.name = name.value.trim(); work.description = desc.value; work.updatedAt = U.nowIso();
          if (isNew) p.checklistTemplates.push(work); else Object.assign(t, work);
          S.touch(p, 'Checklist template saved: ' + work.name);
          // re-sync completed executions (question/variable mapping may have changed)
          for (const e of p.checklistExecutions.filter(e => e.templateId === work.id)) syncObservations(p, e);
          refresh();
        }
      }]
    });
  }

  function uniqueVarName(p, base) {
    let n = base, i = 2; while (p.variables.some(v => v.name.toLowerCase() === n.toLowerCase())) n = base + ' (' + i++ + ')'; return n;
  }

  // ---------- execution form ----------
  function answerInput(q, value, onChange) {
    let node, get;
    const fire = () => onChange && onChange();
    if (q.type === 'yes_no' || q.type === 'yes_no_na') {
      const opts = [['yes', 'Yes'], ['no', 'No']]; if (q.type === 'yes_no_na') opts.push(['na', 'N/A']);
      const name = 'r' + q.id + Math.random().toString(36).slice(2, 6);
      const radios = opts.map(([v, l]) => { const r = el('input', { type: 'radio', name, value: v, checked: value === v }); r.addEventListener('change', fire); return el('label', { class: 'check inline' }, r, l); });
      node = el('div', { class: 'radio-row' }, radios); get = () => { const c = radios.map(x => x.firstChild).find(r => r.checked); return c ? c.value : null; };
    } else if (q.type === 'single_select') {
      node = U.select([{ value: '', label: '–' }, ...q.allowedValues], value || ''); node.addEventListener('change', fire); get = () => node.value || null;
    } else if (q.type === 'multi_select') {
      const cur = new Set(Array.isArray(value) ? value : []);
      const boxes = q.allowedValues.map(a => { const c = el('input', { type: 'checkbox', checked: cur.has(a) }); c.dataset.v = a; c.addEventListener('change', fire); return el('label', { class: 'check inline' }, c, a); });
      node = el('div', { class: 'multi' }, boxes); get = () => { const v = boxes.map(b => b.firstChild).filter(c => c.checked).map(c => c.dataset.v); return v.length ? v : null; };
    } else if (q.type === 'number') {
      node = el('input', { type: 'number', step: 'any', value: value ?? '' }); node.addEventListener('input', fire); get = () => node.value === '' ? null : Number(node.value);
    } else if (q.type === 'date') {
      node = el('input', { type: 'date', value: value || '' }); node.addEventListener('change', fire); get = () => node.value || null;
    } else if (q.type === 'datetime') {
      node = el('input', { type: 'datetime-local', value: value ? U.toLocalInput(value) : '' }); node.addEventListener('change', fire); get = () => node.value ? U.fromLocalInput(node.value) : null;
    } else {
      node = el('input', { type: 'text', value: value || '' }); node.addEventListener('input', fire); get = () => node.value.trim() || null;
    }
    return { node, get };
  }

  // ---------- execution form (compact / verbose) ----------
  function getMode() { try { return localStorage.getItem('rca.checklistMode') || 'compact'; } catch (e) { return 'compact'; } }
  function setMode(m) { try { localStorage.setItem('rca.checklistMode', m); } catch (e) { /* ignore */ } }
  const isYesNo = (q) => q.type === 'yes_no' || q.type === 'yes_no_na';

  /** Compact No / N/A / Yes buttons. Tapping Yes again increments a counter; long-press Yes decrements. */
  function tripleButtons(q, w, onChange) {
    const mk = (v, label) => el('button', { type: 'button', class: 'tri tri-' + v, dataset: { v } }, label);
    const no = mk('no', 'No'), na = mk('na', 'N/A'), yes = mk('yes', 'Yes');
    const paint = () => {
      for (const b of [no, na, yes]) b.classList.toggle('on', w.value === b.dataset.v);
      const n = w.value === 'yes' ? Math.max(1, w.count || 1) : 0;
      yes.textContent = !n ? (hasAmount(q) ? '+' + amountText(q, 1).replace('×', '') : 'Yes') : hasAmount(q) ? amountText(q, n) : (n > 1 ? 'Yes ' + n : 'Yes');
      yes.classList.toggle('amount', hasAmount(q));
    };
    no.addEventListener('click', () => { if (w.value === 'no') { w.value = null; w.count = undefined; } else { w.value = 'no'; w.count = 0; } paint(); onChange(); });
    na.addEventListener('click', () => { if (w.value === 'na') w.value = null; else w.value = 'na'; w.count = undefined; paint(); onChange(); });
    let timer = null, longFired = false;
    yes.addEventListener('pointerdown', () => { longFired = false; timer = setTimeout(() => { longFired = true; if (w.value === 'yes' && w.count > 1) { w.count--; paint(); onChange(); if (navigator.vibrate) navigator.vibrate(15); } }, 550); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => yes.addEventListener(ev, () => clearTimeout(timer)));
    yes.addEventListener('contextmenu', (e) => e.preventDefault());
    yes.addEventListener('click', () => { if (longFired) return; if (w.value === 'yes') w.count = (w.count || 1) + 1; else { w.value = 'yes'; w.count = 1; } paint(); onChange(); });
    paint();
    return el('div', { class: 'tri-row' }, no, na, yes);
  }

  function executionDialog(p, exec, templateId) {
    const isNew = !exec;
    const tpl = M.byId(p.checklistTemplates, exec ? exec.templateId : templateId);
    if (!tpl) { U.toast('Template not found', 'error'); return; }
    exec = exec || M.newExecution(p.id, { templateId: tpl.id });
    let mode = getMode();
    const work = {};
    for (const q of tpl.questions) { const a = exec.answers.find(x => x.questionId === q.id); work[q.id] = { value: a ? a.value : null, count: a ? a.count : undefined, comment: a ? a.comment : '' }; }
    const values = () => { const r = {}; for (const q of tpl.questions) r[q.id] = work[q.id].value; return r; };

    const date = el('input', { type: 'datetime-local', value: U.toLocalInput(exec.executionDate) });
    const subject = el('input', { type: 'text', value: exec.subject, placeholder: 'e.g. P-101, Me', list: 'exec-subjects' });
    const dl = el('datalist', { id: 'exec-subjects' }, [...new Set([...p.checklistExecutions.map(e => e.subject), ...p.observations.map(o => o.subject)].filter(Boolean))].map(s => el('option', { value: s })));
    const comments = el('textarea', { rows: 2, value: exec.comments });
    const nodes = RCA.collector.nodePicker(p, M.nodesForEvidence(p, 'checklistExecution', exec.id).map(n => n.id));
    const qList = el('div', { class: 'exec-questions' });
    const hasKcal = tpl.questions.some(q => Number(q.kcal) > 0);
    const totalBox = hasKcal ? el('div', { class: 'kcal-total' }) : null;
    const updateTotal = () => {
      if (!totalBox) return;
      const ans = tpl.questions.map(q => ({ questionId: q.id, value: work[q.id].value, count: work[q.id].count }));
      const t = calorieTotal(tpl, ans);
      totalBox.textContent = 'Total: ' + (t === null ? 0 : t).toLocaleString() + ' kcal';
    };
    const rows = {};
    const updateVisibility = () => {
      const v = values();
      for (const q of tpl.questions) { if (!rows[q.id]) continue; rows[q.id].style.display = isVisible(q, v) ? '' : 'none'; rows[q.id].classList.toggle('abnormal', isAbnormal(q, v[q.id])); }
    };
    function drawQuestions() {
      U.clear(qList); qList.className = 'exec-questions mode-' + mode;
      for (const q of tpl.questions) {
        const w = work[q.id];
        const v = q.variableId ? M.getVar(p, q.variableId) : null;
        const req = q.mandatory ? el('span', { class: 'req', title: 'Mandatory' }, ' *') : null;
        if (mode === 'compact') {
          let control;
          if (isYesNo(q)) control = tripleButtons(q, w, () => { updateVisibility(); updateTotal(); });
          else { const inp = answerInput(q, w.value, () => { w.value = inp.get(); updateVisibility(); }); control = inp.node; if (q.type === 'number' && q.unit) control = el('span', { class: 'cq-num' }, inp.node, el('span', { class: 'muted small' }, q.unit)); }
          rows[q.id] = el('div', { class: 'cq' + (q.type === 'multi_select' ? ' cq-wide' : '') }, el('span', { class: 'cq-title', title: q.title }, q.title, req), control);
        } else {
          const inp = answerInput(q, w.value, () => { const nv = inp.get(); if (isYesNo(q)) { if (nv === 'yes' && w.value !== 'yes') w.count = hasAmount(q) ? 1 : undefined; if (nv !== 'yes' && nv !== 'no') w.count = undefined; if (nv === 'no' && typeof w.count === 'number') w.count = 0; } w.value = nv; updateVisibility(); });
          const comment = el('input', { type: 'text', value: w.comment || '', placeholder: 'Comment', class: 'answer-comment' });
          comment.addEventListener('input', () => { w.comment = comment.value; });
          rows[q.id] = el('div', { class: 'exec-q' },
            el('div', { class: 'exec-q-title' }, q.title, req,
              w.value === 'yes' && (w.count > 1 || (w.count >= 1 && hasAmount(q))) ? el('span', { class: 'badge' }, amountText(q, w.count)) : null,
              v ? el('span', { class: 'badge', title: 'Feeds analysis variable' }, '∿ ' + v.name) : null, el('span', { class: 'badge danger abn-flag' }, 'abnormal')),
            q.description ? el('div', { class: 'muted small' }, q.description) : null,
            el('div', { class: 'row gap wrap' }, inp.node, comment));
        }
        qList.appendChild(rows[q.id]);
      }
      updateVisibility(); updateTotal();
    }
    const modeBtn = (m, label) => el('button', { type: 'button', class: 'seg' + (mode === m ? ' on' : ''), onclick: (e) => { mode = m; setMode(m); e.currentTarget.parentNode.querySelectorAll('.seg').forEach(b => b.classList.toggle('on', b === e.currentTarget)); drawQuestions(); } }, label);
    drawQuestions();
    const gen = p.observations.filter(o => o.metadata && o.metadata.executionId === exec.id);
    const body = el('div', { class: 'form' },
      el('div', { class: 'row between' }, el('span', { class: 'muted small' }, tpl.name + (tpl.description ? ' – ' + tpl.description : '')),
        el('div', { class: 'segmented', role: 'group', 'aria-label': 'Display mode' }, modeBtn('compact', 'Compact'), modeBtn('verbose', 'Verbose'))),
      el('div', { class: 'row gap' }, U.field('Execution date', date), U.field('Subject', subject), dl),
      totalBox, qList,
      el('div', { class: 'muted small compact-hint' }, 'Tap Yes again to add another (count or amount), long-press Yes to take one away, tap a selected button again to clear it.'),
      U.field('Overall comments', comments), el('h4', {}, 'Related RCA nodes'), nodes.node,
      !isNew && gen.length ? el('div', { class: 'small' }, 'Generated observations: ', gen.map(o => el('a', { class: 'chip', href: '#/collector?obs=' + encodeURIComponent(o.id) }, RCA.collector.valuesSummary(p, o, 40)))) : null,
      el('div', { class: 'muted small' }, 'Answers linked to an analysis variable become observations when the run is completed. Yes counts become a "(count)" or amount variable for analysis; food items also add up to a "Calories" variable. Editing updates observations instead of duplicating them.'));
    const save = (status) => {
      const v = values();
      if (status === 'completed') {
        const missing = tpl.questions.filter(q => q.mandatory && isVisible(q, v) && (v[q.id] === null || v[q.id] === undefined));
        if (missing.length) { U.toast('Mandatory: ' + missing.map(q => q.title).join(', '), 'error'); return false; }
      }
      exec.executionDate = U.fromLocalInput(date.value); exec.subject = subject.value.trim(); exec.comments = comments.value; exec.status = status; exec.updatedAt = U.nowIso();
      const old = new Map(exec.answers.map(x => [x.questionId, x]));
      exec.answers = tpl.questions.filter(q => (v[q.id] !== null && v[q.id] !== undefined) || (work[q.id].comment || '').trim()).map(q => {
        const prev = old.get(q.id) || M.newAnswer({ questionId: q.id });
        const w = work[q.id];
        prev.value = isVisible(q, v) ? w.value : null; prev.comment = (w.comment || '').trim();
        if (isYesNo(q) && typeof w.count === 'number' && (prev.value === 'yes' || prev.value === 'no')) prev.count = w.count; else delete prev.count;
        return prev;
      });
      if (isNew) p.checklistExecutions.push(exec);
      M.setNodeLinks(p, 'checklistExecution', exec.id, nodes.get(), false);
      const r = syncObservations(p, exec);
      S.touch(p, 'Checklist "' + tpl.name + '" ' + (status === 'completed' ? 'completed' : 'saved as draft') + (exec.subject ? ' (' + exec.subject + ')' : ''));
      if (status === 'completed') U.toast(r.generated + ' observation(s) synced' + (r.removed ? ', ' + r.removed + ' removed' : ''), 'success');
      refresh();
    };
    U.modal({
      title: 'Run: ' + tpl.name, wide: true, sticky: true, body,
      buttons: [
        !isNew ? {
          label: 'Delete', kind: 'danger', onClick: async () => {
            if (!await U.confirmDialog('Delete this checklist run and its ' + gen.length + ' generated observation(s)?', 'Delete', true)) return false;
            exec.status = 'deleted'; syncObservations(p, exec);
            p.checklistExecutions = p.checklistExecutions.filter(x => x.id !== exec.id); M.removeEvidenceForEntity(p, 'checklistExecution', exec.id);
            M.cleanup(p); S.touch(p, 'Checklist run deleted'); refresh();
          }
        } : null,
        { label: 'Cancel' }, { label: 'Draft', onClick: () => save('draft') }, { label: 'Complete', kind: 'primary', onClick: () => save('completed') }].filter(Boolean)
    });
  }

  // ---------- view ----------
  function refresh() { if (mainRef && pRef && RCA.app.parseHash().view === 'checklists') { U.clear(mainRef); render(mainRef, pRef, {}); } }

  function render(main, p, params) {
    mainRef = main; pRef = p;
    if (params.exec) { const e = M.byId(p.checklistExecutions, params.exec); tab = 'executions'; if (e) setTimeout(() => executionDialog(p, e), 0); history.replaceState(null, '', '#/checklists'); }
    main.append(el('div', { class: 'page-head' }, el('h1', {}, 'Checklists'),
      el('button', { class: 'btn', onclick: () => templateEditor(p, null) }, '+ New template')),
    p.checklistTemplates.length ? el('div', { class: 'quick-run' }, p.checklistTemplates.map(t => el('button', { class: 'btn primary', onclick: () => executionDialog(p, null, t.id) }, '▶ ' + t.name))) : null,
    el('div', { class: 'tabs' }, [['executions', 'Executions'], ['templates', 'Templates']].map(([id, l]) => el('button', { class: 'tab' + (tab === id ? ' active' : ''), onclick: () => { tab = id; refresh(); } }, l))));
    const body = el('div', { class: 'tab-body' }); main.appendChild(body);
    if (tab === 'templates') renderTemplates(body, p); else renderExecutions(body, p);
  }

  function renderTemplates(body, p) {
    if (!p.checklistTemplates.length) { body.appendChild(el('p', { class: 'muted' }, 'No checklist templates yet. Create one with “+ New template”.')); return; }
    body.appendChild(el('div', { class: 'grid2' }, p.checklistTemplates.map(t => {
      const runs = p.checklistExecutions.filter(e => e.templateId === t.id).length;
      return el('div', { class: 'card' }, el('div', { class: 'row between' }, el('h3', {}, t.name), el('span', { class: 'muted small' }, runs + ' run(s)')),
        t.description ? el('p', { class: 'muted' }, t.description) : null,
        el('ol', { class: 'small' }, t.questions.map(q => el('li', {}, q.title, el('span', { class: 'muted' }, ' · ' + M.QUESTION_TYPES.find(x => x.id === q.type).label + (q.mandatory ? ' · mandatory' : '') + (q.variableId ? ' · ∿ ' + ((M.getVar(p, q.variableId) || {}).name || '?') : '') + (q.condition ? ' · conditional' : ''))))),
        el('div', { class: 'row gap' }, el('button', { class: 'btn small primary', onclick: () => executionDialog(p, null, t.id) }, '▶ Run'),
          el('button', { class: 'btn small', onclick: () => templateEditor(p, t) }, 'Edit'),
          el('button', { class: 'btn small', onclick: () => { const c = U.clone(t); c.id = U.uid('ctpl'); c.name += ' (copy)'; const map = {}; c.questions.forEach(q => { const n = U.uid('q'); map[q.id] = n; q.id = n; }); c.questions.forEach(q => { if (q.condition) q.condition.questionId = map[q.condition.questionId]; }); p.checklistTemplates.push(c); S.touch(p, 'Template duplicated'); refresh(); } }, 'Duplicate'),
          el('button', {
            class: 'btn small danger', onclick: async () => {
              if (runs) { U.toast('Template has runs. Delete its runs first.', 'warn'); return; }
              if (!await U.confirmDialog('Delete template "' + t.name + '"?', 'Delete', true)) return;
              p.checklistTemplates = p.checklistTemplates.filter(x => x.id !== t.id); S.touch(p, 'Template deleted'); refresh();
            }
          }, 'Delete')));
    })));
  }

  function renderExecutions(body, p) {
    const fsel = U.select([{ value: '', label: 'All templates' }, ...p.checklistTemplates.map(t => ({ value: t.id, label: t.name }))], tplFilter);
    fsel.addEventListener('change', () => { tplFilter = fsel.value; refresh(); });
    body.appendChild(el('div', { class: 'row gap' }, fsel, el('button', { class: 'btn small', onclick: () => exportCsv(p) }, 'Export answers (CSV)')));
    const list = p.checklistExecutions.filter(e => !tplFilter || e.templateId === tplFilter).sort((a, b) => b.executionDate.localeCompare(a.executionDate));
    if (!list.length) { body.appendChild(el('p', { class: 'muted' }, p.checklistTemplates.length ? 'No runs yet. Tap a ▶ button above.' : 'Create a template first.')); return; }
    body.appendChild(el('div', { class: 'table-wrap' }, el('table', { class: 'table clickable slim' },
      el('thead', {}, el('tr', {}, ['Date', 'Checklist', 'Subject', 'Status', 'Answers', 'Abnormal', 'Observations', 'Nodes'].map(h => el('th', {}, h)))),
      el('tbody', {}, list.map(e => {
        const t = M.byId(p.checklistTemplates, e.templateId);
        const abn = t ? e.answers.filter(a => { const q = t.questions.find(x => x.id === a.questionId); return q && isAbnormal(q, a.value); }).length : 0;
        const obs = p.observations.filter(o => o.metadata && o.metadata.executionId === e.id).length;
        return el('tr', { onclick: () => executionDialog(p, e) }, el('td', { class: 'nowrap' }, U.fmtDateTime(e.executionDate)), el('td', {}, t ? t.name : '(deleted template)'),
          el('td', {}, e.subject), el('td', {}, el('span', { class: 'badge status-' + e.status }, e.status)), el('td', {}, e.answers.length + '/' + (t ? t.questions.length : '?')),
          el('td', {}, abn ? el('span', { class: 'badge danger' }, String(abn)) : '0'), el('td', {}, String(obs)), el('td', {}, String(M.nodesForEvidence(p, 'checklistExecution', e.id).length)));
      })))));
  }

  function exportCsv(p) {
    const rows = [['executionId', 'executionDate', 'template', 'subject', 'status', 'questionId', 'question', 'type', 'value', 'abnormal', 'comment']];
    for (const e of [...p.checklistExecutions].sort((a, b) => a.executionDate.localeCompare(b.executionDate))) {
      const t = M.byId(p.checklistTemplates, e.templateId);
      for (const a of e.answers) {
        const q = t && t.questions.find(x => x.id === a.questionId);
        rows.push([e.id, e.executionDate, t ? t.name : '', e.subject, e.status, a.questionId, q ? q.title : '', q ? q.type : '', answerText(q, a.value, a.count), q && isAbnormal(q, a.value) ? 1 : 0, a.comment]);
      }
    }
    U.download('rca_checklists_' + U.safeFileName(p.name) + '.csv', '﻿' + U.toCsv(rows), 'text/csv');
  }

  RCA.views.checklists = { render };
  return { answerText, isAbnormal, isVisible, findAnswer, syncObservations, exportCsv, executionDialog };
})();
