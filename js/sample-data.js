/* RCA Workbench – sample-data.js
 * Generates an example investigation (synthetic data) to explore all modules.
 */
'use strict';

RCA.sample = (function () {
  const U = RCA.util, M = RCA.model;

  function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

  async function create() {
    const R = rng(42);
    const p = M.newProject({ name: 'Example: Pump P-101 bearing failures', category: 'Equipment failure', description: 'Repeated bearing failures on centrifugal pump P-101 over the last two months. Synthetic example data.' });
    const v = (f) => { const x = M.newVariable(f); p.variables.push(x); return x; };
    const temp = v({ name: 'Bearing temperature', dataType: 'number', unit: '°C', category: 'Condition', min: 0, max: 150 });
    const vib = v({ name: 'Vibration', dataType: 'number', unit: 'mm/s', category: 'Condition', min: 0, max: 30 });
    const amb = v({ name: 'Ambient temperature', dataType: 'number', unit: '°C', category: 'Environment' });
    const hours = v({ name: 'Operating hours', dataType: 'number', unit: 'h', category: 'Process', min: 0, max: 24 });
    const fail = v({ name: 'Failure occurred', dataType: 'boolean', category: 'Event' });
    const mode = v({ name: 'Operating mode', dataType: 'single_select', category: 'Process', allowedValues: ['Normal', 'High load', 'Startup'] });
    const lube = v({ name: 'Lubrication performed', dataType: 'boolean', category: 'Maintenance' });

    const jt = M.newJournalTemplate({ name: 'Daily operation log', frequency: 'daily', variableIds: [temp.id, vib.id, amb.id, hours.id, mode.id, lube.id, fail.id], defaultSubject: 'P-101' });
    const today = U.dayKey(new Date());
    jt.startDate = U.addDays(today, -59);
    p.journalTemplates.push(jt);

    let sinceLube = 3;
    for (let i = 59; i >= 0; i--) {
      const d = U.addDays(today, -i);
      if (R() < 0.07 && i > 0) continue; // some missing days
      const lubeToday = sinceLube >= 10 + Math.floor(R() * 6) || R() < 0.04;
      sinceLube = lubeToday ? 0 : sinceLube + 1;
      const ambient = 18 + 8 * Math.sin((60 - i) / 12) + (R() - 0.5) * 4;
      const m = R() < 0.2 ? 'High load' : R() < 0.08 ? 'Startup' : 'Normal';
      const vibration = 2.2 + sinceLube * 0.32 + (m === 'High load' ? 1.1 : 0) + (R() - 0.5) * 1.2;
      const t = 45 + vibration * 3.1 + (ambient - 18) * 0.6 + (R() - 0.5) * 3;
      const failure = vibration > 6.2 && R() < 0.6;
      if (failure) sinceLube = 0;
      const ts = new Date(U.dayKeyToDate(d).setHours(17, 30, 0, 0)).toISOString();
      p.observations.push(M.newObservation(p.id, {
        timestamp: ts, sourceType: 'journal', subject: 'P-101',
        values: { [temp.id]: +t.toFixed(1), [vib.id]: +vibration.toFixed(2), [amb.id]: +ambient.toFixed(1), [hours.id]: m === 'Startup' ? 8 : 20 + Math.round(R() * 4), [mode.id]: m, [lube.id]: lubeToday, [fail.id]: failure },
        description: failure ? 'Pump tripped, bearing replaced.' : '', metadata: { templateId: jt.id }
      }));
    }

    // Tree
    const n = (f) => { const x = M.newNode(f); p.nodes.push(x); return x; };
    const problem = n({ title: 'Repeated bearing failures on P-101', type: 'central_problem', status: 'confirmed', confidence: 100 });
    const downtime = n({ title: 'Unplanned downtime', type: 'intermediate_effect', status: 'confirmed', confidence: 95 });
    const lostProd = n({ title: 'Production loss', type: 'observable_symptom', status: 'confirmed', confidence: 90 });
    const hiVib = n({ title: 'High vibration', type: 'observable_symptom', status: 'confirmed', confidence: 85 });
    const hiTemp = n({ title: 'Elevated bearing temperature', type: 'observable_symptom', status: 'hypothesis', confidence: 70 });
    const noise = n({ title: 'Abnormal noise', type: 'observable_symptom', status: 'hypothesis', confidence: 50 });
    const wear = n({ title: 'Accelerated bearing wear', type: 'contributing_factor', status: 'hypothesis', confidence: 70 });
    const lubeInt = n({ title: 'Lubrication interval too long', type: 'root_cause', status: 'hypothesis', confidence: 60, description: 'Lubrication only every 10–15 days; vibration rises between lubrications.' });
    const misalign = n({ title: 'Shaft misalignment after maintenance', type: 'root_cause', status: 'hypothesis', confidence: 30 });
    const hiLoad = n({ title: 'Frequent high-load operation', type: 'contributing_factor', status: 'hypothesis', confidence: 45 });
    const ambientN = n({ title: 'High ambient temperature', type: 'external_factor', status: 'rejected', confidence: 15 });
    const rel = (a, b, d, c) => p.relationships.push(M.newRelationship({ sourceNodeId: a.id, targetNodeId: b.id, description: d || '', confidence: c || 50 }));
    rel(problem, downtime, 'Failures stop the pump', 95); rel(downtime, lostProd, '', 90);
    rel(wear, problem, 'Worn bearings fail', 70); rel(lubeInt, wear, 'Insufficient lubrication increases friction', 60);
    rel(misalign, wear, 'Misalignment overloads bearings', 30); rel(hiLoad, wear, '', 45); rel(ambientN, problem, 'Heat reduces lubricant viscosity', 15);
    rel(problem, hiVib, 'Damaged bearings vibrate', 80); rel(problem, hiTemp, 'Friction heats the bearing', 60); rel(problem, noise, '', 40);

    // Checklist
    const q1 = M.newQuestion({ title: 'Abnormal noise from bearing housing?', type: 'yes_no', thresholds: { min: null, max: null, abnormalValue: 'yes' } });
    const q2 = M.newQuestion({ title: 'Vibration reading', type: 'number', mandatory: true, variableId: vib.id, thresholds: { min: null, max: 4.5, abnormalValue: null } });
    const q3 = M.newQuestion({ title: 'Lubricant level OK?', type: 'yes_no_na', thresholds: { min: null, max: null, abnormalValue: 'no' } });
    const q4 = M.newQuestion({ title: 'Lubricant refilled?', type: 'yes_no', condition: { questionId: q3.id, operator: 'equals', value: 'no' } });
    const q5 = M.newQuestion({ title: 'Inspector notes', type: 'text' });
    const vNoise = v({ name: 'Abnormal noise', dataType: 'boolean', category: 'Checklist' }); q1.variableId = vNoise.id;
    const vLev = v({ name: 'Lubricant level OK', dataType: 'boolean', category: 'Checklist' }); q3.variableId = vLev.id;
    const tpl = M.newChecklistTemplate({ name: 'Weekly pump inspection', description: 'Walk-down inspection of P-101', questions: [q1, q2, q3, q4, q5] });
    p.checklistTemplates.push(tpl);
    for (let w = 8; w >= 1; w--) {
      const d = U.addDays(today, -w * 7 + 1);
      const o = p.observations.find(x => U.dayKey(x.timestamp) === d);
      const vibV = o ? +(o.values[vib.id] + (R() - 0.5) * 0.4).toFixed(2) : +(3 + R() * 3).toFixed(2);
      const levelOk = vibV < 5 || R() < 0.3;
      const e = M.newExecution(p.id, { templateId: tpl.id, executionDate: new Date(U.dayKeyToDate(d).setHours(9, 0, 0, 0)).toISOString(), subject: 'P-101', status: 'completed' });
      e.answers = [M.newAnswer({ questionId: q1.id, value: vibV > 5.5 ? 'yes' : 'no' }), M.newAnswer({ questionId: q2.id, value: vibV }), M.newAnswer({ questionId: q3.id, value: levelOk ? 'yes' : 'no' })];
      if (!levelOk) e.answers.push(M.newAnswer({ questionId: q4.id, value: 'yes' }));
      p.checklistExecutions.push(e);
      M.setNodeLinks(p, 'checklistExecution', e.id, [wear.id], false);
      RCA.checklist.syncObservations(p, e);
    }
    // evidence
    const failObs = p.observations.filter(o => o.values[fail.id] === true).slice(0, 3);
    for (const o of failObs) M.addEvidence(p, 'node', problem.id, 'observation', o.id, 'Failure logged');
    const lastExec = p.checklistExecutions[p.checklistExecutions.length - 1];
    M.addEvidence(p, 'node', hiVib.id, 'checklistExecution', lastExec.id, 'Inspection reading');
    p.questions.push(M.newQuestionItem({ text: 'Was the alignment checked after the last maintenance?' }), M.newQuestionItem({ text: 'What lubricant and quantity are specified by the OEM?' }));
    p.activity.push({ at: U.nowIso(), text: 'Example project created' });
    RCA.tree.autoLayout(p, false);
    M.refreshCycleFlags(p);
    await RCA.store.importProject(p, 'copy');
    RCA.app.go('dashboard');
    U.toast('Example project loaded', 'success');
  }

  return { create };
})();
