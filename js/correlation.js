/* RCA Workbench – correlation.js
 * Shared analysis engine (independent of collection UI): dataset building from observations
 * (activities, journals, checklists), statistics, charts, and the Analysis view.
 */
'use strict';

// ======================= Statistics =======================
RCA.stats = (function () {
  const mean = (a) => a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN;
  const variance = (a) => { if (a.length < 2) return NaN; const m = mean(a); return a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1); };
  const sd = (a) => Math.sqrt(variance(a));
  const median = (a) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  function ranks(a) {
    const idx = a.map((v, i) => [v, i]).sort((x, y) => x[0] - y[0]);
    const r = new Array(a.length);
    for (let i = 0; i < idx.length;) {
      let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = avg; i = j + 1;
    }
    return r;
  }

  function lnGamma(z) {
    const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
    z -= 1; let x = c[0]; for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
    const t = z + g + 0.5; return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
  }

  function betacf(x, a, b) {
    const MAXIT = 200, EPS = 3e-14, FPMIN = 1e-300;
    let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
    for (let m = 1; m <= MAXIT; m++) {
      const m2 = 2 * m; let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d;
      const del = d * c; h *= del; if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }

  /** Regularized incomplete beta I_x(a,b). */
  function ibeta(x, a, b) {
    if (x <= 0) return 0; if (x >= 1) return 1;
    const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? bt * betacf(x, a, b) / a : 1 - bt * betacf(1 - x, b, a) / b;
  }

  const tTwoSided = (t, df) => (df > 0 && Number.isFinite(t) ? ibeta(df / (df + t * t), df / 2, 0.5) : NaN);
  const fUpper = (F, d1, d2) => (F > 0 && d1 > 0 && d2 > 0 ? ibeta(d2 / (d2 + d1 * F), d2 / 2, d1 / 2) : NaN);

  /** Upper regularized gamma Q(a,x) – for chi-square p-values. */
  function gammaQ(a, x) {
    if (x < 0 || a <= 0) return NaN; if (x === 0) return 1;
    const gln = lnGamma(a);
    if (x < a + 1) { let ap = a, sum = 1 / a, del = sum; for (let n = 0; n < 500; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 3e-14) break; } return 1 - sum * Math.exp(-x + a * Math.log(x) - gln); }
    let b = x + 1 - a, c = 1 / 1e-300, d = 1 / b, h = d;
    for (let i = 1; i < 500; i++) { const an = -i * (i - a); b += 2; d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300; d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-14) break; }
    return Math.exp(-x + a * Math.log(x) - gln) * h;
  }

  function pearson(x, y) {
    const n = x.length; if (n < 3) return { r: NaN, n, p: NaN };
    const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
    if (sxx === 0 || syy === 0) return { r: NaN, n, p: NaN, constant: true };
    const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
    const t = Math.abs(r) === 1 ? Infinity : r * Math.sqrt((n - 2) / (1 - r * r));
    return { r, n, p: Math.abs(r) === 1 ? 0 : tTwoSided(t, n - 2) };
  }

  const spearman = (x, y) => { const res = pearson(ranks(x), ranks(y)); return res; };

  function welch(a, b) {
    const na = a.length, nb = b.length; if (na < 2 || nb < 2) return { t: NaN, df: NaN, p: NaN };
    const va = variance(a) / na, vb = variance(b) / nb; const se = Math.sqrt(va + vb);
    if (se === 0) return { t: NaN, df: NaN, p: NaN };
    const t = (mean(a) - mean(b)) / se; const df = (va + vb) ** 2 / (va * va / (na - 1) + vb * vb / (nb - 1));
    return { t, df, p: tTwoSided(t, df) };
  }

  function anova(groups) {
    const gs = groups.filter(g => g.values.length);
    const all = gs.flatMap(g => g.values); const N = all.length, k = gs.length;
    if (k < 2 || N <= k) return { F: NaN, p: NaN, eta2: NaN, df1: k - 1, df2: N - k };
    const gm = mean(all); let ssb = 0, ssw = 0;
    for (const g of gs) { const m = mean(g.values); ssb += g.values.length * (m - gm) ** 2; for (const v of g.values) ssw += (v - m) ** 2; }
    const df1 = k - 1, df2 = N - k; const F = ssw === 0 ? Infinity : (ssb / df1) / (ssw / df2);
    return { F, p: ssw === 0 ? 0 : fUpper(F, df1, df2), eta2: (ssb + ssw) ? ssb / (ssb + ssw) : NaN, df1, df2 };
  }

  function chiSquare(table) {
    const R = table.length, C = table[0] ? table[0].length : 0;
    const rs = table.map(r => r.reduce((a, b) => a + b, 0)), cs = Array.from({ length: C }, (_, j) => table.reduce((a, r) => a + r[j], 0));
    const N = rs.reduce((a, b) => a + b, 0);
    const rows = rs.filter(x => x > 0).length, cols = cs.filter(x => x > 0).length;
    if (N === 0 || rows < 2 || cols < 2) return { chi2: NaN, df: 0, p: NaN, cramersV: NaN, N, lowExpected: false };
    let chi2 = 0, low = 0, cells = 0;
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) { if (!rs[i] || !cs[j]) continue; const e = rs[i] * cs[j] / N; cells++; if (e < 5) low++; chi2 += (table[i][j] - e) ** 2 / e; }
    const df = (rows - 1) * (cols - 1);
    return { chi2, df, p: gammaQ(df / 2, chi2 / 2), cramersV: Math.sqrt(chi2 / (N * Math.min(rows - 1, cols - 1))), N, lowExpected: low / cells > 0.2 };
  }

  function linreg(x, y) {
    const n = x.length; if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN };
    const mx = mean(x), my = mean(y); let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
    const slope = sxx ? sxy / sxx : NaN; return { slope, intercept: my - slope * mx, r2: sxx && syy ? (sxy * sxy) / (sxx * syy) : NaN };
  }

  function movingAverage(values, w) {
    const out = []; for (let i = 0; i < values.length; i++) { const s = values.slice(Math.max(0, i - w + 1), i + 1).filter(v => v !== null && Number.isFinite(v)); out.push(s.length ? mean(s) : null); } return out;
  }

  function strength(r) { const a = Math.abs(r); return !Number.isFinite(a) ? 'n/a' : a < 0.1 ? 'negligible' : a < 0.3 ? 'weak' : a < 0.5 ? 'moderate' : a < 0.7 ? 'strong' : 'very strong'; }

  return { mean, variance, sd, median, ranks, ibeta, tTwoSided, fUpper, gammaQ, pearson, spearman, welch, anova, chiSquare, linreg, movingAverage, strength };
})();

// ======================= Charts =======================
RCA.charts = (function () {
  const instances = new Set();
  const PALETTE = ['#2f6db5', '#d9822b', '#3f9c57', '#c23b3b', '#7b5ea7', '#8c6d46', '#d16aa8', '#5f6b73', '#b8a42b', '#2aa6b8'];
  function available(canvas) {
    if (window.Chart) return true;
    canvas.replaceWith(RCA.util.el('div', { class: 'muted' }, 'Charts unavailable (Chart.js failed to load).'));
    return false;
  }
  function make(canvas, cfg) {
    if (!available(canvas)) return null;
    for (const c of [...instances]) if (c.canvas === canvas) { c.destroy(); instances.delete(c); }
    (cfg.data.datasets || []).forEach((d, i) => { const col = d.color || PALETTE[i % PALETTE.length]; if (!d.borderColor) d.borderColor = col; if (!d.backgroundColor) d.backgroundColor = Array.isArray(d.data) && cfg.type === 'bar' ? col + 'cc' : col + '55'; });
    cfg.options = Object.assign({ responsive: true, maintainAspectRatio: false, animation: false }, cfg.options || {});
    const ch = new window.Chart(canvas, cfg); instances.add(ch); return ch;
  }
  function destroyAll() { for (const c of instances) { try { c.destroy(); } catch (e) { /* ignore */ } } instances.clear(); }
  const dateTick = (v) => RCA.util.dayKey(new Date(v));
  function timeChart(canvas, datasets, opts) {
    opts = opts || {};
    const scales = { x: { type: 'linear', ticks: { callback: dateTick, maxTicksLimit: 8 } }, y: { position: 'left' } };
    if (opts.booleanAxis) scales.yb = { position: 'right', min: -0.1, max: 1.1, ticks: { stepSize: 1 }, grid: { drawOnChartArea: false } };
    datasets.forEach(d => { d.pointRadius = d.pointRadius ?? 2; d.borderWidth = d.borderWidth ?? 1.5; d.tension = 0; });
    return make(canvas, { type: 'scatter', data: { datasets }, options: { scales, plugins: { tooltip: { callbacks: { title: (items) => items.length ? RCA.util.fmtDateTime(new Date(items[0].parsed.x).toISOString()) : '' } } } } });
  }
  return { make, destroyAll, timeChart, PALETTE };
})();

// ======================= Analysis view =======================
RCA.analysis = (function () {
  const U = RCA.util, M = RCA.model, S = RCA.store, ST = RCA.stats;
  const { el } = U;
  let cfg = null; let lastResult = null; let mainRef = null, pRef = null;

  const TYPES = [
    { id: 'pair', label: 'Correlation of two variables' },
    { id: 'matrix', label: 'Correlation matrix' },
    { id: 'timeseries', label: 'Time series, moving average, trend' },
    { id: 'lag', label: 'Time-lagged correlation' },
    { id: 'event', label: 'Event analysis (frequency, variable vs event)' },
    { id: 'beforeafter', label: 'Before / after comparison' },
    { id: 'groups', label: 'Group / operating condition comparison' },
    { id: 'missing', label: 'Missing-data report' }
  ];

  function defaultCfg() {
    return { type: 'pair', align: 'day', perSubject: false, from: '', to: '', subjects: [], sources: ['activity', 'journal', 'checklist'], condFeature: '', condValue: '',
      x: '', y: '', features: [], method: 'both', maWindow: 7, maxLag: 7, splitDate: '', group: '', event: '', eventWindow: 3, eventBucket: 'week' };
  }

  // ---------- features & dataset ----------
  function features(p) {
    const out = [];
    for (const v of p.variables) {
      if (v.dataType === 'number' || v.dataType === 'integer') out.push({ id: v.id, name: v.name + (v.unit ? ' (' + v.unit + ')' : ''), kind: 'numeric', varId: v.id });
      else if (v.dataType === 'boolean') out.push({ id: v.id, name: v.name, kind: 'binary', varId: v.id });
      else if (v.dataType === 'single_select') out.push({ id: v.id, name: v.name, kind: 'categorical', varId: v.id, levels: v.allowedValues });
      else if (v.dataType === 'multi_select') for (const opt of v.allowedValues) out.push({ id: v.id + '::' + opt, name: v.name + ' = ' + opt, kind: 'binary', varId: v.id, option: opt });
    }
    return out;
  }

  function extract(f, o) {
    const raw = o.values ? o.values[f.varId] : undefined;
    if (raw === undefined || raw === null) return null;
    if (f.option !== undefined) return Array.isArray(raw) ? (raw.includes(f.option) ? 1 : 0) : null;
    if (f.kind === 'numeric') { const n = Number(raw); return Number.isFinite(n) ? n : null; }
    if (f.kind === 'binary') return raw === true ? 1 : raw === false ? 0 : null;
    return String(raw);
  }

  function isoWeek(k) { const d = U.dayKeyToDate(k); const t = new Date(d); t.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7)); const w1 = new Date(t.getFullYear(), 0, 4); return t.getFullYear() + '-W' + String(1 + Math.round(((t - w1) / 86400000 - 3 + ((w1.getDay() + 6) % 7)) / 7)).padStart(2, '0'); }

  /** Build aligned rows: one row per observation, per day, or per ISO week (optionally per subject). */
  function buildDataset(p, c, alignOverride) {
    const align = alignOverride || c.align;
    const feats = features(p);
    const obs = p.observations.filter(o => {
      const d = U.dayKey(o.timestamp);
      if (c.from && d < c.from) return false; if (c.to && d > c.to) return false;
      if (c.sources.length && !c.sources.includes(o.sourceType)) return false;
      if (c.subjects.length && !c.subjects.includes(o.subject)) return false;
      return true;
    });
    const rows = new Map();
    for (const o of obs) {
      const d = U.dayKey(o.timestamp);
      let key = align === 'record' ? o.id : align === 'week' ? isoWeek(d) : d;
      if (c.perSubject && align !== 'record') key += '|' + (o.subject || '');
      let r = rows.get(key);
      if (!r) { r = { key, day: d, t: new Date(o.timestamp).getTime(), subject: o.subject, raw: {} }; rows.set(key, r); }
      if (d < r.day) r.day = d;
      for (const f of feats) { const v = extract(f, o); if (v !== null) (r.raw[f.id] = r.raw[f.id] || []).push(v); }
    }
    const out = [];
    for (const r of rows.values()) {
      const vals = {};
      for (const f of feats) {
        const a = r.raw[f.id]; if (!a || !a.length) continue;
        if (f.kind === 'numeric') vals[f.id] = ST.mean(a);
        else if (f.kind === 'binary') vals[f.id] = Math.max(...a);
        else { const cnt = {}; for (const v of a) cnt[v] = (cnt[v] || 0) + 1; vals[f.id] = Object.entries(cnt).sort((x, y) => y[1] - x[1])[0][0]; }
      }
      out.push({ key: r.key, day: r.day, t: r.t, subject: r.subject, vals });
    }
    let res = out.sort((a, b) => a.day.localeCompare(b.day) || a.t - b.t);
    if (c.condFeature && c.condValue !== '') res = res.filter(r => String(r.vals[c.condFeature]) === String(c.condValue));
    return { rows: res, features: feats, align, nObs: obs.length };
  }

  const fById = (ds, id) => ds.features.find(f => f.id === id);
  function pairs(rows, a, b) { const x = [], y = [], rr = []; for (const r of rows) { const u = r.vals[a], v = r.vals[b]; if (u !== undefined && v !== undefined) { x.push(u); y.push(v); rr.push(r); } } return { x, y, rows: rr }; }
  function period(rows) { return rows.length ? { from: rows[0].day, to: rows[rows.length - 1].day } : { from: null, to: null }; }
  const alignText = (a) => a === 'record' ? 'per observation record' : a === 'week' ? 'aggregated per ISO week' : 'aggregated per day';

  function baseLimitations(ds, n, extra) {
    const L = ['Correlation does not establish causation; confirm causal links with evidence before marking nodes as confirmed.'];
    if (n < 10) L.push('Small sample (n = ' + n + '): coefficients and p-values are unstable.');
    if (ds.align !== 'record') L.push('Values ' + alignText(ds.align) + ' (numeric: mean, yes/no: any occurrence, categorical: most frequent).');
    return L.concat(extra || []);
  }

  // ---------- analyses ----------
  function runPair(p, c) {
    const ds = buildDataset(p, c); const fx = fById(ds, c.x), fy = fById(ds, c.y);
    if (!fx || !fy) return { error: 'Select two variables.' };
    if (fx.id === fy.id) return { error: 'Select two different variables.' };
    const catX = fx.kind === 'categorical', catY = fy.kind === 'categorical';
    if (catX && catY || (catX && fy.kind === 'binary') || (catY && fx.kind === 'binary')) return contingency(ds, fx, fy);
    if (catX || catY) return groupCompare(ds, catX ? fy : fx, catX ? fx : fy, 'pair');
    const pr = pairs(ds.rows, fx.id, fy.id);
    const pe = ST.pearson(pr.x, pr.y), sp = ST.spearman(pr.x, pr.y);
    const withX = ds.rows.filter(r => r.vals[fx.id] !== undefined).length, withY = ds.rows.filter(r => r.vals[fy.id] !== undefined).length;
    const extra = [];
    if (fx.kind === 'binary' || fy.kind === 'binary') extra.push('Yes/No variables are coded 0/1; Pearson then equals the point-biserial (or phi) coefficient.');
    if (pe.constant) extra.push('One variable is constant in this selection; no correlation can be computed.');
    if (c.align === 'record') extra.push('Record alignment only pairs values recorded in the same observation.');
    const stat = {};
    if (c.method !== 'spearman') Object.assign(stat, { pearsonR: pe.r, pearsonP: pe.p });
    if (c.method !== 'pearson') Object.assign(stat, { spearmanRho: sp.r, spearmanP: sp.p });
    const main = c.method === 'spearman' ? sp : pe;
    return {
      type: 'pair', title: fx.name + ' vs ' + fy.name, method: c.method === 'both' ? 'Pearson & Spearman' : c.method === 'pearson' ? 'Pearson' : 'Spearman',
      variables: [fx.name, fy.name], featureIds: [fx.id, fy.id], n: pr.x.length, period: period(pr.rows), statistic: stat,
      missing: { rowsInScope: ds.rows.length, withX: withX, withY: withY, validPairs: pr.x.length, excluded: ds.rows.length - pr.x.length },
      limitations: baseLimitations(ds, pr.x.length, extra),
      interpretation: Number.isFinite(main.r) ? ST.strength(main.r) + (main.r > 0 ? ' positive' : ' negative') + ' association' + (main.p < 0.05 ? ' (p < 0.05)' : ' (not significant at 0.05)') : 'Not computable',
      chart: { kind: 'scatter', x: pr.x, y: pr.y, xl: fx.name, yl: fy.name }
    };
  }

  function groupCompare(ds, fnum, fgroup, type) {
    const groups = new Map();
    for (const r of ds.rows) { const g = r.vals[fgroup.id], v = r.vals[fnum.id]; if (g === undefined || v === undefined) continue; const k = fgroup.kind === 'binary' ? (g ? 'Yes' : 'No') : String(g); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(v); }
    const gs = [...groups.entries()].map(([k, values]) => ({ label: k, values }));
    const an = ST.anova(gs); const n = gs.reduce((s, g) => s + g.values.length, 0);
    const extra = ['Numeric vs categorical: one-way ANOVA (F test) and eta² are used instead of a correlation coefficient.'];
    if (gs.some(g => g.values.length < 3)) extra.push('Some groups have fewer than 3 values.');
    if (gs.length === 2) { const w = ST.welch(gs[0].values, gs[1].values); extra.push('Welch t-test between the two groups: t = ' + U.fmtNum(w.t) + ', ' + U.pText(w.p) + '.'); }
    return {
      type: type || 'groups', title: fnum.name + ' by ' + fgroup.name, method: 'One-way ANOVA', variables: [fnum.name, fgroup.name], featureIds: [fnum.id, fgroup.id], n,
      period: period(ds.rows), statistic: { F: an.F, df1: an.df1, df2: an.df2, p: an.p, eta2: an.eta2 },
      groups: gs.map(g => ({ label: g.label, n: g.values.length, mean: ST.mean(g.values), sd: ST.sd(g.values), median: ST.median(g.values) })),
      missing: { rowsInScope: ds.rows.length, validPairs: n, excluded: ds.rows.length - n }, limitations: baseLimitations(ds, n, extra),
      interpretation: Number.isFinite(an.eta2) ? 'eta² = ' + U.fmtNum(an.eta2) + ' (' + (an.eta2 < 0.01 ? 'negligible' : an.eta2 < 0.06 ? 'small' : an.eta2 < 0.14 ? 'medium' : 'large') + ' effect)' + (an.p < 0.05 ? ', p < 0.05' : ', not significant at 0.05') : 'Not computable',
      chart: { kind: 'groups', groups: gs.map(g => ({ label: g.label, mean: ST.mean(g.values), n: g.values.length })), yl: fnum.name }
    };
  }

  function contingency(ds, fa, fb) {
    const lab = (f, v) => f.kind === 'binary' ? (v ? 'Yes' : 'No') : String(v);
    const A = new Set(), B = new Set(), cnt = new Map(); let n = 0;
    for (const r of ds.rows) { const a = r.vals[fa.id], b = r.vals[fb.id]; if (a === undefined || b === undefined) continue; const la = lab(fa, a), lb = lab(fb, b); A.add(la); B.add(lb); const k = la + '\u0000' + lb; cnt.set(k, (cnt.get(k) || 0) + 1); n++; }
    const ra = [...A].sort(), cb = [...B].sort();
    const table = ra.map(a => cb.map(b => cnt.get(a + '\u0000' + b) || 0));
    const cs = ST.chiSquare(table);
    const extra = ['Categorical variables: chi-square test of independence and Cramér\'s V are used instead of numeric correlation.'];
    if (cs.lowExpected) extra.push('More than 20% of cells have expected counts below 5; the chi-square p-value is unreliable.');
    return {
      type: 'contingency', title: fa.name + ' × ' + fb.name, method: 'Chi-square / Cramér\'s V', variables: [fa.name, fb.name], featureIds: [fa.id, fb.id], n,
      period: period(ds.rows), statistic: { chi2: cs.chi2, df: cs.df, p: cs.p, cramersV: cs.cramersV },
      table: { rows: ra, cols: cb, counts: table }, missing: { rowsInScope: ds.rows.length, validPairs: n, excluded: ds.rows.length - n },
      limitations: baseLimitations(ds, n, extra),
      interpretation: Number.isFinite(cs.cramersV) ? 'Cramér\'s V = ' + U.fmtNum(cs.cramersV) + ' (' + ST.strength(cs.cramersV) + ')' + (cs.p < 0.05 ? ', p < 0.05' : ', not significant at 0.05') : 'Not computable'
    };
  }

  function runMatrix(p, c) {
    const ds = buildDataset(p, c);
    let fs = (c.features.length ? c.features.map(id => fById(ds, id)) : ds.features).filter(f => f && f.kind !== 'categorical');
    if (fs.length < 2) return { error: 'Select at least two numeric or yes/no variables.' };
    const method = c.method === 'spearman' ? 'spearman' : 'pearson';
    const cells = []; const notable = [];
    for (let i = 0; i < fs.length; i++) {
      cells.push([]);
      for (let j = 0; j < fs.length; j++) {
        if (i === j) { cells[i].push({ r: 1, n: ds.rows.filter(r => r.vals[fs[i].id] !== undefined).length, p: 0 }); continue; }
        const pr = pairs(ds.rows, fs[i].id, fs[j].id); const res = method === 'spearman' ? ST.spearman(pr.x, pr.y) : ST.pearson(pr.x, pr.y);
        cells[i].push(res);
        if (j > i && Number.isFinite(res.r) && Math.abs(res.r) >= 0.5 && res.p < 0.05 && res.n >= 8) notable.push({ a: fs[i], b: fs[j], ...res });
      }
    }
    notable.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
    const tests = fs.length * (fs.length - 1) / 2;
    return {
      type: 'matrix', title: 'Correlation matrix (' + fs.length + ' variables)', method: method === 'spearman' ? 'Spearman matrix' : 'Pearson matrix',
      variables: fs.map(f => f.name), featureIds: fs.map(f => f.id), n: ds.rows.length,
      period: period(ds.rows), statistic: { tests, notable: notable.length },
      matrix: { names: fs.map(f => f.name), ids: fs.map(f => f.id), cells: cells.map(r => r.map(x => ({ r: x.r, n: x.n, p: x.p }))) },
      notable: notable.map(x => ({ a: x.a.name, b: x.b.name, aId: x.a.id, bId: x.b.id, r: x.r, p: x.p, n: x.n })),
      missing: { rowsInScope: ds.rows.length, smallestPairN: Math.min(...cells.flatMap((r, i) => r.filter((_, j) => j !== i).map(x => x.n))), note: 'n per cell = rows where both variables are present (pairwise deletion)' },
      limitations: baseLimitations(ds, ds.rows.length, [tests + ' pairwise tests without multiple-comparison correction; some will appear significant by chance.', 'Potential correlations listed use |r| ≥ 0.5, p < 0.05, n ≥ 8.'])
    };
  }

  function dailySeries(ds, fid) { return ds.rows.filter(r => r.vals[fid] !== undefined).map(r => ({ day: r.day, t: U.dayKeyToDate(r.day).getTime(), v: r.vals[fid] })); }

  function runTimeseries(p, c) {
    const ds = buildDataset(p, c, c.align === 'record' ? 'day' : c.align);
    const fs = c.features.map(id => fById(ds, id)).filter(f => f && f.kind !== 'categorical');
    if (!fs.length) return { error: 'Select at least one numeric or yes/no variable.' };
    const trends = []; const series = [];
    for (const f of fs) {
      const s = dailySeries(ds, f.id); const x = s.map(q => U.daysBetween(s[0] ? s[0].day : q.day, q.day)), y = s.map(q => q.v);
      const lr = ST.linreg(x, y); const sp = ST.spearman(x, y);
      trends.push({ name: f.name, n: s.length, slopePerDay: lr.slope, slopePer30d: lr.slope * 30, spearmanRho: sp.r, p: sp.p, mean: ST.mean(y), trend: !Number.isFinite(sp.r) ? 'n/a' : sp.p < 0.05 ? (sp.r > 0 ? 'increasing' : 'decreasing') : 'no significant trend' });
      series.push({ name: f.name, kind: f.kind, pts: s, ma: ST.movingAverage(y, Math.max(1, Number(c.maWindow) || 7)) });
    }
    const n = Math.max(...trends.map(t => t.n));
    return {
      type: 'timeseries', title: 'Trend: ' + fs.map(f => f.name).join(', '), method: 'Linear trend + Spearman vs time, moving average (' + c.maWindow + ')',
      variables: fs.map(f => f.name), featureIds: fs.map(f => f.id), n, period: period(ds.rows), statistic: { trends },
      missing: { rowsInScope: ds.rows.length, perVariable: trends.map(t => t.name + ': ' + t.n) },
      limitations: baseLimitations(ds, n, ['Time series are autocorrelated; trend p-values are optimistic.', 'Moving average window counts ' + (ds.align === 'week' ? 'weeks' : 'available days') + ', not calendar days, when data has gaps.']),
      chart: { kind: 'timeseries', series }
    };
  }

  function runLag(p, c) {
    const ds = buildDataset(p, c, c.align === 'week' ? 'week' : 'day');
    const fx = fById(ds, c.x), fy = fById(ds, c.y);
    if (!fx || !fy || fx.kind === 'categorical' || fy.kind === 'categorical') return { error: 'Select two numeric or yes/no variables.' };
    const step = ds.align === 'week' ? 7 : 1;
    const ix = new Map(), iy = new Map();
    for (const r of ds.rows) { const d = r.day; if (r.vals[fx.id] !== undefined) ix.set(d, r.vals[fx.id]); if (r.vals[fy.id] !== undefined) iy.set(d, r.vals[fy.id]); }
    const keyOf = (d) => ds.align === 'week' ? isoWeek(d) : d;
    const xw = new Map([...ix].map(([d, v]) => [keyOf(d), { d, v }])); const yw = new Map([...iy].map(([d, v]) => [keyOf(d), { d, v }]));
    const lags = []; const maxLag = Math.max(0, Math.min(60, Number(c.maxLag) || 0));
    for (let L = -maxLag; L <= maxLag; L++) {
      const x = [], y = [];
      for (const [, o] of xw) { const k = keyOf(U.addDays(o.d, L * step)); const yy = yw.get(k); if (yy) { x.push(o.v); y.push(yy.v); } }
      const res = c.method === 'spearman' ? ST.spearman(x, y) : ST.pearson(x, y);
      lags.push({ lag: L, r: res.r, p: res.p, n: x.length });
    }
    const valid = lags.filter(l => Number.isFinite(l.r) && l.n >= 3);
    const best = valid.sort((a, b) => Math.abs(b.r) - Math.abs(a.r))[0] || null;
    lags.sort((a, b) => a.lag - b.lag);
    const unit = ds.align === 'week' ? 'week' : 'day';
    return {
      type: 'lag', title: 'Lagged: ' + fx.name + ' → ' + fy.name, method: (c.method === 'spearman' ? 'Spearman' : 'Pearson') + ' cross-correlation (±' + maxLag + ' ' + unit + 's)',
      variables: [fx.name, fy.name], featureIds: [fx.id, fy.id], n: best ? best.n : 0, period: period(ds.rows),
      statistic: { bestLag: best ? best.lag : null, bestR: best ? best.r : null, bestP: best ? best.p : null, lagUnit: unit, lags: lags.map(l => ({ lag: l.lag, r: l.r, n: l.n, p: l.p })) },
      missing: { rowsInScope: ds.rows.length, xPoints: xw.size, yPoints: yw.size },
      limitations: baseLimitations(ds, best ? best.n : 0, ['Positive lag L means ' + fx.name + ' at time t is compared with ' + fy.name + ' at t + L (' + fx.name + ' leads).', 'Testing many lags inflates the chance of a spurious peak; autocorrelation makes p-values optimistic.']),
      interpretation: best ? 'Strongest association at lag ' + best.lag + ' ' + unit + '(s): r = ' + U.fmtNum(best.r) + ' (' + ST.strength(best.r) + '), n = ' + best.n : 'Not enough overlapping data',
      chart: { kind: 'lag', lags, unit }
    };
  }

  function runBeforeAfter(p, c) {
    if (!c.splitDate) return { error: 'Choose a split date (e.g. a maintenance or change date).' };
    const ds = buildDataset(p, c);
    const fs = c.features.map(id => fById(ds, id)).filter(f => f && f.kind !== 'categorical');
    if (!fs.length) return { error: 'Select at least one numeric or yes/no variable.' };
    const rows = fs.map(f => {
      const before = ds.rows.filter(r => r.day < c.splitDate && r.vals[f.id] !== undefined).map(r => r.vals[f.id]);
      const after = ds.rows.filter(r => r.day >= c.splitDate && r.vals[f.id] !== undefined).map(r => r.vals[f.id]);
      const w = ST.welch(before, after);
      return { name: f.name, kind: f.kind, nBefore: before.length, nAfter: after.length, meanBefore: ST.mean(before), meanAfter: ST.mean(after), sdBefore: ST.sd(before), sdAfter: ST.sd(after), change: ST.mean(after) - ST.mean(before), t: w.t, p: w.p };
    });
    const n = rows.reduce((s, r) => s + r.nBefore + r.nAfter, 0);
    return {
      type: 'beforeafter', title: 'Before/after ' + c.splitDate, method: 'Welch t-test (before vs after split date)', variables: fs.map(f => f.name), featureIds: fs.map(f => f.id), n,
      period: period(ds.rows), statistic: { splitDate: c.splitDate, comparisons: rows },
      missing: { rowsInScope: ds.rows.length }, limitations: baseLimitations(ds, n, ['Other changes around the split date (season, load, staff) can explain differences.', 'For yes/no variables the mean is the event rate.']),
      chart: { kind: 'beforeafter', rows }
    };
  }

  function runGroups(p, c) {
    const ds = buildDataset(p, c); const fy = fById(ds, c.y), fg = fById(ds, c.group);
    if (!fy || !fg) return { error: 'Select a numeric variable and a grouping variable.' };
    if (fy.kind === 'categorical') return { error: 'The compared variable must be numeric or yes/no.' };
    if (fg.kind === 'numeric') return { error: 'The grouping variable must be categorical or yes/no (e.g. operating mode).' };
    return groupCompare(ds, fy, fg, 'groups');
  }

  function runEvent(p, c) {
    const ds = buildDataset(p, c, c.align === 'record' ? 'day' : c.align);
    const fe = fById(ds, c.event); if (!fe || fe.kind !== 'binary') return { error: 'Select a yes/no event variable (e.g. Failure occurred).' };
    const evRows = ds.rows.filter(r => r.vals[fe.id] === 1), nonRows = ds.rows.filter(r => r.vals[fe.id] === 0);
    const buckets = {}; const bucketOf = (d) => c.eventBucket === 'month' ? d.slice(0, 7) : isoWeek(d);
    for (const r of ds.rows) { if (r.vals[fe.id] === undefined) continue; const b = bucketOf(r.day); buckets[b] = buckets[b] || { events: 0, observed: 0 }; buckets[b].observed++; if (r.vals[fe.id] === 1) buckets[b].events++; }
    const stat = { events: evRows.length, nonEvents: nonRows.length, eventRate: (evRows.length + nonRows.length) ? evRows.length / (evRows.length + nonRows.length) : NaN };
    const extra = ['Event frequency counts ' + (ds.align === 'week' ? 'weeks' : 'days') + ' with at least one recorded event.'];
    let comp = null;
    const fx = fById(ds, c.x);
    if (fx && fx.kind !== 'categorical' && fx.id !== fe.id) {
      const a = evRows.filter(r => r.vals[fx.id] !== undefined).map(r => r.vals[fx.id]);
      const b = nonRows.filter(r => r.vals[fx.id] !== undefined).map(r => r.vals[fx.id]);
      const w = ST.welch(a, b); const pr = pairs(ds.rows, fx.id, fe.id); const pb = ST.pearson(pr.x, pr.y);
      // leading indicator: mean X in window before events vs other days
      const win = Math.max(1, Number(c.eventWindow) || 3);
      const evDays = new Set(evRows.map(r => r.day));
      const pre = [], other = [];
      for (const r of ds.rows) {
        if (r.vals[fx.id] === undefined) continue;
        let isPre = false; for (let k = 1; k <= win; k++) if (evDays.has(U.addDays(r.day, k))) { isPre = true; break; }
        if (isPre && !evDays.has(r.day)) pre.push(r.vals[fx.id]); else if (!evDays.has(r.day)) other.push(r.vals[fx.id]);
      }
      const w2 = ST.welch(pre, other);
      comp = { variable: fx.name, meanOnEvent: ST.mean(a), nOnEvent: a.length, meanNoEvent: ST.mean(b), nNoEvent: b.length, welchT: w.t, welchP: w.p, pointBiserialR: pb.r, pointBiserialP: pb.p, window: win, meanBeforeEvent: ST.mean(pre), nBeforeEvent: pre.length, meanOtherDays: ST.mean(other), nOtherDays: other.length, leadP: w2.p };
      extra.push('Point-biserial r treats the event as 0/1. "Before event" uses the ' + win + ' day(s) preceding an event day (excluding event days).');
    }
    return {
      type: 'event', title: 'Event: ' + fe.name + (comp ? ' vs ' + comp.variable : ''), method: 'Event frequency' + (comp ? ', Welch t-test, point-biserial r, pre-event window' : ''),
      variables: [fe.name].concat(comp ? [comp.variable] : []), featureIds: [fe.id].concat(comp ? [fx.id] : []), n: evRows.length + nonRows.length, period: period(ds.rows),
      statistic: Object.assign(stat, comp ? { comparison: comp } : {}), buckets,
      missing: { rowsInScope: ds.rows.length, rowsWithEventValue: evRows.length + nonRows.length },
      limitations: baseLimitations(ds, evRows.length + nonRows.length, extra.concat(evRows.length < 5 ? ['Fewer than 5 events: comparisons are very uncertain.'] : [])),
      interpretation: comp && Number.isFinite(comp.welchP) ? comp.variable + ' is ' + (comp.meanOnEvent > comp.meanNoEvent ? 'higher' : 'lower') + ' on event ' + (ds.align === 'week' ? 'weeks' : 'days') + ' (' + U.fmtNum(comp.meanOnEvent) + ' vs ' + U.fmtNum(comp.meanNoEvent) + ', ' + U.pText(comp.welchP) + ')' : null,
      chart: { kind: 'event', buckets, bucket: c.eventBucket }
    };
  }

  function runMissing(p, c) {
    const ds = buildDataset(p, c);
    const per = ds.features.map(f => { const n = ds.rows.filter(r => r.vals[f.id] !== undefined).length; return { name: f.name, kind: f.kind, present: n, missing: ds.rows.length - n, pct: ds.rows.length ? (ds.rows.length - n) / ds.rows.length : NaN }; });
    let gaps = [];
    if (ds.rows.length && ds.align === 'day' && !c.perSubject) {
      const days = new Set(ds.rows.map(r => r.day)); const first = ds.rows[0].day, last = ds.rows[ds.rows.length - 1].day;
      for (let d = first; d <= last; d = U.addDays(d, 1)) if (!days.has(d)) gaps.push(d);
    }
    return {
      type: 'missing', title: 'Missing-data report', method: 'Completeness per variable', variables: per.map(x => x.name), featureIds: ds.features.map(f => f.id), n: ds.rows.length,
      period: period(ds.rows), statistic: { rows: ds.rows.length, observations: ds.nObs, perVariable: per, daysWithoutData: gaps.length },
      missing: { gaps: gaps.slice(0, 60) }, limitations: ['Missing values are excluded pairwise in correlations; systematic gaps can bias results.']
    };
  }

  function run(p, c) {
    switch (c.type) {
      case 'pair': return runPair(p, c); case 'matrix': return runMatrix(p, c); case 'timeseries': return runTimeseries(p, c);
      case 'lag': return runLag(p, c); case 'beforeafter': return runBeforeAfter(p, c); case 'groups': return runGroups(p, c);
      case 'event': return runEvent(p, c); default: return runMissing(p, c);
    }
  }

  // ---------- UI ----------
  function refresh() { if (mainRef && pRef && RCA.app.parseHash().view === 'analysis') { RCA.charts.destroyAll(); U.clear(mainRef); render(mainRef, pRef, {}); } }

  function render(main, p, params) {
    mainRef = main; pRef = p;
    if (!cfg || cfg._pid !== p.id) { cfg = defaultCfg(); cfg._pid = p.id; lastResult = null; }
    if (params.result) {
      const r = M.byId(p.analysisResults, params.result);
      if (r) { lastResult = Object.assign({}, r, { saved: true }); if (r.settings && r.settings.type) { cfg = Object.assign(defaultCfg(), r.settings, { _pid: p.id }); } }
      history.replaceState(null, '', '#/analysis');
    }
    const feats = features(p);
    main.appendChild(el('div', { class: 'page-head' }, el('h1', {}, 'Analysis'), el('span', { class: 'muted small' }, p.observations.length + ' observations · ' + feats.length + ' analyzable variables')));
    if (!feats.length) { main.appendChild(el('p', { class: 'muted' }, 'No analyzable variables yet. Define numeric, yes/no or selection variables in the Data Collector and record observations or checklist runs.')); }
    const layout = el('div', { class: 'analysis-layout' });
    const left = el('div', { class: 'card analysis-config' }); const right = el('div', { class: 'analysis-results' });
    layout.append(left, right); main.appendChild(layout);
    buildConfig(left, p, feats, () => { lastResult = run(p, cfg); drawResult(right, p); if (window.matchMedia('(max-width: 820px)').matches) right.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    drawResult(right, p);
    drawSaved(main, p);
  }

  function featOpts(feats, kinds, blank) {
    const o = feats.filter(f => !kinds || kinds.includes(f.kind)).map(f => ({ value: f.id, label: f.name + (f.kind === 'binary' ? ' [yes/no]' : f.kind === 'categorical' ? ' [category]' : '') }));
    return blank ? [{ value: '', label: blank }, ...o] : o;
  }

  function buildConfig(host, p, feats, onRun) {
    const bind = (input, key, num) => { input.addEventListener('change', () => { cfg[key] = input.type === 'checkbox' ? input.checked : num ? Number(input.value) : input.value; if (key === 'type' || key === 'condFeature') { U.clear(host); buildConfig(host, p, feats, onRun); } }); return input; };
    const type = bind(U.select(TYPES.map(t => ({ value: t.id, label: t.label })), cfg.type), 'type');
    const nonCat = feats.filter(f => f.kind !== 'categorical');
    if (!cfg.x && nonCat[0]) cfg.x = nonCat[0].id; if (!cfg.y && nonCat[1]) cfg.y = nonCat[1].id;
    if (!cfg.features.length) cfg.features = nonCat.slice(0, 8).map(f => f.id);
    const spec = el('div', { class: 'form' });
    const featChecks = (kinds) => {
      const box = el('div', { class: 'scroll-box' });
      for (const f of feats.filter(f => kinds.includes(f.kind))) { const c = el('input', { type: 'checkbox', checked: cfg.features.includes(f.id) }); c.addEventListener('change', () => { cfg.features = c.checked ? [...new Set([...cfg.features, f.id])] : cfg.features.filter(x => x !== f.id); }); box.appendChild(el('label', { class: 'check' }, c, f.name)); }
      return box;
    };
    const method = (opts) => bind(U.select(opts, cfg.method), 'method');
    switch (cfg.type) {
      case 'pair':
        spec.append(U.field('Variable X', bind(U.select(featOpts(feats), cfg.x), 'x')), U.field('Variable Y', bind(U.select(featOpts(feats), cfg.y), 'y')),
          U.field('Method', method([{ value: 'both', label: 'Pearson and Spearman' }, { value: 'pearson', label: 'Pearson' }, { value: 'spearman', label: 'Spearman (rank)' }])),
          el('div', { class: 'muted small' }, 'Categorical variables automatically use ANOVA or chi-square.'));
        break;
      case 'matrix':
        spec.append(U.field('Method', method([{ value: 'pearson', label: 'Pearson' }, { value: 'spearman', label: 'Spearman' }])), el('h4', {}, 'Variables'), featChecks(['numeric', 'binary'])); break;
      case 'timeseries':
        spec.append(el('h4', {}, 'Variables'), featChecks(['numeric', 'binary']), U.field('Moving average window', bind(el('input', { type: 'number', min: 1, max: 90, value: cfg.maWindow }), 'maWindow', true))); break;
      case 'lag':
        spec.append(U.field('Leading variable X', bind(U.select(featOpts(feats, ['numeric', 'binary']), cfg.x), 'x')), U.field('Following variable Y', bind(U.select(featOpts(feats, ['numeric', 'binary']), cfg.y), 'y')),
          U.field('Max lag (days or weeks)', bind(el('input', { type: 'number', min: 0, max: 60, value: cfg.maxLag }), 'maxLag', true)),
          U.field('Method', method([{ value: 'pearson', label: 'Pearson' }, { value: 'spearman', label: 'Spearman' }]))); break;
      case 'event':
        spec.append(U.field('Event variable (yes/no)', bind(U.select(featOpts(feats, ['binary']), cfg.event || ''), 'event')),
          U.field('Compare with variable (optional)', bind(U.select(featOpts(feats, ['numeric', 'binary'], '(none)'), cfg.x), 'x')),
          U.field('Pre-event window (days)', bind(el('input', { type: 'number', min: 1, max: 30, value: cfg.eventWindow }), 'eventWindow', true)),
          U.field('Frequency per', bind(U.select([{ value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }], cfg.eventBucket), 'eventBucket')));
        if (!cfg.event) { const b = feats.find(f => f.kind === 'binary'); if (b) cfg.event = b.id; }
        break;
      case 'beforeafter':
        spec.append(U.field('Split date', bind(el('input', { type: 'date', value: cfg.splitDate }), 'splitDate')), el('h4', {}, 'Variables'), featChecks(['numeric', 'binary'])); break;
      case 'groups':
        spec.append(U.field('Compared variable', bind(U.select(featOpts(feats, ['numeric', 'binary']), cfg.y), 'y')),
          U.field('Group by (condition / category)', bind(U.select(featOpts(feats, ['categorical', 'binary'], '(select)'), cfg.group), 'group'))); break;
      default: spec.append(el('div', { class: 'muted small' }, 'Shows completeness of all variables for the current data selection.'));
    }
    // data selection
    const subjects = [...new Set(p.observations.map(o => o.subject).filter(Boolean))].sort();
    const subjSel = el('select', { multiple: true, size: Math.min(4, Math.max(2, subjects.length)) }, subjects.map(s => el('option', { value: s, selected: cfg.subjects.includes(s) }, s)));
    subjSel.addEventListener('change', () => { cfg.subjects = [...subjSel.selectedOptions].map(o => o.value); });
    const srcChecks = M.SOURCE_TYPES.map(s => { const c = el('input', { type: 'checkbox', checked: cfg.sources.includes(s) }); c.addEventListener('change', () => { cfg.sources = c.checked ? [...new Set([...cfg.sources, s])] : cfg.sources.filter(x => x !== s); }); return el('label', { class: 'check inline' }, c, s); });
    const condF = bind(U.select(featOpts(feats, ['categorical', 'binary'], '(no condition)'), cfg.condFeature), 'condFeature');
    let condV = null;
    const cf = feats.find(f => f.id === cfg.condFeature);
    if (cf) condV = bind(U.select([{ value: '', label: '(any)' }, ...(cf.kind === 'binary' ? [{ value: '1', label: 'Yes' }, { value: '0', label: 'No' }] : (cf.levels || []).map(l => ({ value: l, label: l })))], cfg.condValue), 'condValue');
    const data = el('details', { class: 'data-sel', open: cfg.from || cfg.to || cfg.subjects.length || cfg.condFeature ? true : null }, el('summary', {}, 'Data selection'),
      el('div', { class: 'form' },
        U.field('Alignment', bind(U.select([{ value: 'day', label: 'Per day (recommended)' }, { value: 'week', label: 'Per week' }, { value: 'record', label: 'Per observation record' }], cfg.align), 'align'), 'How values from different observations are matched.'),
        el('label', { class: 'check' }, bind(el('input', { type: 'checkbox', checked: cfg.perSubject }), 'perSubject'), 'Separate rows per subject'),
        el('div', { class: 'row gap' }, U.field('From', bind(el('input', { type: 'date', value: cfg.from }), 'from')), U.field('To', bind(el('input', { type: 'date', value: cfg.to }), 'to'))),
        subjects.length ? U.field('Subjects (none = all)', subjSel) : null,
        U.field('Data sources', el('div', { class: 'row gap wrap' }, srcChecks)),
        U.field('Operating condition filter', el('div', { class: 'row gap' }, condF, condV))));
    host.append(U.field('Analysis', type), spec, data, el('button', { class: 'btn primary block', onclick: onRun }, 'Run analysis'));
  }

  function statRows(res) {
    const s = res.statistic || {}; const rows = [];
    const add = (k, v) => rows.push(el('tr', {}, el('th', {}, k), el('td', {}, v)));
    if (res.type === 'pair') {
      if ('pearsonR' in s) add('Pearson r', U.fmtNum(s.pearsonR) + ' (' + U.pText(s.pearsonP) + ')');
      if ('spearmanRho' in s) add('Spearman ρ', U.fmtNum(s.spearmanRho) + ' (' + U.pText(s.spearmanP) + ')');
    } else if (res.type === 'groups') { add('F (' + s.df1 + ', ' + s.df2 + ')', U.fmtNum(s.F) + ' (' + U.pText(s.p) + ')'); add('eta²', U.fmtNum(s.eta2)); }
    else if (res.type === 'contingency') { add('χ² (df ' + s.df + ')', U.fmtNum(s.chi2) + ' (' + U.pText(s.p) + ')'); add('Cramér\'s V', U.fmtNum(s.cramersV)); }
    else if (res.type === 'lag') { add('Best lag', s.bestLag === null ? '–' : s.bestLag + ' ' + s.lagUnit + '(s)'); add('r at best lag', U.fmtNum(s.bestR) + ' (' + U.pText(s.bestP) + ')'); }
    else if (res.type === 'event') {
      add('Event ' + 'rows', s.events + ' of ' + (s.events + s.nonEvents) + ' (rate ' + U.fmtNum(s.eventRate * 100, 1) + '%)');
      if (s.comparison) { const c = s.comparison; add('Mean on event / no event', U.fmtNum(c.meanOnEvent) + ' (n ' + c.nOnEvent + ') / ' + U.fmtNum(c.meanNoEvent) + ' (n ' + c.nNoEvent + ')'); add('Welch p', U.fmtP(c.welchP)); add('Point-biserial r', U.fmtNum(c.pointBiserialR) + ' (' + U.pText(c.pointBiserialP) + ')'); add(c.window + ' day(s) before events vs other', U.fmtNum(c.meanBeforeEvent) + ' (n ' + c.nBeforeEvent + ') vs ' + U.fmtNum(c.meanOtherDays) + ' (n ' + c.nOtherDays + '), ' + U.pText(c.leadP)); }
    } else if (res.type === 'matrix') { add('Pairwise tests', String(s.tests)); add('Potential correlations', String(s.notable)); }
    else if (res.type === 'missing') { add('Rows / observations', s.rows + ' / ' + s.observations); add('Days without any data', String(s.daysWithoutData)); }
    return rows;
  }

  function resultSummary(res, p) {
    const missingText = Object.entries(res.missing || {}).filter(([k]) => k !== 'gaps').map(([k, v]) => k + ': ' + (Array.isArray(v) ? v.join(', ') : v)).join(' · ');
    return el('div', { class: 'card result-card' },
      el('div', { class: 'row between' }, el('h3', {}, res.title), res.saved ? el('span', { class: 'badge' }, 'saved ' + U.fmtDateTime(res.createdAt)) : null),
      res.interpretation ? el('p', { class: 'interpretation' }, res.interpretation) : null,
      el('table', { class: 'kv' }, el('tbody', {},
        el('tr', {}, el('th', {}, 'Variables'), el('td', {}, res.variables.join(', '))),
        el('tr', {}, el('th', {}, 'Method'), el('td', {}, res.method)),
        el('tr', {}, el('th', {}, 'Valid observations (n)'), el('td', {}, String(res.n))),
        el('tr', {}, el('th', {}, 'Time period'), el('td', {}, res.period && res.period.from ? res.period.from + ' – ' + res.period.to : '–')),
        statRows(res),
        el('tr', {}, el('th', {}, 'Missing data'), el('td', {}, missingText || '–')))),
      el('div', { class: 'limitations' }, el('strong', {}, 'Limitations'), el('ul', {}, res.limitations.map(l => el('li', {}, l)))),
      resultActions(res, p));
  }

  function resultActions(res, p) {
    const nodes = p.nodes.map(n => ({ value: n.id, label: U.truncate(n.title, 40) }));
    const nodeSel = nodes.length ? U.select(nodes, '') : null;
    const save = () => {
      if (res.saved && res.id) return M.byId(p.analysisResults, res.id);
      const rec = M.newAnalysisResult({ title: res.title, method: res.method, variables: res.variables, featureIds: res.featureIds, n: res.n, period: res.period, statistic: res.statistic, missing: res.missing, limitations: res.limitations, interpretation: res.interpretation || '', settings: Object.assign({}, cfg, { _pid: undefined }), type: res.type, groups: res.groups, table: res.table, matrix: res.matrix, notable: res.notable });
      p.analysisResults.push(rec); res.saved = true; res.id = rec.id; res.createdAt = rec.createdAt;
      S.touch(p, 'Analysis result saved: ' + rec.title);
      return rec;
    };
    const linked = res.id ? M.nodesForEvidence(p, 'analysisResult', res.id) : [];
    return el('div', { class: 'row gap wrap result-actions' },
      el('button', { class: 'btn small', disabled: res.saved ? true : null, onclick: () => { save(); refresh(); U.toast('Result saved', 'success'); } }, res.saved ? 'Saved' : 'Save result'),
      nodeSel, nodeSel ? el('button', {
        class: 'btn small', onclick: () => {
          const rec = save(); if (M.addEvidence(p, 'node', nodeSel.value, 'analysisResult', rec.id, 'Statistical finding (not proof of causation)')) { S.touch(p, 'Analysis linked to node'); U.toast('Linked to node as evidence', 'success'); } else U.toast('Already linked', 'warn'); refresh();
        }
      }, 'Link to RCA node') : null,
      linked.length ? el('span', { class: 'small' }, 'Linked: ', linked.map(n => el('a', { class: 'chip', href: '#/tree?node=' + encodeURIComponent(n.id) }, n.title))) : null);
  }

  function drawResult(host, p) {
    U.clear(host);
    const res = lastResult;
    if (!res) { host.appendChild(el('div', { class: 'card muted' }, 'Configure an analysis and press “Run analysis”. Results show the variables, number of valid observations, period, method, statistic, missing data and limitations.')); return; }
    if (res.error) { host.appendChild(el('div', { class: 'card error-box' }, res.error)); return; }
    host.appendChild(resultSummary(res, p));
    if (res.groups) host.appendChild(el('div', { class: 'card' }, el('table', { class: 'table' }, el('thead', {}, el('tr', {}, ['Group', 'n', 'Mean', 'SD', 'Median'].map(h => el('th', {}, h)))),
      el('tbody', {}, res.groups.map(g => el('tr', {}, el('td', {}, g.label), el('td', {}, String(g.n)), el('td', {}, U.fmtNum(g.mean)), el('td', {}, U.fmtNum(g.sd)), el('td', {}, U.fmtNum(g.median))))))));
    if (res.table) host.appendChild(el('div', { class: 'card table-wrap' }, el('table', { class: 'table' }, el('thead', {}, el('tr', {}, el('th', {}, res.variables[0] + ' \\ ' + res.variables[1]), res.table.cols.map(c => el('th', {}, c)))),
      el('tbody', {}, res.table.rows.map((r, i) => el('tr', {}, el('th', {}, r), res.table.counts[i].map(v => el('td', {}, String(v)))))))));
    if (res.matrix) host.appendChild(matrixTable(res, p));
    if (res.type === 'timeseries' && res.statistic.trends) host.appendChild(el('div', { class: 'card table-wrap' }, el('table', { class: 'table' }, el('thead', {}, el('tr', {}, ['Variable', 'n', 'Mean', 'Slope / 30 d', 'Spearman ρ vs time', 'p', 'Trend'].map(h => el('th', {}, h)))),
      el('tbody', {}, res.statistic.trends.map(t => el('tr', {}, el('td', {}, t.name), el('td', {}, String(t.n)), el('td', {}, U.fmtNum(t.mean)), el('td', {}, U.fmtNum(t.slopePer30d)), el('td', {}, U.fmtNum(t.spearmanRho)), el('td', {}, U.fmtP(t.p)), el('td', {}, t.trend)))))));
    if (res.type === 'beforeafter') host.appendChild(el('div', { class: 'card table-wrap' }, el('table', { class: 'table' }, el('thead', {}, el('tr', {}, ['Variable', 'n before', 'Mean before', 'n after', 'Mean after', 'Change', 'p (Welch)'].map(h => el('th', {}, h)))),
      el('tbody', {}, res.statistic.comparisons.map(r => el('tr', {}, el('td', {}, r.name), el('td', {}, String(r.nBefore)), el('td', {}, U.fmtNum(r.meanBefore)), el('td', {}, String(r.nAfter)), el('td', {}, U.fmtNum(r.meanAfter)), el('td', {}, U.fmtNum(r.change)), el('td', {}, U.fmtP(r.p))))))));
    if (res.type === 'missing') host.appendChild(el('div', { class: 'card table-wrap' }, el('table', { class: 'table' }, el('thead', {}, el('tr', {}, ['Variable', 'Kind', 'Present', 'Missing', 'Missing %'].map(h => el('th', {}, h)))),
      el('tbody', {}, res.statistic.perVariable.map(r => el('tr', { class: r.pct > 0.5 ? 'warn-row' : '' }, el('td', {}, r.name), el('td', {}, r.kind), el('td', {}, String(r.present)), el('td', {}, String(r.missing)), el('td', {}, U.fmtNum(r.pct * 100, 1) + '%'))))),
      res.missing.gaps && res.missing.gaps.length ? el('p', { class: 'small muted' }, 'Days without data: ' + res.missing.gaps.join(', ')) : null));
    if (res.chart) { const cv = el('canvas', {}); host.appendChild(el('div', { class: 'card chart-card' }, el('div', { class: 'chart-box' }, cv))); requestAnimationFrame(() => drawChart(cv, res.chart)); }
  }

  function matrixTable(res, p) {
    const m = res.matrix;
    const color = (r) => { if (!Number.isFinite(r)) return '#eee'; const a = Math.min(1, Math.abs(r)); return r >= 0 ? `rgba(47,109,181,${a * 0.85})` : `rgba(194,59,59,${a * 0.85})`; };
    const tbl = el('table', { class: 'matrix' }, el('thead', {}, el('tr', {}, el('th', {}, ''), m.names.map(n => el('th', { title: n }, U.truncate(n, 14))))),
      el('tbody', {}, m.cells.map((row, i) => el('tr', {}, el('th', { title: m.names[i] }, U.truncate(m.names[i], 22)), row.map((c, j) => el('td', {
        style: { background: color(c.r), color: Math.abs(c.r) > 0.55 ? '#fff' : '#222', cursor: i !== j ? 'pointer' : 'default' }, title: m.names[i] + ' × ' + m.names[j] + '\nr = ' + U.fmtNum(c.r) + ', n = ' + c.n + ', ' + U.pText(c.p),
        onclick: () => { if (i === j) return; cfg.type = 'pair'; cfg.x = m.ids[i]; cfg.y = m.ids[j]; cfg.method = 'both'; lastResult = run(p, cfg); refresh(); }
      }, i === j ? '1' : U.fmtNum(c.r, 2)))))));
    return el('div', { class: 'card' }, el('div', { class: 'table-wrap' }, tbl), el('p', { class: 'muted small' }, 'Click a cell for the detailed pair analysis with scatter plot.'),
      res.notable && res.notable.length ? el('div', {}, el('h4', {}, 'Potential correlations (review, not proof)'), el('ul', {}, res.notable.map(x => el('li', {}, x.a + ' ↔ ' + x.b + ': r = ' + U.fmtNum(x.r) + ', ' + U.pText(x.p) + ', n = ' + x.n)))) : el('p', { class: 'muted small' }, 'No potential correlations met the screening threshold.'));
  }

  function drawChart(cv, ch) {
    const C = RCA.charts;
    if (ch.kind === 'scatter') {
      const lr = ST.linreg(ch.x, ch.y); const xs = ch.x.length ? [Math.min(...ch.x), Math.max(...ch.x)] : [];
      C.make(cv, { type: 'scatter', data: { datasets: [{ label: 'Observations', data: ch.x.map((x, i) => ({ x, y: ch.y[i] })), pointRadius: 4 }, ...(Number.isFinite(lr.slope) ? [{ label: 'Linear fit', type: 'line', data: xs.map(x => ({ x, y: lr.intercept + lr.slope * x })), pointRadius: 0, borderDash: [5, 4] }] : [])] },
        options: { scales: { x: { title: { display: true, text: ch.xl } }, y: { title: { display: true, text: ch.yl } } } } });
    } else if (ch.kind === 'groups') {
      C.make(cv, { type: 'bar', data: { labels: ch.groups.map(g => g.label + ' (n=' + g.n + ')'), datasets: [{ label: 'Mean ' + ch.yl, data: ch.groups.map(g => g.mean) }] }, options: { plugins: { legend: { display: false } } } });
    } else if (ch.kind === 'timeseries') {
      const ds = []; ch.series.forEach((s, i) => {
        const col = C.PALETTE[i % C.PALETTE.length]; const axis = s.kind === 'binary' ? 'yb' : 'y';
        ds.push({ label: s.name, data: s.pts.map(q => ({ x: q.t, y: q.v })), color: col, showLine: false, yAxisID: axis, pointRadius: 3 });
        ds.push({ label: s.name + ' (moving avg)', data: s.pts.map((q, k) => ({ x: q.t, y: s.ma[k] })), color: col, showLine: true, pointRadius: 0, borderWidth: 2.5, yAxisID: axis });
      });
      C.timeChart(cv, ds, { booleanAxis: ch.series.some(s => s.kind === 'binary') });
    } else if (ch.kind === 'lag') {
      C.make(cv, { type: 'bar', data: { labels: ch.lags.map(l => String(l.lag)), datasets: [{ label: 'r by lag (' + ch.unit + 's)', data: ch.lags.map(l => Number.isFinite(l.r) ? l.r : null) }] }, options: { scales: { y: { min: -1, max: 1 }, x: { title: { display: true, text: 'Lag (' + ch.unit + 's), positive = X leads' } } } } });
    } else if (ch.kind === 'beforeafter') {
      C.make(cv, { type: 'bar', data: { labels: ch.rows.map(r => r.name), datasets: [{ label: 'Before', data: ch.rows.map(r => r.meanBefore) }, { label: 'After', data: ch.rows.map(r => r.meanAfter) }] } });
    } else if (ch.kind === 'event') {
      const keys = Object.keys(ch.buckets).sort();
      C.make(cv, { type: 'bar', data: { labels: keys, datasets: [{ label: 'Event ' + (ch.bucket === 'month' ? 'count per month' : 'count per week'), data: keys.map(k => ch.buckets[k].events) }, { label: 'Rows observed', data: keys.map(k => ch.buckets[k].observed), type: 'line', pointRadius: 2 }] }, options: { scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
    }
  }

  function drawSaved(main, p) {
    const list = [...p.analysisResults].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (!list.length) return;
    main.appendChild(el('div', { class: 'card' }, el('h3', {}, 'Saved analysis results (' + list.length + ')'),
      el('div', { class: 'table-wrap' }, el('table', { class: 'table' }, el('thead', {}, el('tr', {}, ['Saved', 'Title', 'Method', 'n', 'Period', 'Linked nodes', ''].map(h => el('th', {}, h)))),
        el('tbody', {}, list.map(r => el('tr', {}, el('td', { class: 'nowrap' }, U.fmtDateTime(r.createdAt)), el('td', {}, r.title), el('td', {}, r.method), el('td', {}, String(r.n)),
          el('td', {}, r.period && r.period.from ? r.period.from + ' – ' + r.period.to : ''),
          el('td', {}, M.nodesForEvidence(p, 'analysisResult', r.id).map(n => el('a', { class: 'chip', href: '#/tree?node=' + encodeURIComponent(n.id) }, n.title))),
          el('td', { class: 'actions' }, el('button', { class: 'btn small', onclick: () => RCA.app.go('analysis', { result: r.id }) }, 'Open'),
            el('button', { class: 'btn small', onclick: () => { cfg = Object.assign(defaultCfg(), r.settings || {}, { _pid: p.id }); lastResult = run(p, cfg); refresh(); } }, 'Re-run'),
            el('button', { class: 'btn small danger', onclick: async () => { if (!await U.confirmDialog('Delete this saved result? Evidence links to it are removed.', 'Delete', true)) return; p.analysisResults = p.analysisResults.filter(x => x.id !== r.id); M.removeEvidenceForEntity(p, 'analysisResult', r.id); M.cleanup(p); S.touch(p, 'Analysis result deleted'); if (lastResult && lastResult.id === r.id) lastResult = null; refresh(); } }, 'Delete')))))))));
  }

  RCA.views.analysis = { render };
  return { features, buildDataset, run };
})();
