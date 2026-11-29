/* RCA Workbench – database.js
 * IndexedDB persistence. Stores: projects (keyPath id), settings (keyPath key).
 * Falls back to an in-memory store (with a warning) if IndexedDB is unavailable.
 */
'use strict';

RCA.db = (function () {
  const DB_NAME = 'rca-workbench';
  const DB_VERSION = 1;
  let dbp = null;
  let memory = null; // fallback

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve) => {
      if (!('indexedDB' in window)) { memory = { projects: new Map(), settings: new Map() }; return resolve(null); }
      let req;
      try { req = indexedDB.open(DB_NAME, DB_VERSION); }
      catch (e) { memory = { projects: new Map(), settings: new Map() }; return resolve(null); }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { memory = { projects: new Map(), settings: new Map() }; resolve(null); };
    });
    return dbp;
  }

  function tx(store, mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      if (!db) {
        const m = memory[store];
        try { resolve(fn(null, m)); } catch (e) { reject(e); }
        return;
      }
      const t = db.transaction(store, mode);
      const s = t.objectStore(store);
      let result;
      const r = fn(s, null);
      if (r && 'onsuccess' in r) r.onsuccess = () => { result = r.result; };
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Transaction aborted'));
    }));
  }

  const clone = (o) => RCA.util.clone(o);

  return {
    open,
    isPersistent: () => open().then(db => !!db),
    getAllProjects: () => tx('projects', 'readonly', (s, m) => s ? s.getAll() : [...m.values()].map(clone)),
    getProject: (id) => tx('projects', 'readonly', (s, m) => s ? s.get(id) : clone(m.get(id))),
    putProject: (p) => tx('projects', 'readwrite', (s, m) => s ? s.put(p) : m.set(p.id, clone(p))),
    deleteProject: (id) => tx('projects', 'readwrite', (s, m) => s ? s.delete(id) : m.delete(id)),
    getSetting: (key) => tx('settings', 'readonly', (s, m) => s ? s.get(key) : m.get(key)).then(r => r ? r.value : undefined),
    setSetting: (key, value) => tx('settings', 'readwrite', (s, m) => s ? s.put({ key, value }) : m.set(key, { key, value })),
    getAllSettings: () => tx('settings', 'readonly', (s, m) => s ? s.getAll() : [...m.values()])
  };
})();
