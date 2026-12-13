// Kleiner IndexedDB-Wrapper. Alle Daten bleiben auf dem Gerät.
// Stores:  items (keyPath "id")  und  meta (Schlüssel/Wert, z. B. Einstellungen)

const DB_NAME = 'notvorrat';
const DB_VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
  });
  return dbPromise;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaktion abgebrochen'));
  });
}

function result(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllItems() {
  const db = await open();
  return result(db.transaction('items').objectStore('items').getAll());
}

export async function getItem(id) {
  const db = await open();
  return result(db.transaction('items').objectStore('items').get(id));
}

export async function putItem(item) {
  const db = await open();
  const tx = db.transaction('items', 'readwrite');
  tx.objectStore('items').put(item);
  await done(tx);
  return item;
}

export async function putItems(items) {
  const db = await open();
  const tx = db.transaction('items', 'readwrite');
  const store = tx.objectStore('items');
  for (const it of items) store.put(it);
  await done(tx);
}

export async function deleteItem(id) {
  const db = await open();
  const tx = db.transaction('items', 'readwrite');
  tx.objectStore('items').delete(id);
  await done(tx);
}

export async function getMeta(key, fallback = undefined) {
  const db = await open();
  const v = await result(db.transaction('meta').objectStore('meta').get(key));
  return v === undefined ? fallback : v;
}

export async function setMeta(key, value) {
  const db = await open();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put(value, key);
  await done(tx);
}

/** Ersetzt alle Daten atomar (für die Wiederherstellung einer Sicherung). */
export async function replaceAll(items, meta) {
  const db = await open();
  const tx = db.transaction(['items', 'meta'], 'readwrite');
  const is = tx.objectStore('items');
  const ms = tx.objectStore('meta');
  is.clear();
  for (const it of items) is.put(it);
  for (const [k, v] of Object.entries(meta)) ms.put(v, k);
  await done(tx);
}

/** Bittet den Browser, die Daten nicht automatisch zu löschen. */
export async function requestPersistence() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch { /* egal */ }
  return false;
}

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
