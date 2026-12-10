// The take library's storage: IndexedDB in this browser. Three object stores keyed by take id:
// metas (the small summary the library lists), docs (the full take with every frame) and videos
// (an imported take's source video, as a Blob).
const NAME = "mocap-studio";
const VERSION = 1;
export const STORES = ["metas", "docs", "videos"] as const;
export type StoreName = (typeof STORES)[number];

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, VERSION);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opening = null; reject(req.error); };
    req.onblocked = () => reject(new Error("The take library is open in an older tab; close it and reload."));
  }));
}

const done = <T>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export async function get<T>(store: StoreName, key: string): Promise<T | undefined> {
  const db = await open();
  return done(db.transaction(store).objectStore(store).get(key));
}

export async function all<T>(store: StoreName): Promise<T[]> {
  const db = await open();
  return done(db.transaction(store).objectStore(store).getAll());
}

/** Writes and deletes across stores in one transaction, so a take is never half-saved. */
export async function write(puts: [StoreName, string, unknown][], deletes: [StoreName, string][] = []) {
  const db = await open();
  const names = [...new Set([...puts.map(p => p[0]), ...deletes.map(d => d[0])])];
  const tx = db.transaction(names, "readwrite");
  for (const [store, key, value] of puts) tx.objectStore(store).put(value, key);
  for (const [store, key] of deletes) tx.objectStore(store).delete(key);
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("storage write aborted (is the disk full?)"));
  });
}

/** Asks the browser not to evict the library under storage pressure. */
export async function persist() {
  try { return (await navigator.storage?.persist?.()) ?? false; } catch { return false; }
}

export async function usage() {
  try { return await navigator.storage?.estimate?.(); } catch { return undefined; }
}
