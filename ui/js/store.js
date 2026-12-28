// A small persistent store for things too big for local storage. Without IndexedDB it simply forgets.
let opening;
const db = () => (opening ??= new Promise((resolve, reject) => {
  const r = indexedDB.open('rusty', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
}));
async function run(mode, work) {
  if (!globalThis.indexedDB) return undefined;
  try {
    const t = (await db()).transaction('kv', mode);
    const r = work(t.objectStore('kv'));
    return await new Promise((resolve, reject) => {
      t.oncomplete = () => resolve(r?.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  } catch (e) { console.warn('store', e); return undefined; }
}
export const get = (key) => run('readonly', (s) => s.get(key));
export const put = (key, value) => run('readwrite', (s) => s.put(value, key));
export const del = (key) => run('readwrite', (s) => s.delete(key));
/** Everything whose key starts with `prefix`. */
export const list = (prefix) => run('readonly', (s) => s.getAll(IDBKeyRange.bound(prefix, prefix + '\uffff'))).then((r) => r ?? []);
export const clear = (prefix) => run('readwrite', (s) => s.delete(IDBKeyRange.bound(prefix, prefix + '\uffff')));
