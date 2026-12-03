/* RCA Workbench – utilities.js
 * Shared helpers: IDs, dates, safe DOM building, modals, toasts, files.
 * All user text is rendered via textContent (never innerHTML) to avoid script injection.
 */
'use strict';
window.RCA = window.RCA || {};
RCA.views = RCA.views || {};
RCA.APP_VERSION = 'v05';

// Make Element.append ignore null/undefined/false (used for optional UI parts) and flatten arrays.
(function () {
  const nativeAppend = Element.prototype.append;
  Element.prototype.append = function (...nodes) {
    return nativeAppend.apply(this, nodes.flat(Infinity).filter(n => n !== null && n !== undefined && n !== false));
  };
})();

/** Theme: 'auto' | 'light' | 'dark' (stored per device). Sets <html data-theme>. */
RCA.theme = (function () {
  const KEY = 'rca.theme';
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  function get() { try { return localStorage.getItem(KEY) || 'auto'; } catch (e) { return 'auto'; } }
  function resolved() { const m = get(); return m === 'auto' ? (mq && mq.matches ? 'dark' : 'light') : m; }
  function isDark() { return resolved() === 'dark'; }
  function apply() {
    const dark = isDark();
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    const meta = document.querySelector('meta[name=theme-color]'); if (meta) meta.setAttribute('content', dark ? '#141a12' : '#24301f');
    if (window.Chart) { Chart.defaults.color = dark ? '#c9cfc4' : '#555'; Chart.defaults.borderColor = dark ? 'rgba(255,255,255,.12)' : 'rgba(0,0,0,.1)'; }
  }
  function set(m) { try { localStorage.setItem(KEY, m); } catch (e) { /* ignore */ } apply(); if (RCA.app && RCA.app.render) RCA.app.render(); }
  if (mq && mq.addEventListener) mq.addEventListener('change', () => { if (get() === 'auto') { apply(); if (RCA.app && RCA.app.render) RCA.app.render(); } });
  apply();
  return { get, set, apply, isDark };
})();

/** True on phone-sized screens (matches the CSS phone breakpoint). */
RCA.isPhone = () => window.matchMedia ? window.matchMedia('(max-width: 820px)').matches : false;

RCA.util = (function () {
  function uid(prefix) {
    const rnd = Math.random().toString(36).slice(2, 8);
    const t = Date.now().toString(36).slice(-5);
    return (prefix || 'id') + '-' + t + rnd;
  }

  function nowIso() { return new Date().toISOString(); }

  function pad(n) { return String(n).padStart(2, '0'); }

  /** Local calendar day key YYYY-MM-DD for an ISO timestamp or Date. */
  function dayKey(v) {
    const d = v instanceof Date ? v : new Date(v);
    if (isNaN(d)) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function dayKeyToDate(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }

  function addDays(k, n) { const d = dayKeyToDate(k); d.setDate(d.getDate() + n); return dayKey(d); }

  function daysBetween(a, b) { return Math.round((dayKeyToDate(b) - dayKeyToDate(a)) / 86400000); }

  /** Value for <input type="datetime-local"> from ISO. */
  function toLocalInput(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (isNaN(d)) return '';
    return dayKey(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fromLocalInput(v) {
    if (!v) return nowIso();
    const d = new Date(v);
    return isNaN(d) ? nowIso() : d.toISOString();
  }

  function fmtDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return String(iso);
    return dayKey(d) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fmtDate(iso) { return iso ? dayKey(iso) : ''; }

  function fmtNum(v, digits) {
    if (v === null || v === undefined || Number.isNaN(v)) return '–';
    if (typeof v !== 'number') return String(v);
    const d = digits === undefined ? 3 : digits;
    return Math.abs(v) >= 1000 ? v.toFixed(0) : Number(v.toFixed(d)).toString();
  }

  function fmtP(p) {
    if (p === null || p === undefined || Number.isNaN(p)) return '–';
    return p < 0.001 ? '< 0.001' : p.toFixed(3);
  }

  /** "p < 0.001" or "p = 0.123" */
  function pText(p) {
    if (p === null || p === undefined || Number.isNaN(p)) return 'p = –';
    return p < 0.001 ? 'p < 0.001' : 'p = ' + p.toFixed(3);
  }

  function clone(o) {
    if (typeof structuredClone === 'function') return structuredClone(o);
    return JSON.parse(JSON.stringify(o));
  }

  function debounce(fn, ms) {
    let t;
    return function (...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), ms); };
  }

  /**
   * Safe element builder. el('div', {class:'x', onclick: fn}, 'text', childNode, [more])
   * Strings become text nodes. Attribute values are set with setAttribute (no HTML parsing).
   */
  function el(tag, attrs, ...children) {
    const ns = tag.startsWith('svg:') ? 'http://www.w3.org/2000/svg' : null;
    const node = ns ? document.createElementNS(ns, tag.slice(4)) : document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (k === 'text') node.textContent = v;
        else if (k === 'value' && !ns) node.value = v;
        else if (k === 'checked' && !ns) node.checked = !!v;
        else if (k === 'selected' && !ns) node.selected = !!v;
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    appendChildren(node, children);
    return node;
  }

  function appendChildren(node, children) {
    for (const c of children) {
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) appendChildren(node, c);
      else if (c instanceof Node) node.appendChild(c);
      else node.appendChild(document.createTextNode(String(c)));
    }
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

  function svg(tag, attrs, ...children) { return el('svg:' + tag, attrs, ...children); }

  /** Build a <select>. options: [{value,label}] or strings. */
  function select(options, value, attrs) {
    const s = el('select', attrs || {});
    for (const o of options) {
      const opt = typeof o === 'string' ? { value: o, label: o } : o;
      s.appendChild(el('option', { value: opt.value, selected: String(opt.value) === String(value) }, opt.label));
    }
    return s;
  }

  function field(label, input, hint) {
    return el('label', { class: 'field' }, el('span', { class: 'field-label' }, label), input,
      hint ? el('span', { class: 'field-hint' }, hint) : null);
  }

  // ---------- toasts ----------
  function toast(msg, type) {
    let host = document.getElementById('toasts');
    if (!host) { host = el('div', { id: 'toasts' }); document.body.appendChild(host); }
    const t = el('div', { class: 'toast ' + (type || 'info') }, msg);
    host.appendChild(t);
    setTimeout(() => t.classList.add('fade'), 3200);
    setTimeout(() => t.remove(), 3800);
  }

  // ---------- modal ----------
  /**
   * modal({title, body: Node, buttons:[{label, kind, onClick}] , wide})
   * onClick returning false keeps the modal open. Returns {close, root}.
   */
  function modal(opts) {
    const overlay = el('div', { class: 'modal-overlay' });
    const box = el('div', { class: 'modal' + (opts.wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' });
    const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); if (opts.onClose) opts.onClose(); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    box.appendChild(el('div', { class: 'modal-head' }, el('h3', { text: opts.title || '' }),
      el('button', { class: 'icon-btn', title: 'Close', onclick: close }, '×')));
    box.appendChild(el('div', { class: 'modal-body' }, opts.body || null));
    const foot = el('div', { class: 'modal-foot' });
    for (const b of (opts.buttons || [])) {
      foot.appendChild(el('button', {
        class: 'btn ' + (b.kind || ''),
        onclick: async () => { const r = b.onClick ? await b.onClick() : undefined; if (r !== false) close(); }
      }, b.label));
    }
    box.appendChild(foot);
    overlay.appendChild(box);
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay && !opts.sticky) close(); });
    document.body.appendChild(overlay);
    const first = box.querySelector('input, textarea, select');
    if (first) setTimeout(() => first.focus(), 30);
    return { close, root: box };
  }

  function confirmDialog(message, okLabel, danger) {
    return new Promise((resolve) => {
      let answered = false;
      modal({
        title: 'Please confirm',
        body: el('p', { text: message }),
        onClose: () => { if (!answered) resolve(false); },
        buttons: [
          { label: 'Cancel', onClick: () => { answered = true; resolve(false); } },
          { label: okLabel || 'OK', kind: danger ? 'danger' : 'primary', onClick: () => { answered = true; resolve(true); } }
        ]
      });
    });
  }

  function promptDialog(title, label, initial) {
    return new Promise((resolve) => {
      const inp = el('input', { type: 'text', value: initial || '' });
      let answered = false;
      const m = modal({
        title, body: field(label, inp),
        onClose: () => { if (!answered) resolve(null); },
        buttons: [
          { label: 'Cancel', onClick: () => { answered = true; resolve(null); } },
          { label: 'OK', kind: 'primary', onClick: () => { answered = true; resolve(inp.value.trim()); } }
        ]
      });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { answered = true; resolve(inp.value.trim()); m.close(); } });
    });
  }

  // ---------- files ----------
  function download(filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime || 'application/octet-stream' });
    const a = el('a', { href: URL.createObjectURL(blob), download: filename });
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function pickFile(accept) {
    return new Promise((resolve) => {
      const inp = el('input', { type: 'file', accept: accept || '' });
      inp.addEventListener('change', () => {
        const f = inp.files && inp.files[0];
        if (!f) return resolve(null);
        const r = new FileReader();
        r.onload = () => resolve({ name: f.name, text: String(r.result) });
        r.onerror = () => resolve(null);
        r.readAsText(f);
      });
      inp.click();
    });
  }

  function csvCell(v) {
    if (v === null || v === undefined) return '';
    const s = Array.isArray(v) ? v.join('; ') : String(v);
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(rows) { return rows.map(r => r.map(csvCell).join(',')).join('\n'); }

  function safeFileName(s) { return String(s || 'project').replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'project'; }

  function splitList(s) { return String(s || '').split(',').map(x => x.trim()).filter(Boolean); }

  function truncate(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; }
    catch (e) {
      const ta = el('textarea', { value: text, style: { position: 'fixed', left: '-9999px' } });
      document.body.appendChild(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove(); return ok;
    }
  }

  return {
    uid, nowIso, dayKey, dayKeyToDate, addDays, daysBetween, toLocalInput, fromLocalInput,
    fmtDateTime, fmtDate, fmtNum, fmtP, pText, clone, debounce, el, svg, clear, select, field,
    toast, modal, confirmDialog, promptDialog, download, pickFile, toCsv, safeFileName,
    splitList, truncate, copyText
  };
})();
