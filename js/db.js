// Haven — IndexedDB wrapper.
// Every object store other than `meta` holds only opaque encrypted blobs:
// { id, payload: { iv, data } }. `meta` holds the (non-secret) salt and an
// encrypted verifier used to confirm the passphrase on unlock — never the
// passphrase or the key itself.
const Haven_DB = (() => {
  const STORES = ['meta', 'accounts', 'transactions', 'categories', 'budgets', 'goals', 'merchantMap'];
  let idb = null;

  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('haven-db', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        STORES.forEach(store => {
          if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
        });
      };
      req.onsuccess = () => { idb = req.result; resolve(idb); };
      req.onerror = () => reject(req.error);
    });
  }

  function store(name, mode = 'readonly') {
    return idb.transaction(name, mode).objectStore(name);
  }

  function getAll(name) {
    return new Promise((resolve, reject) => {
      const req = store(name).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  function get(name, id) {
    return new Promise((resolve, reject) => {
      const req = store(name).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  function put(name, record) {
    return new Promise((resolve, reject) => {
      const req = store(name, 'readwrite').put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function remove(name, id) {
    return new Promise((resolve, reject) => {
      const req = store(name, 'readwrite').delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  function clearAll() {
    return new Promise((resolve, reject) => {
      const t = idb.transaction(STORES, 'readwrite');
      STORES.forEach(s => t.objectStore(s).clear());
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }

  function hasAnyData() {
    return getAll('meta').then(rows => rows.length > 0);
  }

  return { STORES, open, getAll, get, put, remove, clearAll, hasAnyData };
})();
