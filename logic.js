// Logique de l'app sans DOM : jours travaillés, progression du mois, jours manquants.
import { holidaysFor } from './calendar.js';

export const REMINDER = '11:00'; // rappel Google Agenda, du lundi au vendredi hors fériés

export const pad = (n) => String(n).padStart(2, '0');

export function localISO(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseLocalISO(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
}

export function holidayName(d) {
  return holidaysFor(d.getFullYear())[localISO(d)] ?? null;
}

// 'sunday' | 'holiday' | 'saturday' | 'work'
export function dayKind(d) {
  if (d.getDay() === 0) return 'sunday';
  if (holidayName(d)) return 'holiday';
  if (d.getDay() === 6) return 'saturday';
  return 'work';
}

// Jour travaillé : du lundi au vendredi, hors jours fériés.
export function isWorkday(d) {
  return dayKind(d) === 'work';
}

export function cleanPlace(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
}

// Lieux les plus fréquents, les plus récents d'abord à égalité.
export function recentPlaces(places, limit = 6) {
  const counts = new Map();
  for (const [, place] of Object.entries(places).sort(([a], [b]) => b.localeCompare(a))) {
    const key = cleanPlace(place);
    if (key && key.toUpperCase() !== 'FERIE') counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([p]) => p);
}

function workdaysOf(year, month) {
  const lastDay = new Date(year, month + 1, 0).getDate();
  const out = [];
  for (let day = 1; day <= lastDay; day++) {
    const d = new Date(year, month, day, 12);
    if (isWorkday(d)) out.push(localISO(d));
  }
  return out;
}

// Jours travaillés du mois : total, passés (aujourd'hui compris), remplis parmi les passés, remplis en tout.
export function monthProgress(places, year, month, now = new Date()) {
  const todayKey = localISO(now);
  const days = workdaysOf(year, month);
  const past = days.filter((k) => k <= todayKey);
  return {
    due: past.length,
    done: past.filter((k) => places[k]).length,
    total: days.length,
    filled: days.filter((k) => places[k]).length,
  };
}

export function minutesOf(hhmm) {
  const [h, m] = String(hhmm || REMINDER).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

// Jours travaillés déjà dus restés sans lieu : les jours passés, et aujourd'hui une fois 11 h passées
// (sinon le dernier jour du mois ne serait jamais signalé).
export function missingDays(places, year, month, now = new Date()) {
  const todayKey = localISO(now);
  const todayDue = now.getHours() * 60 + now.getMinutes() >= minutesOf(REMINDER);
  return workdaysOf(year, month)
    .filter((k) => k < todayKey || (k === todayKey && todayDue))
    .filter((k) => !places[k]);
}

// Tous les jours travaillés du mois sans lieu, jours à venir compris : contrôle avant d'exporter le PDF.
export function emptyWorkdays(places, year, month) {
  return workdaysOf(year, month).filter((k) => !places[k]);
}

// Vrai entre l'heure du rappel et 21 h, un jour travaillé.
export function isReminderWindow(hhmm = REMINDER, now = new Date()) {
  const m = now.getHours() * 60 + now.getMinutes();
  return isWorkday(now) && m >= minutesOf(hhmm) && m < 21 * 60;
}
