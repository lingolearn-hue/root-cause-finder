/* RCA Workbench – tree-editor.js
 * Module 1: Root Cause Tree. SVG rendering of a directed causal graph as an organic tree:
 * causes as roots underground, central problem as trunk, effects as branches, symptoms as leaves.
 */
'use strict';

RCA.tree = (function () {
  const U = RCA.util, M = RCA.model, S = RCA.store;
  const { el, svg } = U;

  const COLORS = {
    sky: '#eef6fb', soil: '#efe2cf', soilDeep: '#e4d2b8', grass: '#6aa84f', bark: '#6b4a2f', root: '#9c7048',
    branch: '#7a5a3a', cycle: '#c62828', select: '#1565c0', search: '#f2b705', connect: '#ef6c00'
  };
  const SHAPE = {
    root_cause: { fill: '#8a5a2b', text: '#fff', rx: 20 },
    contributing_factor: { fill: '#c9a273', text: '#2b1d10', rx: 20 },
    external_factor: { fill: '#a7b0b8', text: '#1d2328', rx: 4 },
    central_problem: { fill: '#5b3b22', text: '#fff', rx: 6 },
    intermediate_effect: { fill: '#cfe5b8', text: '#1e3311', rx: 12 },
    observable_symptom: { fill: '#7cbf5a', text: '#10240a', rx: 0, leaf: true }
  };
  const NW = 150, NH = 44, CW = 190, CH = 54, XS = 175;

  const views = new Map(); // projectId -> {x,y,k}
  let st = null; // per-render state

  // ---------- layout ----------
  function size(n) { return n.type === 'central_problem' ? [CW, CH] : [NW, NH]; }
  function yForLevel(l) { return l >= 0 ? -70 - l * 110 : -10 + (-l) * 100; }

  function computeLevels(p) {
    const { out, inc } = M.adjacency(p);
    const lv = new Map();
    const problems = p.nodes.filter(n => n.type === 'central_problem');
    for (const n of problems) lv.set(n.id, 0);
    const bfs = (adj, sign) => {
      const q = problems.map(n => n.id); const dist = new Map(q.map(i => [i, 0]));
      while (q.length) {
        const c = q.shift();
        for (const nx of adj.get(c) || []) if (!dist.has(nx)) { dist.set(nx, dist.get(c) + 1); q.push(nx); if (!lv.has(nx)) lv.set(nx, sign * dist.get(nx)); }
      }
    };
    bfs(out, 1); bfs(inc, -1);
    for (let it = 0; it < 4; it++) {
      for (const n of p.nodes) {
        if (lv.has(n.id)) continue;
        const t = (out.get(n.id) || []).find(i => lv.has(i)); if (t) { lv.set(n.id, lv.get(t) - 1); continue; }
        const s = (inc.get(n.id) || []).find(i => lv.has(i)); if (s) lv.set(n.id, lv.get(s) + 1);
      }
    }
    for (const n of p.nodes) {
      const zt = M.nodeType(n.type); let l = lv.has(n.id) ? lv.get(n.id) : zt.base;
      if (zt.zone === 'under' && l >= 0) l = zt.base;
      if (zt.zone === 'above' && l <= 0) l = zt.base;
      if (zt.zone === 'trunk') l = 0;
      lv.set(n.id, l);
    }
    return lv;
  }

  function autoLayout(p, onlyMissing) {
    const lv = computeLevels(p);
    const { out, inc } = M.adjacency(p);
    const neigh = (id) => [...(out.get(id) || []), ...(inc.get(id) || [])];
    if (onlyMissing) {
      const placed = p.nodes.filter(n => n.x !== null && n.y !== null);
      for (const n of p.nodes) {
        if (n.x !== null && n.y !== null) continue;
        n.y = yForLevel(lv.get(n.id));
        const nb = neigh(n.id).map(i => M.getNode(p, i)).filter(m => m && m.x !== null);
        let x = nb.length ? nb.reduce((s, m) => s + m.x, 0) / nb.length : 0;
        let k = 0; const free = (xx) => !placed.some(m => Math.abs(m.x - xx) < 165 && Math.abs(m.y - n.y) < 60);
        while (!free(x) && k < 60) { k++; x += (k % 2 ? 1 : -1) * k * 90; }
        n.x = x; placed.push(n);
      }
      return;
    }
    const levels = new Map();
    p.nodes.forEach((n, i) => { const l = lv.get(n.id); if (!levels.has(l)) levels.set(l, []); levels.get(l).push({ n, x: i }); });
    const pos = new Map();
    const assign = () => { for (const arr of levels.values()) arr.forEach((o, i) => { o.x = (i - (arr.length - 1) / 2) * XS; pos.set(o.n.id, o.x); }); };
    assign();
    for (let it = 0; it < 6; it++) {
      for (const arr of levels.values()) {
        for (const o of arr) { const xs = neigh(o.n.id).map(i => pos.get(i)).filter(v => v !== undefined); o.b = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : o.x; }
        arr.sort((a, b) => a.b - b.b);
      }
      assign();
    }
    for (const [l, arr] of levels) for (const o of arr) { o.n.x = o.x; o.n.y = yForLevel(l); o.n.manual = false; }
  }

  // ---------- visibility ----------
  function hiddenByCollapse(p) {
    const { out, inc } = M.adjacency(p);
    const hidden = new Set();
    for (const n of p.nodes) {
      if (!n.collapsed) continue;
      const adj = M.nodeType(n.type).zone === 'under' ? inc : out;
      for (const id of M.reachable(adj, n.id)) if (id !== n.id) hidden.add(id);
    }
    return hidden;
  }

  function visibleNodes(p) {
    const hidden = hiddenByCollapse(p);
    return p.nodes.filter(n => !hidden.has(n.id) && st.filters.types.has(n.type) && st.filters.statuses.has(n.status));
  }

  function matchesSearch(n) {
    const q = st.search.trim().toLowerCase(); if (!q) return false;
    return (n.title + ' ' + n.description + ' ' + n.notes).toLowerCase().includes(q);
  }

  // ---------- render ----------
  function render(main, p, params) {
    if (!st || st.pid !== p.id) {
      st = {
        pid: p.id, selected: null, connectMode: false, connectFrom: null, search: '',
        filters: { types: new Set(M.NODE_TYPE_IDS), statuses: new Set(M.STATUS_IDS) }
      };
    }
    st.p = p;
    if (!views.has(p.id)) views.set(p.id, null);
    if (p.nodes.some(n => n.x === null || n.y === null)) {
      if (p.nodes.every(n => n.x === null)) autoLayout(p, false); else autoLayout(p, true);
      S.touch(p, null, 'layout');
    }
    M.refreshCycleFlags(p);
    if (params.node && M.getNode(p, params.node)) st.selected = { kind: 'node', id: params.node };
    if (params.rel && M.byId(p.relationships, params.rel)) st.selected = { kind: 'rel', id: params.rel };

    const toolbar = buildToolbar(p);
    st.svg = svg('svg', { class: 'tree-svg', role: 'img', 'aria-label': 'Root cause tree' });
    st.panel = el('aside', { class: 'side-panel' });
    st.hint = el('div', { class: 'tree-hint' });
    const wrap = el('div', { class: 'tree-wrap' }, el('div', { class: 'tree-canvas' }, st.svg, st.hint,
      el('div', { class: 'zone-label above' }, '▲ Consequences (trunk, branches, leaves)'),
      el('div', { class: 'zone-label below' }, '▼ Causes (roots)')), st.panel);
    main.append(toolbar, wrap);
    attachInteraction(p);
    requestAnimationFrame(() => {
      const v = views.get(p.id);
      if (v) st.t = v; else fit();
      if (params.node) centerOn(M.getNode(p, params.node));
      draw(); renderPanel();
    });
    st.keyHandler = (e) => onKey(e, p);
    document.addEventListener('keydown', st.keyHandler);
  }

  function leave() { if (st && st.keyHandler) document.removeEventListener('keydown', st.keyHandler); }

  function buildToolbar(p) {
    const typeSel = U.select(M.NODE_TYPES.map(t => ({ value: t.id, label: t.label })), 'contributing_factor', { 'aria-label': 'Type for new node' });
    const search = el('input', { type: 'search', placeholder: 'Search nodes…', value: st.search, class: 'search' });
    search.addEventListener('input', () => { st.search = search.value; draw(); });
    const connectBtn = el('button', { class: 'btn' + (st.connectMode ? ' active' : ''), title: 'Click a cause, then its effect', onclick: () => { st.connectMode = !st.connectMode; st.connectFrom = null; connectBtn.classList.toggle('active', st.connectMode); updateHint(); draw(); } }, '⤴ Connect');
    const filterBtn = el('button', { class: 'btn', onclick: () => filterDialog() }, 'Filter');
    return el('div', { class: 'toolbar' },
      el('div', { class: 'row gap wrap' },
        typeSel, el('button', { class: 'btn primary', onclick: () => addNodeAtCenter(p, typeSel.value) }, '+ Node'),
        connectBtn,
        el('button', { class: 'btn', title: 'Recompute positions for all nodes', onclick: async () => { if (await U.confirmDialog('Replace all manual positions with an automatic layout?', 'Auto layout')) { autoLayout(p, false); S.touch(p, 'Automatic tree layout'); fit(); draw(); } } }, 'Auto layout'),
        el('button', { class: 'btn', title: 'Fit to screen', onclick: () => { fit(); draw(); } }, 'Fit'),
        el('button', { class: 'btn icon', title: 'Zoom in', onclick: () => zoomBy(1.2) }, '+'),
        el('button', { class: 'btn icon', title: 'Zoom out', onclick: () => zoomBy(1 / 1.2) }, '−'),
        search, filterBtn,
        el('button', { class: 'btn', title: 'Download tree as SVG image', onclick: exportSvg }, 'SVG'),
        el('button', { class: 'btn mobile-only', title: 'Overview, legend and node list', onclick: () => { st.panelOpen = !st.panelOpen; st.selected = null; draw(); renderPanel(); } }, 'ⓘ List')));
  }

  function filterDialog() {
    const box = el('div', { class: 'form' });
    const tchecks = M.NODE_TYPES.map(t => { const c = el('input', { type: 'checkbox', checked: st.filters.types.has(t.id) }); c.dataset.id = t.id; return el('label', { class: 'check' }, c, t.label); });
    const schecks = M.STATUSES.map(s => { const c = el('input', { type: 'checkbox', checked: st.filters.statuses.has(s.id) }); c.dataset.id = s.id; return el('label', { class: 'check' }, c, s.label); });
    box.append(el('h4', {}, 'Node types'), ...tchecks, el('h4', {}, 'Status'), ...schecks);
    U.modal({
      title: 'Filter nodes', body: box, buttons: [{ label: 'Show all', onClick: () => { st.filters.types = new Set(M.NODE_TYPE_IDS); st.filters.statuses = new Set(M.STATUS_IDS); draw(); } },
      {
        label: 'Apply', kind: 'primary', onClick: () => {
          st.filters.types = new Set(tchecks.map(l => l.firstChild).filter(c => c.checked).map(c => c.dataset.id));
          st.filters.statuses = new Set(schecks.map(l => l.firstChild).filter(c => c.checked).map(c => c.dataset.id));
          draw();
        }
      }]
    });
  }

  function updateHint() {
    if (!st.hint) return;
    st.hint.textContent = st.connectMode ? (st.connectFrom ? 'Now click the EFFECT node (Esc to cancel)' : 'Connect mode: click the CAUSE node') : '';
    st.hint.style.display = st.connectMode ? 'block' : 'none';
  }

  function svgSize() { const r = st.svg.getBoundingClientRect(); return [r.width || 800, r.height || 500]; }

  function fit() {
    const p = st.p; const vis = visibleNodes(p);
    const [w, h] = svgSize();
    if (!vis.length) { st.t = { x: w / 2, y: h / 2, k: 1 }; views.set(p.id, st.t); return; }
    let x0 = Infinity, x1 = -Infinity, y0 = 0, y1 = 0;
    for (const n of vis) { x0 = Math.min(x0, n.x - 100); x1 = Math.max(x1, n.x + 100); y0 = Math.min(y0, n.y - 50); y1 = Math.max(y1, n.y + 50); }
    let k = Math.max(0.2, Math.min(1.4, Math.min(w / (x1 - x0 + 40), h / (y1 - y0 + 40))));
    let cx = (x0 + x1) / 2;
    if (isPhone() && k < 0.62) { // keep labels readable on phones; centre on the trunk instead of squeezing everything
      k = 0.62; const prob = vis.find(n => n.type === 'central_problem'); if (prob) cx = prob.x;
    }
    st.t = { k, x: w / 2 - k * cx, y: h / 2 - k * (y0 + y1) / 2 };
    views.set(p.id, st.t);
  }

  const isPhone = () => window.matchMedia('(max-width: 820px)').matches;

  function centerOn(n) {
    if (!n) return; const [w, h] = svgSize(); const k = st.t ? st.t.k : 1;
    st.t = { k, x: w / 2 - k * n.x, y: h / 2 - k * n.y }; views.set(st.p.id, st.t);
  }

  function zoomBy(f, cx, cy) {
    const [w, h] = svgSize(); cx = cx === undefined ? w / 2 : cx; cy = cy === undefined ? h / 2 : cy;
    const t = st.t; const k = Math.max(0.15, Math.min(3, t.k * f)); const r = k / t.k;
    st.t = { k, x: cx - (cx - t.x) * r, y: cy - (cy - t.y) * r }; views.set(st.p.id, st.t); applyTransform();
  }

  function applyTransform() { if (st.vp) st.vp.setAttribute('transform', `translate(${st.t.x},${st.t.y}) scale(${st.t.k})`); }

  function wrapText(s, max) {
    const words = String(s || '').split(/\s+/); const lines = []; let cur = '';
    for (const w of words) { if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
    if (cur) lines.push(cur);
    if (lines.length > 2) { lines.length = 2; lines[1] = U.truncate(lines[1], max - 1) + (lines[1].endsWith('…') ? '' : '…'); }
    return lines.map(l => U.truncate(l, max + 2));
  }

  function connectedSet(p, id) {
    const { out, inc } = M.adjacency(p);
    const s = new Set([id, ...M.reachable(out, id), ...M.reachable(inc, id)]);
    return s;
  }

  function evidenceCount(p, id) { return p.evidenceRefs.filter(e => e.targetType === 'node' && e.targetId === id).length; }

  function draw() {
    const DK = RCA.theme && RCA.theme.isDark();
    const p = st.p; const root = st.svg; U.clear(root);
    if (!st.t) fit();
    const defs = svg('defs', {},
      svg('marker', { id: 'arrow', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 11, markerHeight: 11, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' }, svg('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#5d4630' })),
      svg('marker', { id: 'arrow-red', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 11, markerHeight: 11, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' }, svg('path', { d: 'M0,0 L10,5 L0,10 z', fill: COLORS.cycle })),
      svg('pattern', { id: 'soilpat', width: 40, height: 40, patternUnits: 'userSpaceOnUse' },
        svg('rect', { width: 40, height: 40, fill: DK ? '#2e241a' : COLORS.soil }), svg('circle', { cx: 8, cy: 10, r: 1.6, fill: DK ? '#3d3022' : '#d9c4a3' }), svg('circle', { cx: 28, cy: 30, r: 1.2, fill: DK ? '#3a2d20' : '#d4bd99' }), svg('circle', { cx: 32, cy: 8, r: 0.9, fill: DK ? '#433426' : '#cdb38c' })));
    root.appendChild(defs);
    const vp = svg('g', {}); st.vp = vp; root.appendChild(vp); applyTransform();
    // ground
    vp.append(svg('rect', { x: -50000, y: -50000, width: 100000, height: 50000, fill: DK ? '#16202a' : COLORS.sky }),
      svg('rect', { x: -50000, y: 0, width: 100000, height: 50000, fill: 'url(#soilpat)' }),
      svg('rect', { x: -50000, y: 0, width: 100000, height: 6, fill: COLORS.grass }));

    const vis = visibleNodes(p); const visIds = new Set(vis.map(n => n.id));
    const sel = st.selected;
    const focus = sel && sel.kind === 'node' && visIds.has(sel.id) ? connectedSet(p, sel.id) : null;
    const searching = st.search.trim().length > 0;

    // trunks
    for (const n of vis.filter(n => n.type === 'central_problem')) {
      const top = n.y + CH / 2;
      if (top < 0) vp.appendChild(svg('path', { d: `M${n.x - 46},6 C${n.x - 26},${top * 0.4} ${n.x - 22},${top} ${n.x - 18},${top} L${n.x + 18},${top} C${n.x + 22},${top} ${n.x + 26},${top * 0.4} ${n.x + 46},6 Z`, fill: COLORS.bark, opacity: focus && !focus.has(n.id) ? 0.3 : 0.9 }));
    }
    // edges
    const eg = svg('g', {}); vp.appendChild(eg);
    for (const r of p.relationships) {
      if (!visIds.has(r.sourceNodeId) || !visIds.has(r.targetNodeId)) continue;
      const s = M.getNode(p, r.sourceNodeId), t = M.getNode(p, r.targetNodeId);
      const [, sh] = size(s), [, th] = size(t);
      let sx = s.x, sy = s.y, tx = t.x, ty = t.y;
      if (ty < sy) { sy -= sh / 2; ty += th / 2 + 3; } else if (ty > sy) { sy += sh / 2; ty -= th / 2 + 3; } else { sx += (tx > sx ? 1 : -1) * NW / 2; tx -= (tx > sx ? 1 : -1) * (NW / 2 + 3); }
      const my = (sy + ty) / 2;
      const d = `M${sx},${sy} C${sx},${my} ${tx},${my} ${tx},${ty}`;
      const under = s.y > 0 && t.y > 0;
      const isSel = sel && sel.kind === 'rel' && sel.id === r.id;
      const dim = focus && !(focus.has(r.sourceNodeId) && focus.has(r.targetNodeId));
      const w = 1.5 + (Number(r.confidence) || 0) / 20;
      const viol = M.crossesGround(p, r.sourceNodeId, r.targetNodeId);
      eg.appendChild(svg('path', {
        d, fill: 'none', stroke: r.cycleFlag ? COLORS.cycle : viol ? COLORS.connect : isSel ? COLORS.select : under ? COLORS.root : COLORS.branch,
        'stroke-width': isSel ? w + 2 : w, 'stroke-linecap': 'round', 'stroke-dasharray': r.cycleFlag || viol ? '6 4' : (r.origin === 'ai' ? '2 4' : null),
        'marker-end': r.cycleFlag ? 'url(#arrow-red)' : 'url(#arrow)', opacity: dim ? 0.2 : 0.9
      }));
      const hit = svg('path', { d, fill: 'none', stroke: 'transparent', 'stroke-width': 14, class: 'edge-hit', 'data-rel': r.id });
      hit.appendChild(svg('title', {}, (r.description || 'Relationship') + ' (' + r.confidence + '%)' + (r.cycleFlag ? ' – CYCLE, review' : '')));
      eg.appendChild(hit);
    }
    // nodes
    const ng = svg('g', {}); vp.appendChild(ng);
    const hidden = hiddenByCollapse(p);
    for (const n of vis) {
      const shp = SHAPE[n.type] || SHAPE.contributing_factor; const [w, h] = size(n);
      const g = svg('g', { transform: `translate(${n.x},${n.y})`, class: 'node', 'data-node': n.id });
      const dim = (focus && !focus.has(n.id)) || (searching && !matchesSearch(n));
      g.setAttribute('opacity', n.status === 'rejected' ? (dim ? 0.15 : 0.45) : dim ? 0.25 : 1);
      const stroke = n.status === 'confirmed' ? '#1b5e20' : n.status === 'rejected' ? '#b71c1c' : '#3b3b3b';
      const sw = n.status === 'confirmed' ? 3 : 1.5;
      const dash = n.status === 'hypothesis' ? '6 4' : null;
      const isSel = sel && sel.kind === 'node' && sel.id === n.id;
      if (isSel || (searching && matchesSearch(n)) || st.connectFrom === n.id) {
        const c = st.connectFrom === n.id ? COLORS.connect : isSel ? COLORS.select : COLORS.search;
        g.appendChild(shp.leaf ? svg('ellipse', { rx: w / 2 + 7, ry: h / 2 + 7, fill: 'none', stroke: c, 'stroke-width': 4 }) :
          svg('rect', { x: -w / 2 - 5, y: -h / 2 - 5, width: w + 10, height: h + 10, rx: shp.rx + 4, fill: 'none', stroke: c, 'stroke-width': 4 }));
      }
      if (shp.leaf) g.appendChild(svg('path', { d: `M${-w / 2},0 C${-w / 4},${-h * 0.85} ${w / 4},${-h * 0.85} ${w / 2},0 C${w / 4},${h * 0.85} ${-w / 4},${h * 0.85} ${-w / 2},0 Z`, fill: shp.fill, stroke, 'stroke-width': sw, 'stroke-dasharray': dash }));
      else g.appendChild(svg('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: shp.rx, fill: shp.fill, stroke, 'stroke-width': sw, 'stroke-dasharray': dash }));
      const lines = wrapText(n.title, n.type === 'central_problem' ? 26 : 21);
      lines.forEach((line, i) => g.appendChild(svg('text', {
        x: 0, y: (i - (lines.length - 1) / 2) * 14 + 4, 'text-anchor': 'middle', 'font-size': n.type === 'central_problem' ? 13 : 12,
        'font-weight': n.type === 'central_problem' ? 700 : 500, fill: shp.text, 'text-decoration': n.status === 'rejected' ? 'line-through' : null,
        'font-family': 'system-ui, sans-serif', 'pointer-events': 'none'
      }, line)));
      // confidence pill
      g.appendChild(svg('rect', { x: w / 2 - 30, y: -h / 2 - 9, width: 34, height: 16, rx: 8, fill: '#fff', stroke: '#888', 'stroke-width': 0.8 }));
      g.appendChild(svg('text', { x: w / 2 - 13, y: -h / 2 + 3, 'text-anchor': 'middle', 'font-size': 10, fill: '#333', 'font-family': 'system-ui, sans-serif', 'pointer-events': 'none' }, n.confidence + '%'));
      if (n.status === 'confirmed') g.appendChild(svg('text', { x: -w / 2 + 2, y: -h / 2 + 2, 'font-size': 14, fill: '#1b5e20', 'font-weight': 700, 'pointer-events': 'none' }, '✓'));
      const ec = evidenceCount(p, n.id);
      if (ec) {
        g.appendChild(svg('rect', { x: -w / 2 - 4, y: h / 2 - 8, width: 30, height: 16, rx: 8, fill: '#fff', stroke: '#1565c0', 'stroke-width': 0.8 }));
        g.appendChild(svg('text', { x: -w / 2 + 11, y: h / 2 + 4, 'text-anchor': 'middle', 'font-size': 10, fill: '#1565c0', 'font-family': 'system-ui, sans-serif', 'pointer-events': 'none' }, '📎' + ec));
      }
      if (n.collapsed) {
        const adj = M.nodeType(n.type).zone === 'under' ? M.adjacency(p).inc : M.adjacency(p).out;
        const cnt = [...M.reachable(adj, n.id)].filter(i => hidden.has(i)).length;
        const cy = M.nodeType(n.type).zone === 'under' ? h / 2 + 12 : -h / 2 - 12;
        g.appendChild(svg('circle', { cx: 0, cy, r: 11, fill: '#fff', stroke: '#555' }));
        g.appendChild(svg('text', { x: 0, y: cy + 4, 'text-anchor': 'middle', 'font-size': 10, fill: '#333', 'pointer-events': 'none' }, '+' + cnt));
      }
      g.appendChild(svg('title', {}, M.typeLabel(n.type) + ' · ' + M.statusLabel(n.status) + ' · ' + n.confidence + '%\n' + (n.description || '')));
      ng.appendChild(g);
    }
    if (!vis.length) {
      vp.appendChild(svg('text', { x: 0, y: -40, 'text-anchor': 'middle', fill: '#666', 'font-size': 14 }, p.nodes.length ? 'All nodes are hidden by filters or collapsed branches.' : 'Empty tree. Add a "Central problem" node to start.'));
    }
  }

  // ---------- interaction ----------
  function toWorld(evt) {
    const r = st.svg.getBoundingClientRect();
    return { x: (evt.clientX - r.left - st.t.x) / st.t.k, y: (evt.clientY - r.top - st.t.y) / st.t.k, sx: evt.clientX - r.left, sy: evt.clientY - r.top };
  }

  function attachInteraction(p) {
    const s = st.svg; let drag = null; let rafPending = false;
    const pointers = new Map(); let pinch = null;
    const pinchInfo = () => { const [a, b] = [...pointers.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; };
    const redraw = () => { if (rafPending) return; rafPending = true; requestAnimationFrame(() => { rafPending = false; draw(); }); };
    s.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r0 = s.getBoundingClientRect();
      pointers.set(e.pointerId, { x: e.clientX - r0.left, y: e.clientY - r0.top });
      s.setPointerCapture(e.pointerId);
      if (pointers.size === 2) { const pi = pinchInfo(); pinch = { d0: pi.d, t0: Object.assign({}, st.t) }; if (drag && drag.kind === 'node' && drag.moved) { drag.n.manual = true; S.touch(p, null, 'layout'); } drag = null; return; }
      if (pointers.size > 2) return;
      const nodeEl = e.target.closest('[data-node]'); const relEl = e.target.closest('[data-rel]');
      const w = toWorld(e);
      if (nodeEl) { const n = M.getNode(p, nodeEl.getAttribute('data-node')); drag = { kind: 'node', n, ox: w.x - n.x, oy: w.y - n.y, moved: false, sx: w.sx, sy: w.sy }; }
      else if (relEl) drag = { kind: 'rel', id: relEl.getAttribute('data-rel'), moved: false, sx: w.sx, sy: w.sy, tx: st.t.x, ty: st.t.y };
      else drag = { kind: 'pan', sx: w.sx, sy: w.sy, tx: st.t.x, ty: st.t.y, moved: false };
    });
    s.addEventListener('pointermove', (e) => {
      if (pointers.has(e.pointerId)) { const r0 = s.getBoundingClientRect(); pointers.set(e.pointerId, { x: e.clientX - r0.left, y: e.clientY - r0.top }); }
      if (pinch && pointers.size === 2) {
        const pi = pinchInfo(); const t0 = pinch.t0;
        const k = Math.max(0.15, Math.min(3, t0.k * pi.d / pinch.d0));
        // keep the world point under the initial midpoint under the current midpoint
        const wx = (pinch.mx0 === undefined ? (pinch.mx0 = pi.mx, pinch.my0 = pi.my, pi.mx) : pinch.mx0);
        const wy = pinch.my0;
        const worldX = (wx - t0.x) / t0.k, worldY = (wy - t0.y) / t0.k;
        st.t = { k, x: pi.mx - worldX * k, y: pi.my - worldY * k }; views.set(p.id, st.t); applyTransform();
        return;
      }
      if (!drag) return; const w = toWorld(e);
      if (Math.abs(w.sx - drag.sx) + Math.abs(w.sy - drag.sy) > (e.pointerType === 'touch' ? 9 : 4)) drag.moved = true;
      if (!drag.moved) return;
      if (drag.kind === 'node' && !st.connectMode) { drag.n.x = Math.round(w.x - drag.ox); drag.n.y = Math.round(w.y - drag.oy); redraw(); }
      else if (drag.kind === 'pan' || drag.kind === 'rel') { st.t = { k: st.t.k, x: drag.tx + (w.sx - drag.sx), y: drag.ty + (w.sy - drag.sy) }; views.set(p.id, st.t); applyTransform(); }
    });
    const end = (e) => {
      pointers.delete(e.pointerId);
      if (pinch) { if (pointers.size < 2) pinch = null; return; }
      if (!drag) return; const d = drag; drag = null;
      if (d.kind === 'node') {
        if (d.moved && !st.connectMode) { d.n.manual = true; d.n.updatedAt = U.nowIso(); S.touch(p, null, 'layout'); }
        else if (!d.moved) onNodeClick(p, d.n);
      } else if (d.kind === 'rel' && !d.moved) { st.selected = { kind: 'rel', id: d.id }; draw(); renderPanel(); }
      else if (d.kind === 'pan' && !d.moved && st.selected) { st.selected = null; draw(); renderPanel(); }
    };
    s.addEventListener('pointerup', end); s.addEventListener('pointercancel', end);
    s.addEventListener('wheel', (e) => { e.preventDefault(); const w = toWorld(e); zoomBy(Math.exp(-e.deltaY * 0.0015), w.sx, w.sy); }, { passive: false });
    s.addEventListener('dblclick', (e) => {
      const nodeEl = e.target.closest('[data-node]');
      if (nodeEl) { const n = M.getNode(p, nodeEl.getAttribute('data-node')); toggleCollapse(p, n); }
    });
  }

  function onNodeClick(p, n) {
    if (st.connectMode) {
      if (!st.connectFrom) { st.connectFrom = n.id; updateHint(); draw(); return; }
      if (st.connectFrom === n.id) { st.connectFrom = null; updateHint(); draw(); return; }
      const src = st.connectFrom; st.connectFrom = null; updateHint();
      connect(p, src, n.id).then(() => { draw(); renderPanel(); });
      return;
    }
    st.selected = { kind: 'node', id: n.id };
    if (isPhone()) { // keep the tapped node visible above the bottom sheet
      const [w, h] = svgSize(); const sy = n.y * st.t.k + st.t.y;
      if (sy > h * 0.38) { st.t = { k: st.t.k, x: w / 2 - st.t.k * n.x, y: h * 0.22 - st.t.k * n.y }; views.set(p.id, st.t); }
    }
    draw(); renderPanel();
  }

  function onKey(e, p) {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement && document.activeElement.tagName)) return;
    if (document.querySelector('.modal-overlay')) return;
    if (e.key === 'Escape') { st.connectMode = false; st.connectFrom = null; st.selected = null; updateHint(); draw(); renderPanel(); document.querySelectorAll('.toolbar .btn.active').forEach(b => b.classList.remove('active')); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && st.selected) {
      e.preventDefault();
      if (st.selected.kind === 'node') deleteNode(p, st.selected.id); else deleteRel(p, st.selected.id);
    }
  }

  // ---------- mutations ----------
  async function connect(p, sourceId, targetId, fields) {
    if (M.crossesGround(p, sourceId, targetId)) {
      const prob = M.centralProblems(p)[0];
      if (!prob) { U.toast('Causes connect to effects only through the central problem. Add a "Central problem" node first.', 'error'); return null; }
      const res = M.routeViaProblem(p, Object.assign({ sourceNodeId: sourceId, targetNodeId: targetId }, fields || {}), prob.id);
      M.refreshCycleFlags(p);
      S.touch(p, 'Link routed through central problem');
      U.toast(res.created.length ? 'Routed through "' + prob.title + '" (' + res.created.length + ' link(s) added)' : 'Already connected through "' + prob.title + '"', 'success');
      st.selected = { kind: 'node', id: prob.id };
      return res.created[0] || null;
    }
    if (p.relationships.some(r => r.sourceNodeId === sourceId && r.targetNodeId === targetId)) { U.toast('This relationship already exists', 'warn'); return null; }
    if (M.wouldCreateCycle(p, sourceId, targetId)) {
      const ok = await U.confirmDialog('This relationship creates a causal cycle (A causes B causes … A). Add it anyway? It will be flagged for review.', 'Add and flag', true);
      if (!ok) return null;
    }
    const r = M.newRelationship(Object.assign({ sourceNodeId: sourceId, targetNodeId: targetId }, fields || {}));
    p.relationships.push(r);
    const c = M.refreshCycleFlags(p);
    S.touch(p, 'Relationship added: ' + M.getNode(p, sourceId).title + ' → ' + M.getNode(p, targetId).title);
    if (c) U.toast(c + ' relationship(s) in cycles – flagged for review', 'warn');
    st.selected = { kind: 'rel', id: r.id };
    return r;
  }

  function findFreeX(p, x, y) {
    let k = 0; const free = (xx) => !p.nodes.some(m => m.x !== null && Math.abs(m.x - xx) < 165 && Math.abs(m.y - y) < 60);
    while (!free(x) && k < 80) { k++; x += (k % 2 ? 1 : -1) * k * 88; }
    return x;
  }

  function addNodeAtCenter(p, type) {
    const [w, h] = svgSize();
    const cx = (w / 2 - st.t.x) / st.t.k;
    const zone = M.nodeType(type).zone;
    let y = zone === 'trunk' ? yForLevel(0) : zone === 'under' ? yForLevel(M.nodeType(type).base) : yForLevel(M.nodeType(type).base);
    const n = M.newNode({ type, title: M.typeLabel(type), x: findFreeX(p, Math.round(cx), y), y, manual: true });
    p.nodes.push(n); S.touch(p, 'Node added: ' + n.title);
    st.selected = { kind: 'node', id: n.id }; draw(); renderPanel();
    setTimeout(() => { const t = st.panel.querySelector('input[name=title]'); if (t) { t.focus(); t.select(); } }, 30);
  }

  function addRelated(p, base, direction) {
    const zone = M.nodeType(base.type).zone;
    let type, y;
    if (direction === 'cause') { type = zone === 'under' ? 'root_cause' : 'contributing_factor'; y = zone === 'under' ? base.y + 100 : yForLevel(-1); if (y <= base.y) y = base.y + 100; }
    else { type = base.type === 'intermediate_effect' || base.type === 'observable_symptom' ? 'observable_symptom' : base.type === 'central_problem' ? 'intermediate_effect' : 'central_problem'; y = zone === 'under' ? (base.y - 100 > 30 ? base.y - 100 : yForLevel(0)) : base.y - 110; }
    if (direction === 'effect' && zone === 'under') {
      const prob = M.centralProblems(p)[0];
      if (base.y - 100 < 40 && prob) { connect(p, base.id, prob.id).then(() => { draw(); renderPanel(); }); return; }
      type = 'contributing_factor'; y = Math.max(base.y - 100, 40);
    }
    const n = M.newNode({ type, title: direction === 'cause' ? 'New cause' : 'New effect', x: findFreeX(p, base.x, y), y, manual: true });
    p.nodes.push(n);
    const r = direction === 'cause' ? M.newRelationship({ sourceNodeId: n.id, targetNodeId: base.id }) : M.newRelationship({ sourceNodeId: base.id, targetNodeId: n.id });
    p.relationships.push(r);
    S.touch(p, 'Node added: ' + n.title);
    st.selected = { kind: 'node', id: n.id }; draw(); renderPanel();
    setTimeout(() => { const t = st.panel.querySelector('input[name=title]'); if (t) { t.focus(); t.select(); } }, 30);
  }

  async function deleteNode(p, id) {
    const n = M.getNode(p, id); if (!n) return;
    const rc = p.relationships.filter(r => r.sourceNodeId === id || r.targetNodeId === id).length;
    if (!await U.confirmDialog('Delete node "' + n.title + '"' + (rc ? ' and its ' + rc + ' relationship(s)' : '') + '? Linked observations are kept.', 'Delete', true)) return;
    p.nodes = p.nodes.filter(x => x.id !== id);
    M.cleanup(p); M.refreshCycleFlags(p);
    S.touch(p, 'Node deleted: ' + n.title);
    st.selected = null; draw(); renderPanel();
  }

  async function deleteRel(p, id) {
    const r = M.byId(p.relationships, id); if (!r) return;
    if (!await U.confirmDialog('Remove this relationship?', 'Remove', true)) return;
    p.relationships = p.relationships.filter(x => x.id !== id);
    M.cleanup(p); M.refreshCycleFlags(p);
    S.touch(p, 'Relationship removed');
    st.selected = null; draw(); renderPanel();
  }

  function toggleCollapse(p, n) { n.collapsed = !n.collapsed; S.touch(p, null, 'layout'); draw(); renderPanel(); }

  // ---------- evidence ----------
  function evidenceLabel(p, ref) {
    switch (ref.evidenceType) {
      case 'observation': { const o = M.byId(p.observations, ref.evidenceId); return o ? RCA.collector.obsLabel(p, o) : '(missing observation)'; }
      case 'checklistExecution': { const e = M.byId(p.checklistExecutions, ref.evidenceId); if (!e) return '(missing checklist run)'; const t = M.byId(p.checklistTemplates, e.templateId); return '☑ ' + (t ? t.name : 'Checklist') + ' · ' + U.fmtDateTime(e.executionDate) + (e.subject ? ' · ' + e.subject : ''); }
      case 'checklistAnswer': { const f = RCA.checklist.findAnswer(p, ref.evidenceId); return f ? '☑ ' + f.question.title + ': ' + RCA.checklist.answerText(f.question, f.answer.value) : '(missing answer)'; }
      case 'analysisResult': { const a = M.byId(p.analysisResults, ref.evidenceId); return a ? '∿ ' + (a.title || a.method) : '(missing analysis)'; }
      default: return '✎ ' + (ref.note || 'Note');
    }
  }

  function openEvidence(p, ref) {
    if (ref.evidenceType === 'observation') RCA.app.go('collector', { obs: ref.evidenceId });
    else if (ref.evidenceType === 'checklistExecution') RCA.app.go('checklists', { exec: ref.evidenceId });
    else if (ref.evidenceType === 'checklistAnswer') { const f = RCA.checklist.findAnswer(p, ref.evidenceId); if (f) RCA.app.go('checklists', { exec: f.execution.id }); }
    else if (ref.evidenceType === 'analysisResult') RCA.app.go('analysis', { result: ref.evidenceId });
  }

  function evidenceSection(p, targetType, targetId) {
    const refs = M.evidenceFor(p, targetType, targetId);
    const list = el('ul', { class: 'evidence-list' }, refs.length ? refs.map(ref => el('li', {},
      ref.evidenceType === 'note' ? el('span', {}, evidenceLabel(p, ref)) : el('a', { href: '#', onclick: (e) => { e.preventDefault(); openEvidence(p, ref); } }, evidenceLabel(p, ref)),
      ref.auto ? el('span', { class: 'badge', title: 'Linked automatically via checklist run' }, 'auto') : null,
      el('button', { class: 'icon-btn', title: 'Remove link', onclick: () => { p.evidenceRefs = p.evidenceRefs.filter(x => x.id !== ref.id); S.touch(p, 'Evidence link removed'); draw(); renderPanel(); } }, '×')))
      : el('li', { class: 'muted' }, 'No evidence linked yet.'));
    const kind = U.select([{ value: 'observation', label: 'Observation' }, { value: 'checklistExecution', label: 'Checklist run' }, { value: 'checklistAnswer', label: 'Checklist answer' }, { value: 'analysisResult', label: 'Analysis result' }, { value: 'note', label: 'Note / reference' }], 'observation');
    const itemHost = el('div', { class: 'grow' });
    const fill = () => {
      U.clear(itemHost);
      if (kind.value === 'note') { itemHost.appendChild(el('input', { type: 'text', placeholder: 'e.g. Maintenance report #123', name: 'evnote' })); return; }
      let opts = [];
      if (kind.value === 'observation') opts = [...p.observations].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).map(o => ({ value: o.id, label: RCA.collector.obsLabel(p, o) }));
      if (kind.value === 'checklistExecution') opts = p.checklistExecutions.map(e => { const t = M.byId(p.checklistTemplates, e.templateId); return { value: e.id, label: (t ? t.name : 'Checklist') + ' · ' + U.fmtDateTime(e.executionDate) }; });
      if (kind.value === 'checklistAnswer') for (const e of p.checklistExecutions) { const t = M.byId(p.checklistTemplates, e.templateId); for (const a of e.answers) { const q = t && t.questions.find(qq => qq.id === a.questionId); if (q) opts.push({ value: a.id, label: U.fmtDate(e.executionDate) + ' · ' + q.title + ': ' + RCA.checklist.answerText(q, a.value) }); } }
      if (kind.value === 'analysisResult') opts = p.analysisResults.map(a => ({ value: a.id, label: a.title || a.method }));
      itemHost.appendChild(opts.length ? U.select(opts.map(o => ({ value: o.value, label: U.truncate(o.label, 70) })), '', { name: 'evitem' }) : el('span', { class: 'muted small' }, 'Nothing available'));
    };
    kind.addEventListener('change', fill); fill();
    const add = el('button', {
      class: 'btn small', onclick: () => {
        if (kind.value === 'note') { const v = itemHost.querySelector('input').value.trim(); if (!v) return; p.evidenceRefs.push(M.newEvidenceRef({ targetType, targetId, evidenceType: 'note', evidenceId: '', note: v })); }
        else { const s = itemHost.querySelector('select'); if (!s) return; if (!M.addEvidence(p, targetType, targetId, kind.value, s.value)) { U.toast('Already linked', 'warn'); return; } }
        S.touch(p, 'Evidence linked'); draw(); renderPanel();
      }
    }, 'Link');
    return el('div', { class: 'panel-section' }, el('h4', {}, 'Evidence (' + refs.length + ')'), list, el('div', { class: 'row gap evidence-add' }, kind, itemHost, add));
  }

  // ---------- panel ----------
  function renderPanel() {
    const p = st.p; const host = st.panel; if (!host) return; U.clear(host);
    const sel = st.selected;
    host.classList.toggle('open', !!sel || !!st.panelOpen);
    if (sel) st.panelOpen = false;
    if (sel && sel.kind === 'node') { const n = M.getNode(p, sel.id); if (n) return nodePanel(p, n, host); }
    if (sel && sel.kind === 'rel') { const r = M.byId(p.relationships, sel.id); if (r) return relPanel(p, r, host); }
    overviewPanel(p, host);
  }

  function overviewPanel(p, host) {
    host.appendChild(el('div', { class: 'sheet-head mobile-only' }, el('span', {}, ''), el('button', { class: 'icon-btn', title: 'Close', onclick: () => { st.panelOpen = false; renderPanel(); } }, '×')));
    const cyc = p.relationships.filter(r => r.cycleFlag);
    const tv = M.trunkViolations(p);
    host.append(el('h3', {}, 'Tree overview'),
      tv.length ? el('div', { class: 'banner warn' }, tv.length + ' link(s) connect causes directly to effects. All cause → effect paths must go through the central problem. ',
        el('button', { class: 'btn small', onclick: () => { const n = M.fixTrunkViolations(p); M.refreshCycleFlags(p); S.touch(p, 'Links routed through central problem'); U.toast(n ? n + ' link(s) routed through the central problem' : 'No central problem to route through', n ? 'success' : 'error'); draw(); renderPanel(); } }, 'Route via central problem')) : null,
      el('p', { class: 'muted small' }, 'Tap a node or link to edit it. Drag nodes to move, drag the background to pan, pinch or mouse-wheel to zoom, double-tap a node to collapse/expand its branch. Use “Connect” to draw a cause → effect link.'),
      cyc.length ? el('div', { class: 'banner warn' }, cyc.length + ' relationship(s) form a cycle and need review:',
        el('ul', {}, cyc.map(r => el('li', {}, el('a', { href: '#', onclick: (e) => { e.preventDefault(); st.selected = { kind: 'rel', id: r.id }; draw(); renderPanel(); } }, (M.getNode(p, r.sourceNodeId) || {}).title + ' → ' + (M.getNode(p, r.targetNodeId) || {}).title))))) : null,
      el('h4', {}, 'Legend'),
      el('ul', { class: 'legend' }, M.NODE_TYPES.map(t => el('li', {}, el('span', { class: 'swatch', style: { background: SHAPE[t.id].fill } }), t.label)),
        el('li', {}, el('span', { class: 'swatch line solid' }), 'Confirmed (solid, ✓)'),
        el('li', {}, el('span', { class: 'swatch line dashed' }), 'Hypothesis (dashed)'),
        el('li', {}, el('span', { class: 'swatch line faded' }), 'Rejected (faded, struck)'),
        el('li', {}, el('span', { class: 'swatch line red' }), 'Relationship in a cycle')),
      el('h4', {}, 'All nodes (' + p.nodes.length + ')'),
      el('ul', { class: 'plain-list small' }, M.NODE_TYPES.map(t => p.nodes.filter(n => n.type === t.id).map(n => el('li', {},
        el('a', { href: '#', onclick: (e) => { e.preventDefault(); st.selected = { kind: 'node', id: n.id }; centerOn(n); draw(); renderPanel(); } }, n.title),
        el('span', { class: 'muted' }, ' · ' + t.label + ' · ' + M.statusLabel(n.status)))))));
  }

  function nodePanel(p, n, host) {
    const save = U.debounce(() => { n.updatedAt = U.nowIso(); S.touch(p, null); }, 500);
    const upd = (k, v) => { n[k] = v; draw(); save(); };
    const title = el('input', { type: 'text', name: 'title', value: n.title });
    title.addEventListener('input', () => upd('title', title.value));
    title.addEventListener('change', () => S.touch(p, 'Node edited: ' + n.title));
    const type = U.select(M.NODE_TYPES.map(t => ({ value: t.id, label: t.label })), n.type);
    type.addEventListener('change', () => { upd('type', type.value); if (M.trunkViolations(p).length) { U.toast('This type change makes a cause link directly to an effect – see “Route via central problem” in the overview.', 'warn'); } });
    const status = U.select(M.STATUSES.map(s => ({ value: s.id, label: s.label })), n.status);
    status.addEventListener('change', () => { upd('status', status.value); S.touch(p, 'Status of "' + n.title + '" → ' + M.statusLabel(status.value)); });
    const confOut = el('span', { class: 'conf-out' }, n.confidence + '%');
    const conf = el('input', { type: 'range', min: 0, max: 100, step: 5, value: n.confidence });
    conf.addEventListener('input', () => { confOut.textContent = conf.value + '%'; upd('confidence', Number(conf.value)); });
    const desc = el('textarea', { rows: 3, value: n.description }); desc.addEventListener('input', () => upd('description', desc.value));
    const notes = el('textarea', { rows: 3, value: n.notes }); notes.addEventListener('input', () => upd('notes', notes.value));

    const incoming = p.relationships.filter(r => r.targetNodeId === n.id);
    const outgoing = p.relationships.filter(r => r.sourceNodeId === n.id);
    const relItem = (r, otherId, arrow) => el('li', {}, el('a', { href: '#', onclick: (e) => { e.preventDefault(); st.selected = { kind: 'rel', id: r.id }; draw(); renderPanel(); } },
      arrow + ' ' + ((M.getNode(p, otherId) || {}).title || '?')), el('span', { class: 'muted' }, ' ' + r.confidence + '%'), r.cycleFlag ? el('span', { class: 'badge danger' }, 'cycle') : null);
    const others = p.nodes.filter(x => x.id !== n.id).map(x => ({ value: x.id, label: U.truncate(x.title, 40) + ' (' + M.typeLabel(x.type) + ')' }));
    const linkSel = others.length ? U.select(others, '') : null;

    host.append(
      el('div', { class: 'row between' }, el('h3', {}, 'Node'), el('button', { class: 'icon-btn', title: 'Close', onclick: () => { st.selected = null; draw(); renderPanel(); } }, '×')),
      el('div', { class: 'form' }, U.field('Title', title), el('div', { class: 'row gap' }, U.field('Type', type), U.field('Status', status)),
        U.field('Confidence ', el('div', { class: 'row gap' }, conf, confOut)), U.field('Description', desc), U.field('Notes', notes)),
      el('div', { class: 'row gap wrap' },
        el('button', { class: 'btn small', onclick: () => addRelated(p, n, 'cause') }, '+ Add cause ▼'),
        el('button', { class: 'btn small', onclick: () => addRelated(p, n, 'effect') }, '+ Add effect ▲'),
        el('button', { class: 'btn small', onclick: () => toggleCollapse(p, n) }, n.collapsed ? 'Expand branch' : 'Collapse branch'),
        el('button', { class: 'btn small danger', onclick: () => deleteNode(p, n.id) }, 'Delete')),
      el('div', { class: 'panel-section' }, el('h4', {}, 'Caused by (' + incoming.length + ')'), el('ul', { class: 'plain-list' }, incoming.map(r => relItem(r, r.sourceNodeId, '◀'))),
        el('h4', {}, 'Leads to (' + outgoing.length + ')'), el('ul', { class: 'plain-list' }, outgoing.map(r => relItem(r, r.targetNodeId, '▶'))),
        linkSel ? el('div', { class: 'row gap' }, linkSel,
          el('button', { class: 'btn small', title: 'Selected node causes this node', onclick: () => connect(p, linkSel.value, n.id).then(r => { if (r) st.selected = { kind: 'node', id: n.id }; draw(); renderPanel(); }) }, 'is cause'),
          el('button', { class: 'btn small', title: 'This node causes selected node', onclick: () => connect(p, n.id, linkSel.value).then(r => { if (r) st.selected = { kind: 'node', id: n.id }; draw(); renderPanel(); }) }, 'is effect')) : null),
      evidenceSection(p, 'node', n.id),
      el('div', { class: 'muted small' }, 'ID ' + n.id + ' · origin ' + n.origin + ' · created ' + U.fmtDateTime(n.createdAt) + ' · modified ' + U.fmtDateTime(n.updatedAt)));
  }

  function relPanel(p, r, host) {
    const s = M.getNode(p, r.sourceNodeId), t = M.getNode(p, r.targetNodeId);
    const save = U.debounce(() => { r.updatedAt = U.nowIso(); S.touch(p, null); }, 500);
    const desc = el('textarea', { rows: 3, value: r.description }); desc.addEventListener('input', () => { r.description = desc.value; save(); });
    const confOut = el('span', { class: 'conf-out' }, r.confidence + '%');
    const conf = el('input', { type: 'range', min: 0, max: 100, step: 5, value: r.confidence });
    conf.addEventListener('input', () => { confOut.textContent = conf.value + '%'; r.confidence = Number(conf.value); draw(); save(); });
    const go = (id) => el('a', { href: '#', onclick: (e) => { e.preventDefault(); st.selected = { kind: 'node', id }; draw(); renderPanel(); } }, (M.getNode(p, id) || {}).title || '?');
    host.append(
      el('div', { class: 'row between' }, el('h3', {}, 'Relationship'), el('button', { class: 'icon-btn', title: 'Close', onclick: () => { st.selected = null; draw(); renderPanel(); } }, '×')),
      el('p', {}, go(s.id), ' → ', go(t.id)),
      r.cycleFlag ? el('div', { class: 'banner warn' }, 'This relationship is part of a causal cycle. Review whether the direction is correct or remove a link.') : null,
      el('div', { class: 'form' }, U.field('Description', desc), U.field('Confidence', el('div', { class: 'row gap' }, conf, confOut))),
      el('div', { class: 'row gap' },
        el('button', {
          class: 'btn small', onclick: () => {
            const x = r.sourceNodeId; r.sourceNodeId = r.targetNodeId; r.targetNodeId = x; M.refreshCycleFlags(p); S.touch(p, 'Relationship reversed'); draw(); renderPanel();
          }
        }, 'Reverse direction'),
        el('button', { class: 'btn small danger', onclick: () => deleteRel(p, r.id) }, 'Remove')),
      evidenceSection(p, 'relationship', r.id),
      el('div', { class: 'muted small' }, 'ID ' + r.id + ' · origin ' + r.origin));
  }

  function exportSvg() {
    const clone = st.svg.cloneNode(true);
    const vis = visibleNodes(st.p);
    let x0 = -300, x1 = 300, y0 = -200, y1 = 200;
    for (const n of vis) { x0 = Math.min(x0, n.x - 120); x1 = Math.max(x1, n.x + 120); y0 = Math.min(y0, n.y - 60); y1 = Math.max(y1, n.y + 60); }
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('viewBox', `${x0} ${y0} ${x1 - x0} ${y1 - y0}`);
    clone.setAttribute('width', x1 - x0); clone.setAttribute('height', y1 - y0);
    clone.querySelector('g').setAttribute('transform', '');
    U.download('rca_tree_' + U.safeFileName(st.p.name) + '.svg', new XMLSerializer().serializeToString(clone), 'image/svg+xml');
  }

  RCA.views.tree = { render, leave };
  return { autoLayout, computeLevels, evidenceLabel, openEvidence, connect };
})();
