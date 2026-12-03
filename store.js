// Mémoire de l'app : chaque lieu est enregistré deux fois sur le téléphone (localStorage + IndexedDB),
// relu pour vérification, et une copie datée est prise chaque jour (gardée 70 jours) pour pouvoir récupérer.

export const STORAGE_KEY = 'pointage:v2';
const LEGACY_KEY = 'pointage:v1';
const DB_NAME = 'pointage';
const DB_STORE = 'kv';
const KEEP_DAYS = 70;
const DB_TIMEOUT = 1500; // au-delà, on continue avec localStorage seul plutôt que de bloquer l'app
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// --- Fonctions pures (testées) --------------------------------------------------

const isSaved = (c) => c && typeof c === 'object' && c.places && typeof c.places === 'object';

export function pickNewest(...candidates) {
  return candidates.filter(isSaved).sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))[0] ?? null;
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

// Fusion jour par jour : un lieu présent dans une seule copie est gardé ; en cas de conflit, la plus récente gagne.
export function mergeSaved(...candidates) {
  const valid = candidates.filter(isSaved).sort((a, b) => (a.savedAt ?? 0) - (b.savedAt ?? 0));
  if (!valid.length) return null;
  const newest = valid.at(-1);
  const places = {};
  for (const c of valid) Object.assign(places, cleanPlaces(c.places));
  const { restored, ...rest } = newest;
  return { ...rest, places };
}

// Import d'une copie : on ajoute les jours absents ; un jour déjà noté sur le téléphone n'est pas remplacé.
export function mergeImport(current, incoming) {
  const places = { ...current };
  let added = 0;
  let kept = 0;
  for (const [date, value] of Object.entries(cleanPlaces(incoming))) {
    if (!places[date]) {
      places[date] = value;
      added++;
    } else if (places[date] !== value) {
      kept++;
    }
  }
  return { places, added, kept };
}

export function missingFrom(current, snapshot) {
  return Object.keys(cleanPlaces(snapshot)).filter((d) => !current[d]).sort();
}

// Jours présents dans au moins une copie datée mais absents maintenant ; valeur prise dans la copie la plus récente.
// `snaps` est trié de la plus récente à la plus ancienne.
export function findRecoverable(current, snaps) {
  const places = {};
  for (const snap of snaps) {
    for (const [d, v] of Object.entries(cleanPlaces(snap.places))) {
      if (!current[d] && !places[d]) places[d] = v;
    }
  }
  const days = Object.keys(places).sort();
  return { days, places };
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

// --- IndexedDB, avec délais et reconnexion ------------------------------------------

let dbPromise = null;

function openDB() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (db) => {
      if (done) {
        db?.close?.();
        return;
      }
      done = true;
      resolve(db);
    };
    setTimeout(() => finish(null), DB_TIMEOUT);
    try {
      if (!('indexedDB' in globalThis)) return finish(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => { dbPromise = null; };
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        finish(db);
      };
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

async function getDB() {
  dbPromise ??= openDB();
  const db = await dbPromise;
  if (!db) dbPromise = null; // on retentera au prochain appel
  return db;
}

// Résout { value } en cas de succès, null en cas d'échec (jamais d'exception, jamais d'attente infinie).
async function withStore(mode, fn, retry = true) {
  const db = await getDB();
  if (!db) return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (v) => {
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    const timer = setTimeout(() => finish(null), DB_TIMEOUT * 2);
    try {
      const tx = db.transaction(DB_STORE, mode);
      const req = fn(tx.objectStore(DB_STORE));
      tx.oncomplete = () => {
        clearTimeout(timer);
        finish({ value: req?.result });
      };
      tx.onerror = () => {
        clearTimeout(timer);
        finish(null);
      };
      tx.onabort = tx.onerror;
    } catch {
      clearTimeout(timer);
      dbPromise = null; // connexion coupée par iOS : on rouvre une fois
      if (retry) withStore(mode, fn, false).then(finish);
      else finish(null);
    }
  });
}

const idbGet = async (key) => (await withStore('readonly', (s) => s.get(key)))?.value ?? null;
const idbPut = async (key, value) => (await withStore('readwrite', (s) => s.put(value, key))) !== null;
const idbKeys = async () => (await withStore('readonly', (s) => s.getAllKeys()))?.value ?? [];
const idbDelete = async (key) => (await withStore('readwrite', (s) => s.delete(key))) !== null;

function readLocal(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function writeLocal(record) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(record));
    return readLocal(STORAGE_KEY)?.savedAt === record.savedAt;
  } catch {
    return false;
  }
}

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const countOf = (s) => Object.keys(s?.places ?? {}).length;

// --- API de l'app ---------------------------------------------------------------

export async function listSnapshots() {
  const keys = (await idbKeys()).filter((k) => String(k).startsWith('snap:')).sort().reverse();
  const out = [];
  for (const key of keys) {
    const snap = await idbGet(key);
    if (snap?.places) out.push({ key, date: key.slice(5), count: Object.keys(snap.places).length, places: snap.places });
  }
  return out;
}

// Relit et fusionne les deux copies, répare celle qui manque, et signale les jours qu'une copie datée
// contient encore alors qu'ils ont disparu.
export async function loadSaved() {
  const local = readLocal(STORAGE_KEY);
  const fromDb = await idbGet('state');
  let best = mergeSaved(local, fromDb);
  let restoredFrom = null;

  const legacy = readLocal(LEGACY_KEY);
  if (legacy && typeof legacy === 'object' && !legacy.places) {
    best = mergeSaved({ places: legacy, savedAt: 0 }, best ?? { places: {}, savedAt: 1 });
    try {
      localStorage.removeItem(LEGACY_KEY); // repris une fois pour toutes
    } catch {
      // ignoré
    }
  }

  const snaps = await listSnapshots();
  const lastFull = snaps.find((s) => s.count > 0) ?? null;
  if (countOf(best) === 0 && lastFull) {
    best = { ...(best ?? {}), places: { ...lastFull.places }, savedAt: best?.savedAt ?? 0 };
    restoredFrom = lastFull.date;
  }

  // Réparation : réécrire une copie absente, plus ancienne ou incomplète.
  if (best) {
    const stamp = best.savedAt ?? 0;
    if (!local || (local.savedAt ?? -1) < stamp || countOf(local) < countOf(best)) writeLocal({ ...best, savedAt: stamp });
    if (!fromDb || (fromDb.savedAt ?? -1) < stamp || countOf(fromDb) < countOf(best)) await idbPut('state', { ...best, savedAt: stamp });
  }

  const recover = best ? findRecoverable(best.places, snaps) : null;
  return { state: best, restoredFrom, recover: recover?.days.length ? recover : null };
}

// Enregistre partout et relit pour vérifier. La copie datée du jour est prise une seule fois,
// avant la première modification de la journée : elle garde l'état de la veille.
export async function persist(state) {
  const { restored, ...clean } = state;
  const savedAt = Date.now();
  const record = { ...clean, savedAt };
  const today = todayISO();
  const snapKey = `snap:${today}`;

  const previous = pickNewest(readLocal(STORAGE_KEY), await idbGet('state'));
  if (!(await idbGet(snapKey))) {
    const base = countOf(previous) > 0 ? previous : record;
    await idbPut(snapKey, { savedAt: base.savedAt ?? savedAt, places: base.places });
  }

  const local = writeLocal(record);
  const db = (await idbPut('state', record)) && (await idbGet('state'))?.savedAt === savedAt;

  for (const key of snapshotsToDrop(await idbKeys(), today)) await idbDelete(key);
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
