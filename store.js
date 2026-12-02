// Mémoire de l'app : chaque lieu est enregistré deux fois sur le téléphone (localStorage + IndexedDB),
// relu pour vérification, et une copie datée est gardée chaque jour (70 jours) pour pouvoir récupérer.

export const STORAGE_KEY = 'pointage:v2';
const LEGACY_KEY = 'pointage:v1';
const DB_NAME = 'pointage';
const DB_STORE = 'kv';
const KEEP_DAYS = 70;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// --- Fonctions pures (testées) --------------------------------------------------

export function pickNewest(...candidates) {
  return candidates
    .filter((c) => c && typeof c === 'object' && c.places && typeof c.places === 'object')
    .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))[0] ?? null;
}

export function cleanPlaces(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [date, value] of Object.entries(raw)) {
    if (!DATE_RE.test(date) || typeof value !== 'string') continue;
    const v = value.trim().replace(/\s+/g, ' ').slice(0, 60);
    if (v) out[date] = v;
  }
  return out;
}

export function makeBackup(state, now = new Date()) {
  return JSON.stringify({
    app: 'pointage-sicp',
    version: 2,
    exportedAt: now.toISOString(),
    name: state.name ?? '',
    places: state.places ?? {},
  }, null, 2);
}

export function readBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Ce fichier n’est pas une sauvegarde Pointage.');
  }
  if (!data || data.app !== 'pointage-sicp' || typeof data.places !== 'object') {
    throw new Error('Ce fichier n’est pas une sauvegarde Pointage.');
  }
  return { name: typeof data.name === 'string' ? data.name : '', places: cleanPlaces(data.places) };
}

export function snapshotsToDrop(keys, todayISO, keepDays = KEEP_DAYS) {
  const limit = new Date(`${todayISO}T12:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() - keepDays);
  const cut = limit.toISOString().slice(0, 10);
  return keys.filter((k) => typeof k === 'string' && k.startsWith('snap:') && k.slice(5) < cut);
}

// --- IndexedDB ------------------------------------------------------------------

let dbPromise = null;

function openDB() {
  return new Promise((resolve) => {
    try {
      if (!('indexedDB' in globalThis)) return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function withStore(mode, fn) {
  dbPromise ??= openDB();
  const db = await dbPromise;
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(DB_STORE, mode);
      const req = fn(tx.objectStore(DB_STORE));
      tx.oncomplete = () => resolve(req ? req.result ?? true : true);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const idbGet = (key) => withStore('readonly', (s) => s.get(key));
const idbPut = (key, value) => withStore('readwrite', (s) => s.put(value, key));
const idbKeys = () => withStore('readonly', (s) => s.getAllKeys());
const idbDelete = (key) => withStore('readwrite', (s) => s.delete(key));

function readLocal(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// --- API de l'app ---------------------------------------------------------------

// Relit la copie la plus récente. Si tout est vide mais qu'une copie du jour existe, on la reprend.
export async function loadSaved() {
  const local = readLocal(STORAGE_KEY);
  const fromDb = await idbGet('state');
  let best = pickNewest(local, fromDb);
  if (!best || Object.keys(best.places).length === 0) {
    const keys = ((await idbKeys()) ?? []).filter((k) => String(k).startsWith('snap:')).sort();
    const lastKey = keys.at(-1);
    const snap = lastKey ? await idbGet(lastKey) : null;
    if (snap?.places && Object.keys(snap.places).length) best = { ...(best ?? {}), places: snap.places, savedAt: snap.savedAt, restored: true };
  }
  const legacy = readLocal(LEGACY_KEY);
  if (legacy && typeof legacy === 'object') {
    best = { ...(best ?? {}), places: { ...cleanPlaces(legacy), ...(best?.places ?? {}) } };
  }
  // Réparation : si l'une des deux copies manque ou est plus ancienne, on la réécrit.
  if (best && !best.restored) {
    const stamp = best.savedAt ?? 0;
    try {
      if ((local?.savedAt ?? -1) < stamp || !local) localStorage.setItem(STORAGE_KEY, JSON.stringify(best));
    } catch {
      // stockage local indisponible
    }
    if ((fromDb?.savedAt ?? -1) < stamp || !fromDb) await idbPut('state', best);
  }
  return best;
}

// Enregistre partout, relit pour vérifier, et garde la copie du jour.
export async function persist(state) {
  const savedAt = Date.now();
  const record = { ...state, savedAt };
  let local = false;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    local = readLocal(STORAGE_KEY)?.savedAt === savedAt;
  } catch {
    local = false;
  }
  const db = (await idbPut('state', record)) !== null && (await idbGet('state'))?.savedAt === savedAt;
  const today = todayISO();
  await idbPut(`snap:${today}`, { savedAt, places: record.places });
  const keys = (await idbKeys()) ?? [];
  for (const key of snapshotsToDrop(keys, today)) await idbDelete(key);
  return { savedAt, local, db, ok: local || db, count: Object.keys(record.places).length };
}

// Demande au navigateur de ne jamais effacer ces données pour gagner de la place.
export async function askPersistentStorage() {
  try {
    if (await navigator.storage?.persisted?.()) return true;
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}
