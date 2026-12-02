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

// Jours travaillés du mois : combien sont passés (aujourd'hui compris), combien sont remplis.
export function monthProgress(places, year, month, now = new Date()) {
  const lastDay = new Date(year, month + 1, 0).getDate();
  const todayKey = localISO(now);
  let due = 0;
  let done = 0;
  let total = 0;
  for (let day = 1; day <= lastDay; day++) {
    const d = new Date(year, month, day, 12);
    if (!isWorkday(d)) continue;
    total++;
    const key = localISO(d);
    if (key > todayKey) continue;
    due++;
    if (places[key]) done++;
  }
  return { due, done, total };
}

// Jours travaillés déjà passés (avant aujourd'hui) restés sans lieu : à compléter avant la fin du mois.
export function missingDays(places, year, month, now = new Date()) {
  const lastDay = new Date(year, month + 1, 0).getDate();
  const todayKey = localISO(now);
  const out = [];
  for (let day = 1; day <= lastDay; day++) {
    const d = new Date(year, month, day, 12);
    const key = localISO(d);
    if (key >= todayKey) break;
    if (isWorkday(d) && !places[key]) out.push(key);
  }
  return out;
}

export function minutesOf(hhmm) {
  const [h, m] = String(hhmm || REMINDER).split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

// Vrai entre l'heure du rappel et 21 h, un jour travaillé.
export function isReminderWindow(hhmm = REMINDER, now = new Date()) {
  const m = now.getHours() * 60 + now.getMinutes();
  return isWorkday(now) && m >= minutesOf(hhmm) && m < 21 * 60;
}
