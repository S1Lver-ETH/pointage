import { MONTH_NAMES } from './calendar.js';
import { renderSheetSVG, esc } from './sheet.js';
import { sheetToPdfBlob, saveFile } from './export-pdf.js';
import {
  REMINDER, localISO, parseLocalISO, dayKind, holidayName, recentPlaces, monthProgress, missingDays,
  isReminderWindow, cleanPlace,
} from './logic.js';
import { loadSaved, persist, askPersistentStorage, makeBackup, readBackup } from './store.js';

const DEFAULTS = { places: {}, name: globalThis.POINTAGE_DEFAULT_NAME ?? '', lastAutoAsk: '', savedAt: 0 };

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// iPhone / iPad : sert seulement à afficher le mode d'emploi d'installation propre à Safari.
const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  || new URLSearchParams(location.search).has('ios');
const IN_FRAME = window.top !== window.self; // page claude.ai
const INSTALLED = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const IS_TOUCH = matchMedia('(pointer: coarse)').matches;

let state = { ...DEFAULTS };
let lastSave = null;
const now0 = new Date();
const view = { year: now0.getFullYear(), month: now0.getMonth(), zoom: false };
let toastTimer = null;

// --- Utilitaires -------------------------------------------------------------

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const monthLabel = (y, m) => `${cap(MONTH_NAMES[m].toLowerCase())} ${y}`;
const prettyDate = (d) => cap(d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }));
const shortDate = (iso) => parseLocalISO(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

async function save() {
  lastSave = await persist(state);
  state.savedAt = lastSave.savedAt;
  renderSaveStatus();
  return lastSave;
}

// --- Onglets -----------------------------------------------------------------

const VIEWS = { today: '', sheet: 'feuille', settings: 'reglages' };

function showView(name, { push = true } = {}) {
  for (const key of Object.keys(VIEWS)) $(`#view-${key}`).hidden = key !== name;
  $$('.tabs button').forEach((b) => b.toggleAttribute('aria-current', b.dataset.view === name));
  if (name === 'sheet') renderSheet();
  if (name === 'settings') renderSettings();
  if (push) {
    try {
      history.replaceState(null, '', VIEWS[name] ? `#${VIEWS[name]}` : location.pathname + location.search);
    } catch {
      // historique indisponible dans certains cadres
    }
  }
  window.scrollTo({ top: 0 });
}

function viewFromHash() {
  const h = location.hash.replace('#', '');
  return Object.keys(VIEWS).find((k) => VIEWS[k] && VIEWS[k] === h) ?? 'today';
}

// --- Aujourd'hui -------------------------------------------------------------

function renderToday() {
  const now = new Date();
  const key = localISO(now);
  const kind = dayKind(now);
  const place = state.places[key];
  const card = $('#answer-card');

  $('#today-date').textContent = prettyDate(now);
  if (place) $('#today-title').textContent = 'C’est noté.';
  else if (kind === 'sunday' || kind === 'saturday') $('#today-title').textContent = 'Bon week-end.';
  else if (kind === 'holiday') $('#today-title').textContent = 'Jour férié.';
  else $('#today-title').textContent = 'Où es-tu aujourd’hui ?';

  card.dataset.state = place ? 'done' : kind;
  card.classList.toggle('due', !place && isReminderWindow(REMINDER, now));
  if (place) $('#answer-text').textContent = place;
  else if (kind === 'sunday' || kind === 'saturday') $('#answer-text').textContent = 'Rien à pointer aujourd’hui';
  else if (kind === 'holiday') $('#answer-text').textContent = `${holidayName(now)}, noté FERIE`;
  else $('#answer-text').textContent = 'Pas encore noté';
  $('#answer-edit').hidden = !place;

  const chips = recentPlaces(state.places);
  $('#recent-wrap').hidden = chips.length === 0;
  $('#recent-chips').innerHTML = chips.map((p) => `<button type="button" class="chip" data-place="${esc(p)}">${esc(p)}</button>`).join('');

  const prog = monthProgress(state.places, now.getFullYear(), now.getMonth(), now);
  $('#progress-label').textContent = cap(MONTH_NAMES[now.getMonth()].toLowerCase());
  $('#progress-text').textContent = `${prog.done} sur ${prog.due} jours notés`;
  $('#progress-bar').style.width = `${prog.due ? Math.round((prog.done / prog.due) * 100) : 0}%`;
  $('#progress-bar').parentElement.classList.toggle('full', prog.due > 0 && prog.done === prog.due);
  $('#head-progress').textContent = `${prog.done} / ${prog.total}`;

  const missing = missingDays(state.places, now.getFullYear(), now.getMonth(), now);
  const link = $('#missing-link');
  link.hidden = missing.length === 0;
  link.textContent = `${plural(missing.length, 'jour reste', 'jours restent')} sans lieu ce mois-ci`;

  $('#install-hint').hidden = !(IS_IOS && !INSTALLED && !IN_FRAME);
  $('#name-hint').hidden = Boolean(state.name.trim());
}

// --- Fenêtre « Où es-tu ? » --------------------------------------------------

function openAsk(date, mode) {
  const dlg = $('#ask');
  dlg.dataset.date = date;
  const todayKey = localISO(new Date());
  $('#ask-date').textContent = prettyDate(parseLocalISO(date));
  $('#ask-title').textContent = date === todayKey ? 'Où es-tu aujourd’hui ?' : date < todayKey ? 'Où étais-tu ?' : 'Où seras-tu ?';
  $('#ask-input').value = state.places[date] ?? '';
  $('#ask-status').textContent = '';
  $('#ask-chips').innerHTML = recentPlaces(state.places, 8)
    .map((p) => `<button type="button" class="chip" data-fill="${esc(p)}">${esc(p)}</button>`).join('');
  if (!dlg.open) dlg.showModal();
  // showModal place le focus sur le premier bouton : on le met dans le champ pour taper directement.
  if (mode === 'gps') locate();
  else $('#ask-input').focus();
}

async function setPlace(date, value) {
  const v = cleanPlace(value);
  const had = Boolean(state.places[date]);
  if (v) state.places[date] = v;
  else delete state.places[date];
  const result = await save();
  renderToday();
  if (!$('#view-sheet').hidden) renderSheet();
  if (!result.ok) {
    toast('Lieu noté, mais l’enregistrement a échoué. Exporte une copie dans Réglages.');
    return;
  }
  if (v) {
    if (date === localISO(new Date())) {
      const card = $('#answer-card');
      card.classList.remove('just-saved');
      void card.offsetWidth;
      card.classList.add('just-saved');
    }
    toast(`${had ? 'Modifié' : 'Noté'} : ${v}. Enregistré.`);
  } else if (had) {
    toast('Lieu effacé');
  }
}

async function reverseGeocode(lat, lon) {
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=10&accept-language=fr&lat=${lat}&lon=${lon}`;
    const r = await fetch(url);
    if (!r.ok) return null;
    const j = await r.json();
    const a = j.address ?? {};
    return a.city || a.town || a.village || a.municipality || a.suburb || null;
  } catch {
    return null;
  }
}

async function locate() {
  const status = $('#ask-status');
  const btn = $('#ask-gps');
  if (!('geolocation' in navigator)) {
    status.textContent = 'Position indisponible sur cet appareil : écris le lieu.';
    return;
  }
  btn.disabled = true;
  btn.classList.add('busy');
  status.textContent = 'Recherche de ta position…';
  try {
    const pos = await new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 300000 });
    });
    const { latitude, longitude } = pos.coords;
    const city = await reverseGeocode(latitude, longitude);
    $('#ask-input').value = city ?? `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
    status.textContent = city ? `Trouvé : ${city}. Vérifie puis valide.` : 'Position trouvée, mais pas le nom de la ville : corrige si besoin.';
  } catch (err) {
    status.textContent = err?.code === 1
      ? 'Position refusée ou indisponible ici : écris le lieu.'
      : 'Position introuvable pour l’instant : écris le lieu.';
  } finally {
    btn.disabled = false;
    btn.classList.remove('busy');
  }
}

// --- Ma feuille --------------------------------------------------------------

function renderSheet() {
  const { year, month } = view;
  $('#sheet-month').textContent = monthLabel(year, month);
  const { total } = monthProgress(state.places, year, month, new Date());
  const prefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
  const filled = Object.keys(state.places).filter((k) => k.startsWith(prefix)).length;
  $('#sheet-progress').textContent = `${plural(filled, 'jour noté', 'jours notés')} sur ${total} travaillés`;
  $('#sheet-holder').innerHTML = renderSheetSVG({ year, month, name: state.name, places: state.places, interactive: true });
  $('#sheet-holder').classList.toggle('zoomed', view.zoom);
  $('#btn-zoom').textContent = view.zoom ? 'Vue d’ensemble' : 'Agrandir';

  const missing = missingDays(state.places, year, month, new Date());
  const box = $('#missing');
  const started = new Date(year, month, 1) <= new Date();
  box.hidden = !started;
  box.classList.toggle('complete', missing.length === 0);
  $('#missing-title').textContent = missing.length
    ? `${plural(missing.length, 'jour travaillé', 'jours travaillés')} sans lieu`
    : 'Tous les jours travaillés passés sont remplis.';
  $('#missing-chips').innerHTML = missing
    .map((d) => `<button type="button" class="chip" data-date="${d}">${esc(shortDate(d))}</button>`).join('');
}

function moveMonth(delta) {
  const d = new Date(view.year, view.month + delta, 1);
  view.year = d.getFullYear();
  view.month = d.getMonth();
  renderSheet();
}

const FILE_MONTHS = ['janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre'];
let pending = null;

function setPdfLabel(label) {
  $('#btn-pdf span').textContent = label;
}

// Sur téléphone : feuille de partage (Enregistrer dans Fichiers, Mail…). Sinon : téléchargement.
async function shareOrSave(blob, filename, type) {
  if (IS_TOUCH && !IN_FRAME && navigator.canShare) {
    const file = new File([blob], filename, { type });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: filename });
        return 'shared';
      } catch (err) {
        if (err?.name === 'AbortError') return 'cancelled';
        if (err?.name === 'NotAllowedError') return 'needs-tap';
      }
    }
  }
  await saveFile(blob, filename);
  return 'saved';
}

async function downloadPdf() {
  const { year, month } = view;
  const btn = $('#btn-pdf');
  if (btn.disabled) return;
  if (pending) {
    // L'iPhone exige un tap juste avant le partage : le fichier est déjà prêt.
    const { blob, filename } = pending;
    pending = null;
    setPdfLabel('PDF du mois');
    await shareOrSave(blob, filename, 'application/pdf').catch(() => toast('Partage impossible'));
    return;
  }
  btn.disabled = true;
  btn.classList.add('busy');
  try {
    const svg = renderSheetSVG({ year, month, name: state.name, places: state.places });
    const blob = await sheetToPdfBlob(svg);
    const filename = `feuille-pointage-${year}-${String(month + 1).padStart(2, '0')}-${FILE_MONTHS[month]}.pdf`;
    const result = await shareOrSave(blob, filename, 'application/pdf');
    if (result === 'needs-tap') {
      pending = { blob, filename };
      setPdfLabel('Partager le PDF');
      toast('PDF prêt : touche « Partager le PDF »');
    } else if (result !== 'cancelled') {
      toast('PDF prêt');
    }
  } catch (err) {
    if (err?.code === 'declined') return;
    if (err?.code === 'host_unavailable') {
      toast('Ouvre la page dans un navigateur pour enregistrer le PDF');
      return;
    }
    printMonth();
  } finally {
    btn.disabled = false;
    btn.classList.remove('busy');
  }
}

// Secours hors ligne : l'aperçu d'impression, puis « Enregistrer en PDF ».
function printMonth() {
  const { year, month } = view;
  $('#print-area').innerHTML = renderSheetSVG({ year, month, name: state.name, places: state.places });
  const title = document.title;
  document.title = `Feuille de pointage ${monthLabel(year, month)}`;
  const restore = () => { document.title = title; };
  window.addEventListener('afterprint', restore, { once: true });
  try {
    window.print();
  } catch {
    toast('Impression indisponible ici');
  }
  setTimeout(restore, 3000);
}

// --- Réglages : nom et sauvegarde ----------------------------------------------

function renderSaveStatus() {
  const el = $('#save-status');
  if (!el) return;
  const count = Object.keys(state.places).length;
  if (!state.savedAt) {
    el.textContent = 'Chaque lieu est enregistré sur ce téléphone dès que tu le valides.';
    return;
  }
  const d = new Date(state.savedAt);
  const sameDay = localISO(d) === localISO(new Date());
  const when = sameDay
    ? `aujourd’hui à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`
    : `le ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
  const failed = lastSave && !lastSave.ok;
  el.textContent = failed
    ? 'La dernière sauvegarde a échoué. Exporte une copie pour ne rien perdre.'
    : `Dernière sauvegarde ${when} : ${plural(count, 'lieu', 'lieux')}. Une copie de chaque jour est gardée 70 jours sur ce téléphone.`;
}

function renderSettings() {
  $('#set-name').value = state.name;
  $('#ios-card').hidden = !IS_IOS || IN_FRAME;
  renderSaveStatus();
}

async function exportBackup() {
  const blob = new Blob([makeBackup(state)], { type: 'application/json' });
  const filename = `pointage-sauvegarde-${localISO(new Date())}.json`;
  try {
    const result = await shareOrSave(blob, filename, 'application/json');
    if (result === 'needs-tap') {
      await saveFile(blob, filename);
    }
    if (result !== 'cancelled') toast('Copie exportée');
  } catch (err) {
    if (err?.code !== 'declined') toast('Export impossible ici');
  }
}

async function importBackup(file) {
  try {
    const { name, places } = readBackup(await file.text());
    const count = Object.keys(places).length;
    state.places = { ...state.places, ...places };
    if (!state.name && name) state.name = name;
    await save();
    renderToday();
    renderSettings();
    toast(`${plural(count, 'lieu importé', 'lieux importés')}`);
  } catch (err) {
    toast(err.message || 'Import impossible');
  }
}

let resetArmed = false;
async function resetPlaces() {
  const btn = $('#btn-reset');
  if (!resetArmed) {
    resetArmed = true;
    btn.textContent = 'Confirmer : tout effacer';
    btn.classList.add('armed');
    setTimeout(() => {
      resetArmed = false;
      btn.textContent = 'Effacer…';
      btn.classList.remove('armed');
    }, 4000);
    return;
  }
  resetArmed = false;
  state.places = {};
  await save();
  btn.textContent = 'Effacer…';
  btn.classList.remove('armed');
  renderToday();
  toast('Tous les lieux sont effacés');
}

// --- Liens directs et question automatique -------------------------------------

// ?ask=today[&mode=gps|write]  ouvre la question ;
// ?ask=today&place=Caen          enregistre directement ;
// ?ask=today&lat=49.18&lon=-0.37 enregistre la ville de cette position.
function handleDeepLink() {
  const params = new URLSearchParams(location.search);
  let ask = params.get('ask');
  if (!ask) return false;
  if (ask === 'today') ask = localISO(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ask)) return false;
  const place = cleanPlace(params.get('place'));
  const lat = Number(params.get('lat'));
  const lon = Number(params.get('lon'));
  if (place) {
    setPlace(ask, place);
  } else if (params.has('lat') && Number.isFinite(lat) && Number.isFinite(lon)) {
    reverseGeocode(lat, lon).then((city) => (city ? setPlace(ask, city) : openAsk(ask)));
  } else {
    openAsk(ask, params.get('mode'));
  }
  try {
    history.replaceState(null, '', location.pathname + location.hash);
  } catch {
    // ignoré
  }
  return true;
}

// À l'ouverture de l'app après 11 h, un jour travaillé sans lieu : la question s'affiche (une fois par jour).
function autoAsk() {
  const now = new Date();
  const key = localISO(now);
  if ($('#ask').open || state.places[key] || state.lastAutoAsk === key) return;
  if (!isReminderWindow(REMINDER, now)) return;
  state.lastAutoAsk = key;
  save();
  showView('today');
  openAsk(key);
}

// --- Démarrage -----------------------------------------------------------------

function bindEvents() {
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));
  window.addEventListener('hashchange', () => showView(viewFromHash(), { push: false }));

  const today = () => localISO(new Date());
  $('#btn-gps').addEventListener('click', () => openAsk(today(), 'gps'));
  $('#btn-write').addEventListener('click', () => openAsk(today(), 'write'));
  $('#answer-edit').addEventListener('click', () => openAsk(today(), 'write'));
  $('#recent-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-place]');
    if (chip) setPlace(today(), chip.dataset.place);
  });
  $('#missing-link').addEventListener('click', () => showView('sheet'));
  $('#install-hint').addEventListener('click', () => {
    showView('settings');
    setTimeout(() => $('#ios-card').scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
  });
  $('#name-hint').addEventListener('click', () => {
    showView('settings');
    setTimeout(() => $('#set-name').focus(), 80);
  });

  $('#ask-gps').addEventListener('click', locate);
  $('#ask-cancel').addEventListener('click', () => $('#ask').close());
  $('#ask-clear').addEventListener('click', () => { $('#ask-input').value = ''; $('#ask-input').focus(); });
  $('#ask-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-fill]');
    if (chip) $('#ask-input').value = chip.dataset.fill;
  });
  $('#ask-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const dlg = $('#ask');
    setPlace(dlg.dataset.date, $('#ask-input').value);
    dlg.close();
  });
  $('#ask').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) e.currentTarget.close();
  });

  $('#prev-month').addEventListener('click', () => moveMonth(-1));
  $('#next-month').addEventListener('click', () => moveMonth(1));
  $('#sheet-holder').addEventListener('click', (e) => {
    const hit = e.target.closest('[data-date]');
    if (hit) openAsk(hit.dataset.date, 'write');
  });
  $('#missing-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-date]');
    if (chip) openAsk(chip.dataset.date, 'write');
  });
  $('#btn-zoom').addEventListener('click', () => {
    view.zoom = !view.zoom;
    renderSheet();
  });
  $('#btn-pdf').addEventListener('click', downloadPdf);

  $('#set-name').addEventListener('change', async (e) => {
    state.name = e.target.value.trim().toUpperCase();
    e.target.value = state.name;
    await save();
    renderToday();
    toast('Nom enregistré');
  });
  $('#btn-export').addEventListener('click', exportBackup);
  $('#btn-import').addEventListener('click', () => $('#import-file').click());
  $('#import-file').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) importBackup(file);
    e.target.value = '';
  });
  $('#btn-reset').addEventListener('click', resetPlaces);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    renderToday();
    autoAsk();
  });
}

async function init() {
  bindEvents();
  const saved = await loadSaved();
  state = { ...DEFAULTS, ...(saved ?? {}), places: { ...(saved?.places ?? {}) } };
  if (saved?.restored) toast('Tes lieux ont été récupérés depuis la copie de secours');
  renderToday();
  showView(viewFromHash(), { push: false });
  if (!handleDeepLink()) autoAsk();
  askPersistentStorage();

  if ('serviceWorker' in navigator && location.protocol !== 'file:' && !IN_FRAME) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  setInterval(() => {
    renderToday();
    autoAsk();
  }, 60 * 1000);
}

init();
