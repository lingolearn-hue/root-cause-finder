/* RCA Workbench – sample-data.js
 * Generates an example investigation (synthetic data) to explore all modules.
 */
'use strict';

RCA.sample = (function () {
  const U = RCA.util, M = RCA.model;

  function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

  function buildPump() {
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
    return p;
  }

  // ---------- shared helpers ----------
  function kit(p) {
    const v = (f) => { const x = M.newVariable(f); p.variables.push(x); return x; };
    const n = (f) => { const x = M.newNode(f); p.nodes.push(x); return x; };
    const rel = (a, b, d, c) => p.relationships.push(M.newRelationship({ sourceNodeId: a.id, targetNodeId: b.id, description: d || '', confidence: c || 50 }));
    const at = (day, h, m) => new Date(U.dayKeyToDate(day).setHours(h, m || 0, 0, 0)).toISOString();
    return { v, n, rel, at };
  }

  // ---------- Nutrition / allergy ----------
  function buildNutrition() {
    const R = rng(7);
    const p = M.newProject({ name: 'Example: Skin rash – food & supplement diary', category: 'Health / nutrition', description: 'Recurring itchy rashes. Daily checklist of foods and supplements plus symptoms to find triggers. Synthetic example data – not medical advice.' });
    const { v, n, rel, at } = kit(p);
    const FOODS = ['Dairy', 'Wheat/gluten', 'Eggs', 'Nuts', 'Peanuts', 'Fish/shellfish', 'Soy', 'Tomatoes', 'Citrus fruit', 'Strawberries', 'Chocolate', 'Coffee', 'Alcohol', 'Spicy food'];
    const SUPPS = ['Vitamin D', 'Magnesium', 'Iron', 'Omega-3', 'Multivitamin', 'Probiotic', 'Zinc', 'Herbal tea'];
    const foods = v({ name: 'Foods eaten', dataType: 'multi_select', category: 'Intake', allowedValues: FOODS });
    const supps = v({ name: 'Supplements taken', dataType: 'multi_select', category: 'Intake', allowedValues: SUPPS });
    const rash = v({ name: 'Rash', dataType: 'boolean', category: 'Symptom' });
    const itch = v({ name: 'Itching (0–10)', dataType: 'integer', category: 'Symptom', min: 0, max: 10 });
    const fever = v({ name: 'Body temperature', dataType: 'number', unit: '°C', category: 'Symptom', min: 34, max: 43 });
    const stomach = v({ name: 'Stomach pain', dataType: 'boolean', category: 'Symptom' });
    const sneeze = v({ name: 'Sneezing fit', dataType: 'boolean', category: 'Symptom' });
    const sleep = v({ name: 'Sleep', dataType: 'number', unit: 'h', category: 'Lifestyle', min: 0, max: 14 });
    const stress = v({ name: 'Stress (1–5)', dataType: 'integer', category: 'Lifestyle', min: 1, max: 5 });

    const q = (f) => M.newQuestion(f);
    const qFoods = q({ title: 'Foods eaten today', type: 'multi_select', allowedValues: FOODS, variableId: foods.id });
    const qSupps = q({ title: 'Supplements taken', type: 'multi_select', allowedValues: SUPPS, variableId: supps.id });
    const qRash = q({ title: 'Rash?', type: 'yes_no', variableId: rash.id, thresholds: { min: null, max: null, abnormalValue: 'yes' } });
    const qItch = q({ title: 'Itching (0–10)', type: 'number', variableId: itch.id, thresholds: { min: null, max: 3, abnormalValue: null }, condition: { questionId: qRash.id, operator: 'equals', value: 'yes' } });
    const qFever = q({ title: 'Temperature (°C)', type: 'number', variableId: fever.id, thresholds: { min: null, max: 37.5, abnormalValue: null } });
    const qStomach = q({ title: 'Stomach pain?', type: 'yes_no', variableId: stomach.id, thresholds: { min: null, max: null, abnormalValue: 'yes' } });
    const qSneeze = q({ title: 'Sneezing fits?', type: 'yes_no_na', variableId: sneeze.id, thresholds: { min: null, max: null, abnormalValue: 'yes' } });
    const qSleep = q({ title: 'Hours slept', type: 'number', variableId: sleep.id });
    const qStress = q({ title: 'Stress (1–5)', type: 'single_select', allowedValues: ['1', '2', '3', '4', '5'] });
    const tpl = M.newChecklistTemplate({ name: 'Daily food & symptom check', description: 'Evening check: what did I eat/take, which symptoms?', questions: [qFoods, qSupps, qRash, qItch, qFever, qStomach, qSneeze, qSleep, qStress] });
    p.checklistTemplates.push(tpl);

    // Tree (all cause→effect paths go through the central problem)
    const problem = n({ title: 'Recurring itchy skin rashes', type: 'central_problem', status: 'confirmed', confidence: 100 });
    const sleepLoss = n({ title: 'Disturbed sleep', type: 'intermediate_effect', status: 'hypothesis', confidence: 60 });
    const tired = n({ title: 'Daytime tiredness', type: 'observable_symptom', status: 'hypothesis', confidence: 50 });
    const redRash = n({ title: 'Red patches on arms', type: 'observable_symptom', status: 'confirmed', confidence: 90 });
    const itching = n({ title: 'Itching', type: 'observable_symptom', status: 'confirmed', confidence: 90 });
    const intol = n({ title: 'Food allergy or intolerance', type: 'contributing_factor', status: 'hypothesis', confidence: 55 });
    const dairy = n({ title: 'Dairy (milk protein) reaction', type: 'root_cause', status: 'hypothesis', confidence: 45 });
    const gluten = n({ title: 'Wheat/gluten sensitivity', type: 'root_cause', status: 'hypothesis', confidence: 25 });
    const histamine = n({ title: 'Histamine-rich foods', type: 'root_cause', status: 'hypothesis', confidence: 30, description: 'Tomatoes, citrus, strawberries, chocolate, alcohol.' });
    const supplement = n({ title: 'Supplement additive', type: 'root_cause', status: 'hypothesis', confidence: 15 });
    const detergent = n({ title: 'New laundry detergent', type: 'external_factor', status: 'hypothesis', confidence: 20 });
    const stressN = n({ title: 'High stress', type: 'contributing_factor', status: 'hypothesis', confidence: 25 });
    rel(dairy, intol, '', 45); rel(gluten, intol, '', 25); rel(histamine, intol, '', 30); rel(supplement, intol, '', 15);
    rel(intol, problem, 'Immune reaction shows on skin', 55); rel(detergent, problem, 'Contact dermatitis', 20); rel(stressN, problem, 'Stress can trigger flares', 25);
    rel(problem, redRash, '', 90); rel(problem, itching, '', 90); rel(problem, sleepLoss, 'Itching at night', 60); rel(sleepLoss, tired, '', 50);

    // 45 days of synthetic data: dairy → rash same/next day; histamine foods add a little; stress adds a little.
    const today = U.dayKey(new Date());
    let dairyYesterday = false;
    for (let i = 44; i >= 0; i--) {
      const d = U.addDays(today, -i);
      if (R() < 0.06 && i > 0) { dairyYesterday = false; continue; }
      const eaten = FOODS.filter(f => R() < ({ Dairy: 0.45, 'Wheat/gluten': 0.7, Coffee: 0.8, Eggs: 0.4 }[f] || 0.15));
      const taken = SUPPS.filter(s => R() < ({ 'Vitamin D': 0.8, Magnesium: 0.5 }[s] || 0.1));
      const dairyToday = eaten.includes('Dairy');
      const hist = ['Tomatoes', 'Citrus fruit', 'Strawberries', 'Chocolate', 'Alcohol'].filter(f => eaten.includes(f)).length;
      const stressLevel = 1 + Math.floor(R() * 5);
      const pr = 0.05 + (dairyToday ? 0.35 : 0) + (dairyYesterday ? 0.3 : 0) + hist * 0.08 + (stressLevel >= 4 ? 0.08 : 0);
      const hasRash = R() < pr;
      const itchVal = hasRash ? Math.min(10, 3 + Math.round(R() * 5 + (dairyToday && dairyYesterday ? 2 : 0))) : null;
      const sleepH = +(7.5 - (hasRash ? 1 + R() : 0) - (stressLevel - 3) * 0.3 + (R() - 0.5)).toFixed(1);
      const temp = +(36.6 + (R() - 0.5) * 0.5 + (R() < 0.04 ? 1.6 : 0)).toFixed(1);
      const stomachPain = R() < 0.08 + (eaten.includes('Wheat/gluten') ? 0.12 : 0) + (dairyToday ? 0.1 : 0);
      const sneezeFits = R() < 0.3 ? 1 + Math.floor(R() * 4) : 0;
      const e = M.newExecution(p.id, { templateId: tpl.id, executionDate: at(d, 21, 0), subject: 'Me', status: 'completed' });
      const A = (qq, value, extra) => e.answers.push(M.newAnswer(Object.assign({ questionId: qq.id, value }, extra || {})));
      A(qFoods, eaten.length ? eaten : null); if (taken.length) A(qSupps, taken);
      A(qRash, hasRash ? 'yes' : 'no'); if (hasRash) A(qItch, itchVal);
      A(qFever, temp); A(qStomach, stomachPain ? 'yes' : 'no');
      A(qSneeze, sneezeFits ? 'yes' : 'no', { count: sneezeFits }); A(qSleep, sleepH); A(qStress, String(stressLevel));
      e.answers = e.answers.filter(a => a.value !== null);
      p.checklistExecutions.push(e);
      RCA.checklist.syncObservations(p, e);
      dairyYesterday = dairyToday;
    }
    const rashObs = p.observations.filter(o => o.values[rash.id] === true).slice(-3);
    for (const o of rashObs) M.addEvidence(p, 'node', redRash.id, 'observation', o.id, 'Rash logged');
    p.questions.push(M.newQuestionItem({ text: 'Did the rash also appear on days without dairy?' }), M.newQuestionItem({ text: 'When was the detergent changed?' }));
    return p;
  }

  // ---------- Headaches (journal + compact counts) ----------
  function buildHeadache() {
    const R = rng(99);
    const p = M.newProject({ name: 'Example: Afternoon headaches', category: 'Health / lifestyle', description: 'Headaches on many afternoons. Daily journal plus a quick compact checklist with counters (cups of coffee, skipped meals). Synthetic example data.' });
    const { v, n, rel, at } = kit(p);
    const head = v({ name: 'Headache', dataType: 'boolean', category: 'Symptom' });
    const intensity = v({ name: 'Headache intensity (0–10)', dataType: 'integer', category: 'Symptom', min: 0, max: 10 });
    const sleep = v({ name: 'Sleep', dataType: 'number', unit: 'h', category: 'Lifestyle', min: 0, max: 14 });
    const water = v({ name: 'Water', dataType: 'number', unit: 'l', category: 'Intake', min: 0, max: 6 });
    const screen = v({ name: 'Screen time', dataType: 'number', unit: 'h', category: 'Lifestyle', min: 0, max: 18 });
    const coffee = v({ name: 'Coffee', dataType: 'boolean', category: 'Intake' });
    const skipped = v({ name: 'Skipped a meal', dataType: 'boolean', category: 'Intake' });
    const jt = M.newJournalTemplate({ name: 'Daily log', frequency: 'daily', variableIds: [head.id, intensity.id, sleep.id, water.id, screen.id], defaultSubject: 'Me' });
    const today = U.dayKey(new Date()); jt.startDate = U.addDays(today, -34);
    p.journalTemplates.push(jt);
    const qC = M.newQuestion({ title: 'Coffee', type: 'yes_no', unit: 'cups', variableId: coffee.id });
    const qS = M.newQuestion({ title: 'Skipped a meal?', type: 'yes_no', variableId: skipped.id, thresholds: { min: null, max: null, abnormalValue: 'yes' } });
    const tpl = M.newChecklistTemplate({ name: 'Quick evening check', description: 'Use compact mode: tap Yes once per occurrence.', questions: [qC, qS] });
    p.checklistTemplates.push(tpl);
    const problem = n({ title: 'Afternoon headaches', type: 'central_problem', status: 'confirmed', confidence: 100 });
    const focus = n({ title: 'Poor concentration', type: 'observable_symptom', status: 'hypothesis', confidence: 60 });
    const dehyd = n({ title: 'Too little water', type: 'root_cause', status: 'hypothesis', confidence: 50 });
    const caffeine = n({ title: 'Caffeine rebound', type: 'root_cause', status: 'hypothesis', confidence: 40 });
    const sleepDebt = n({ title: 'Sleep debt', type: 'contributing_factor', status: 'hypothesis', confidence: 40 });
    const screenN = n({ title: 'Long screen sessions', type: 'contributing_factor', status: 'hypothesis', confidence: 35 });
    const lowSugar = n({ title: 'Low blood sugar (skipped meals)', type: 'root_cause', status: 'hypothesis', confidence: 30 });
    [dehyd, caffeine, sleepDebt, screenN, lowSugar].forEach(c => rel(c, problem, '', c.confidence)); rel(problem, focus, '', 60);
    for (let i = 34; i >= 0; i--) {
      const d = U.addDays(today, -i);
      if (R() < 0.08 && i > 0) continue;
      const cups = Math.floor(R() * 5), skip = R() < 0.25 ? 1 : 0;
      const sl = +(6 + R() * 2.5).toFixed(1), wt = +(0.8 + R() * 1.8).toFixed(1), sc = +(4 + R() * 7).toFixed(1);
      const risk = 0.1 + (wt < 1.3 ? 0.35 : 0) + (cups >= 3 ? 0.2 : 0) + (skip ? 0.2 : 0) + (sl < 6.5 ? 0.15 : 0);
      const h = R() < risk;
      p.observations.push(M.newObservation(p.id, { timestamp: at(d, 20, 0), sourceType: 'journal', subject: 'Me', metadata: { templateId: jt.id },
        values: { [head.id]: h, [intensity.id]: h ? 3 + Math.floor(R() * 6) : 0, [sleep.id]: sl, [water.id]: wt, [screen.id]: sc } }));
      const e = M.newExecution(p.id, { templateId: tpl.id, executionDate: at(d, 21, 0), subject: 'Me', status: 'completed' });
      e.answers = [M.newAnswer({ questionId: qC.id, value: cups ? 'yes' : 'no', count: cups }), M.newAnswer({ questionId: qS.id, value: skip ? 'yes' : 'no', count: skip })];
      p.checklistExecutions.push(e); RCA.checklist.syncObservations(p, e);
    }
    return p;
  }

  // ---------- Body composition & fitness (nutrition + sports + confidence) ----------
  function buildBody() {
    const R = rng(2024);
    const p = M.newProject({ name: 'Example: Body shape & fitness goals', category: 'Health / fitness', description: 'Not satisfied with body shape and fitness. Tracks activities (configurable sports checklist), calorie intake and a weekly body & mood check-in. Synthetic example data – not medical advice.' });
    const { v, n, rel, at } = kit(p);
    const SPORTS = ['Running', 'Cycling', 'Strength training', 'Swimming', 'Yoga / stretching', 'Team sport', 'Walking 30+ min', 'HIIT'];
    // Variables
    const acts = v({ name: 'Activities', dataType: 'multi_select', category: 'Sports', allowedValues: SPORTS });
    const mins = v({ name: 'Active minutes', dataType: 'integer', unit: 'min', category: 'Sports', min: 0, max: 400 });
    const inten = v({ name: 'Intensity', dataType: 'single_select', category: 'Sports', allowedValues: ['Rest', 'Light', 'Moderate', 'Hard'] });
    const steps = v({ name: 'Steps', dataType: 'integer', category: 'Sports', min: 0, max: 60000 });
    const sets = v({ name: 'Strength sets', dataType: 'boolean', category: 'Sports' });
    const kcal = v({ name: 'Calories', dataType: 'integer', unit: 'kcal', category: 'Nutrition', min: 0, max: 8000 });
    const late = v({ name: 'Ate after 21:00', dataType: 'boolean', category: 'Nutrition' });
    const weight = v({ name: 'Body weight', dataType: 'number', unit: 'kg', category: 'Body', min: 30, max: 250 });
    const waist = v({ name: 'Waist', dataType: 'number', unit: 'cm', category: 'Body', min: 40, max: 200 });
    const satis = v({ name: 'Satisfaction with appearance (1–10)', dataType: 'integer', category: 'Mind', min: 1, max: 10 });
    const conf = v({ name: 'Self-confidence (1–10)', dataType: 'integer', category: 'Mind', min: 1, max: 10 });
    const energy = v({ name: 'Energy (1–5)', dataType: 'integer', category: 'Mind', min: 1, max: 5 });
    const sleep = v({ name: 'Sleep', dataType: 'number', unit: 'h', category: 'Lifestyle', min: 0, max: 14 });
    const social = v({ name: 'Social media time', dataType: 'number', unit: 'h', category: 'Lifestyle', min: 0, max: 16 });

    // Checklist 1: configurable sports checklist (edit the activity list in the template builder)
    const q = (f) => M.newQuestion(f);
    const sA = q({ title: 'Activities today', type: 'multi_select', allowedValues: SPORTS, variableId: acts.id, description: 'Edit this list in the checklist builder to match your sports.' });
    const sM = q({ title: 'Active minutes', type: 'number', variableId: mins.id, thresholds: { min: 20, max: null, abnormalValue: null } });
    const sI = q({ title: 'Intensity', type: 'single_select', allowedValues: ['Rest', 'Light', 'Moderate', 'Hard'], variableId: inten.id });
    const sS = q({ title: 'Strength sets', type: 'yes_no', variableId: sets.id });
    const sSt = q({ title: 'Steps', type: 'number', variableId: steps.id, thresholds: { min: 6000, max: null, abnormalValue: null } });
    const sE = q({ title: 'Energy (1–5)', type: 'number', variableId: energy.id });
    const sportTpl = M.newChecklistTemplate({ name: 'Sports activity log', description: 'Configurable: add/remove sports and questions in the builder. Compact mode: tap Yes once per set.', questions: [sA, sM, sI, sS, sSt, sE] });
    // Checklist 2: calorie intake tracker
    // Checklist 2: calorie intake tracker built from the standard food table (each Yes tap = one step, e.g. 100 g)
    const FOOD_NAMES = ['Bread', 'Oats / muesli (dry)', 'Pasta (cooked)', 'Rice (cooked)', 'Potatoes (boiled)', 'Chicken breast', 'Beef / steak', 'Fish (white)', 'Egg',
      'Cheese', 'Yogurt (plain)', 'Milk (glass)', 'Vegetables', 'Apple', 'Banana', 'Nuts', 'Pizza', 'Chocolate', 'Chips / crisps', 'Cake / pastry', 'Soft drink (glass)', 'Beer', 'Water'];
    const food = {};
    const foodQs = FOOD_NAMES.map(nm => { const f = RCA.FOODS.find(x => x.name === nm); const qq = q({ title: f.name, type: 'yes_no', step: f.step, unit: f.unit, kcal: f.kcal, variableId: null }); food[nm] = qq; return qq; });
    const cL = q({ title: 'Ate after 21:00?', type: 'yes_no', variableId: late.id, thresholds: { min: null, max: null, abnormalValue: 'yes' } });
    const kcalTpl = M.newChecklistTemplate({ name: 'Calorie intake tracker', description: 'Tap Yes once per 100 g (pieces/glasses as shown). The total is calculated and saved as "Calories". Add foods with "+ Add standard foods" in the builder.', questions: [...foodQs, cL] });
    kcalTpl.kcalVariableId = kcal.id;
    // Checklist 3: weekly body & mood check-in
    const wW = q({ title: 'Weight (kg, morning)', type: 'number', variableId: weight.id });
    const wC = q({ title: 'Waist (cm)', type: 'number', variableId: waist.id });
    const wS = q({ title: 'Satisfaction with appearance (1–10)', type: 'number', variableId: satis.id, thresholds: { min: 5, max: null, abnormalValue: null } });
    const wF = q({ title: 'Self-confidence (1–10)', type: 'number', variableId: conf.id, thresholds: { min: 5, max: null, abnormalValue: null } });
    const wNote = q({ title: 'What went well / what not?', type: 'text' });
    const weekTpl = M.newChecklistTemplate({ name: 'Weekly body & mood check-in', description: 'Sunday morning, same conditions each week.', questions: [wW, wC, wS, wF, wNote] });
    p.checklistTemplates.push(sportTpl, kcalTpl, weekTpl);
    const jt = M.newJournalTemplate({ name: 'Daily sleep & screen log', frequency: 'daily', variableIds: [sleep.id, social.id], defaultSubject: 'Me' });
    const today = U.dayKey(new Date()); jt.startDate = U.addDays(today, -55);
    p.journalTemplates.push(jt);

    // Tree: causes → problem → effects (trunk rule)
    const problem = n({ title: 'Not satisfied with body shape and fitness', type: 'central_problem', status: 'confirmed', confidence: 100 });
    const avoid = n({ title: 'Avoids photos and pool/beach', type: 'observable_symptom', status: 'hypothesis', confidence: 60 });
    const clothes = n({ title: 'Clothes feel tight', type: 'observable_symptom', status: 'confirmed', confidence: 80 });
    const mood = n({ title: 'Lower mood and motivation', type: 'intermediate_effect', status: 'hypothesis', confidence: 55 });
    const lessSocial = n({ title: 'Fewer social activities', type: 'observable_symptom', status: 'hypothesis', confidence: 40 });
    const surplus = n({ title: 'Calorie surplus', type: 'contributing_factor', status: 'hypothesis', confidence: 60 });
    const snacking = n({ title: 'Evening snacking & sugary drinks', type: 'root_cause', status: 'hypothesis', confidence: 55 });
    const lowProt = n({ title: 'Low protein intake', type: 'root_cause', status: 'hypothesis', confidence: 35 });
    const lowAct = n({ title: 'Irregular exercise', type: 'contributing_factor', status: 'hypothesis', confidence: 55 });
    const noPlan = n({ title: 'No fixed training plan', type: 'root_cause', status: 'hypothesis', confidence: 45 });
    const noStr = n({ title: 'Little strength training', type: 'root_cause', status: 'hypothesis', confidence: 40 });
    const sleepN = n({ title: 'Short sleep', type: 'root_cause', status: 'hypothesis', confidence: 30, description: 'Raises appetite, lowers energy for training.' });
    const lowConf = n({ title: 'Low self-confidence', type: 'contributing_factor', status: 'hypothesis', confidence: 40 });
    const compare = n({ title: 'Comparison on social media', type: 'external_factor', status: 'hypothesis', confidence: 35 });
    rel(snacking, surplus, '', 55); rel(lowProt, surplus, 'Less satiety', 35); rel(sleepN, surplus, 'More appetite', 30);
    rel(noPlan, lowAct, '', 45); rel(noStr, lowAct, '', 40); rel(sleepN, lowAct, 'Too tired to train', 30);
    rel(compare, lowConf, '', 35);
    rel(surplus, problem, 'Weight and waist increase', 60); rel(lowAct, problem, 'Less muscle tone and fitness', 55); rel(lowConf, problem, 'Harsher self-view', 40);
    rel(problem, clothes, '', 80); rel(problem, avoid, '', 60); rel(problem, mood, '', 55); rel(mood, lessSocial, '', 40);

    // 8 weeks of synthetic data
    let wt = 82.0, weekKcalBal = 0, weekActive = 0, weekSleep = 0, weekSocial = 0, days = 0;
    for (let i = 55; i >= 0; i--) {
      const d = U.addDays(today, -i);
      const dow = U.dayKeyToDate(d).getDay();
      const slp = +(6.2 + R() * 2.2).toFixed(1);
      const soc = +(0.5 + R() * 3.5).toFixed(1);
      const trainP = 0.35 + (slp > 7 ? 0.2 : 0) + (i < 28 ? 0.1 : 0);
      const trains = R() < trainP;
      const done = trains ? SPORTS.filter(() => R() < 0.25) : (R() < 0.4 ? ['Walking 30+ min'] : []);
      if (trains && !done.length) done.push(R() < 0.5 ? 'Running' : 'Strength training');
      const m = done.length ? 25 + Math.round(R() * 50) * done.length : 0;
      const nSets = done.includes('Strength training') ? 8 + Math.floor(R() * 10) : 0;
      const stp = Math.round(3500 + R() * 5000 + (done.includes('Walking 30+ min') ? 4000 : 0) + (done.includes('Running') ? 6000 : 0));
      const tired = slp < 7, scrolly = soc > 2.5;
      const amt = {};  // taps per food item
      const pick = (nm, prob, maxTaps) => { if (R() < prob) amt[nm] = 1 + Math.floor(R() * maxTaps); };
      pick(R() < 0.5 ? 'Bread' : 'Oats / muesli (dry)', 0.9, 1); pick(['Pasta (cooked)', 'Rice (cooked)', 'Potatoes (boiled)'][Math.floor(R() * 3)], 0.85, 3);
      pick(['Chicken breast', 'Beef / steak', 'Fish (white)'][Math.floor(R() * 3)], 0.6 + (nSets ? 0.25 : 0), 2); pick('Egg', 0.4, 3);
      pick('Cheese', 0.4, 1); pick('Yogurt (plain)', 0.4, 2); pick('Milk (glass)', 0.3, 1); pick('Vegetables', 0.75, 3); pick('Apple', 0.4, 2); pick('Banana', 0.3, 1);
      pick('Nuts', 0.15, 1); pick('Pizza', 0.1, 3);
      pick('Chocolate', 0.15 + (tired ? 0.2 : 0) + (scrolly ? 0.15 : 0), 1); pick('Chips / crisps', 0.08 + (scrolly ? 0.2 : 0), 1);
      pick('Cake / pastry', 0.12 + (tired ? 0.15 : 0), 1); pick('Soft drink (glass)', 0.2 + (tired ? 0.2 : 0), 2); pick('Beer', dow === 5 || dow === 6 ? 0.5 : 0.08, 2);
      amt.Water = 3 + Math.floor(R() * 6);
      const lateEat = R() < 0.25 + (tired ? 0.2 : 0);
      const kc = Math.round(FOOD_NAMES.reduce((sum, nm) => sum + (amt[nm] || 0) * food[nm].kcal, 0) * 1.12); // ~12% untracked extras
      const burn = 1650 + m * 7;
      weekKcalBal += kc - burn; weekActive += m; weekSleep += slp; weekSocial += soc; days++;
      p.observations.push(M.newObservation(p.id, { timestamp: at(d, 7, 30), sourceType: 'journal', subject: 'Me', metadata: { templateId: jt.id }, values: { [sleep.id]: slp, [social.id]: soc } }));
      if (R() > 0.05) {
        const e = M.newExecution(p.id, { templateId: sportTpl.id, executionDate: at(d, 20, 0), subject: 'Me', status: 'completed' });
        const A = (qq, value, extra) => e.answers.push(M.newAnswer(Object.assign({ questionId: qq.id, value }, extra || {})));
        if (done.length) A(sA, done); A(sM, m); A(sI, m === 0 ? 'Rest' : m < 40 ? 'Light' : m < 80 ? 'Moderate' : 'Hard');
        A(sS, nSets ? 'yes' : 'no', { count: nSets }); A(sSt, stp); A(sE, Math.max(1, Math.min(5, Math.round(2 + (slp - 6) * 0.8 + (R() - 0.3)))));
        p.checklistExecutions.push(e); RCA.checklist.syncObservations(p, e);
      }
      if (R() > 0.08) {
        const e = M.newExecution(p.id, { templateId: kcalTpl.id, executionDate: at(d, 21, 30), subject: 'Me', status: 'completed' });
        e.answers = FOOD_NAMES.map(nm => M.newAnswer({ questionId: food[nm].id, value: amt[nm] ? 'yes' : 'no', count: amt[nm] || 0 }));
        e.answers.push(M.newAnswer({ questionId: cL.id, value: lateEat ? 'yes' : 'no' }));
        p.checklistExecutions.push(e); RCA.checklist.syncObservations(p, e);
      }
      if (dow === 0 || i === 0) {
        wt += weekKcalBal / 7700 + (R() - 0.5) * 0.3;
        const actH = weekActive / 60, sleepAvg = weekSleep / days, socAvg = weekSocial / days;
        const cf = Math.max(1, Math.min(10, Math.round(5 + (actH - 2.5) * 0.6 + (sleepAvg - 7) * 0.8 - (socAvg - 2) * 0.7 + (R() - 0.5) * 1.5)));
        const sat = Math.max(1, Math.min(10, Math.round(cf * 0.6 + 2 - (wt - 82) * 0.6 + actH * 0.3 + (R() - 0.5))));
        const e = M.newExecution(p.id, { templateId: weekTpl.id, executionDate: at(d, 8, 0), subject: 'Me', status: 'completed' });
        e.answers = [M.newAnswer({ questionId: wW.id, value: +wt.toFixed(1) }), M.newAnswer({ questionId: wC.id, value: +(92 + (wt - 82) * 0.9 - actH * 0.2 + (R() - 0.5)).toFixed(1) }),
          M.newAnswer({ questionId: wS.id, value: sat }), M.newAnswer({ questionId: wF.id, value: cf })];
        p.checklistExecutions.push(e); RCA.checklist.syncObservations(p, e);
        M.setNodeLinks(p, 'checklistExecution', e.id, [problem.id], false);
        weekKcalBal = 0; weekActive = 0; weekSleep = 0; weekSocial = 0; days = 0;
      }
    }
    p.questions.push(M.newQuestionItem({ text: 'What is a realistic target for weight/waist and by when?' }), M.newQuestionItem({ text: 'Which sport do I actually enjoy enough to keep doing?' }), M.newQuestionItem({ text: 'Does less social media time improve confidence?' }));
    return p;
  }

  const EXAMPLES = [
    { id: 'pump', label: 'Pump bearing failures', hint: 'Equipment: journal, inspection checklist, failures', build: buildPump },
    { id: 'nutrition', label: 'Skin rash – food & supplement diary', hint: 'Health: choose foods/supplements eaten, log rashes, fever, itching', build: buildNutrition },
    { id: 'headache', label: 'Afternoon headaches', hint: 'Lifestyle: daily journal + compact checklist with Yes counters', build: buildHeadache },
    { id: 'body', label: 'Body shape & fitness goals', hint: 'Nutrition + sports + confidence: sports checklist, calorie tracker, weekly check-in', build: buildBody }
  ];

  async function create(kind) {
    const ex = EXAMPLES.find(e => e.id === kind) || EXAMPLES[0];
    const p = ex.build();
    p.activity.push({ at: U.nowIso(), text: 'Example project created' });
    RCA.tree.autoLayout(p, false);
    M.refreshCycleFlags(p);
    await RCA.store.importProject(p, 'copy');
    RCA.app.go('dashboard');
    U.toast('Example loaded: ' + ex.label, 'success');
  }

  function chooser() {
    const m = U.modal({
      title: 'Load an example project',
      body: U.el('div', { class: 'stack' }, EXAMPLES.map(ex => U.el('button', { class: 'btn example-btn', onclick: () => { m.close(); create(ex.id); } },
        U.el('strong', {}, ex.label), U.el('span', { class: 'muted small' }, ex.hint)))),
      buttons: [{ label: 'Cancel' }]
    });
  }

  return { create, chooser, EXAMPLES };
})();
