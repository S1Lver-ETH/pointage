// Reproduction vectorielle de la feuille de pointage SICP (A4 paysage, unités en mm).
// Mesures relevées sur les photos des feuilles de juin, juillet et novembre 2026.

import { buildMonth, weekHours, formatHours, MONTH_NAMES, WEEKDAYS } from './calendar.js';

const COLORS = {
  ink: '#111111',
  dark: '#1f232a', // bandeaux « SEMAINE » et colonne des jours
  grey: '#bfc0bc', // jours hors du mois
  yellow: '#f4d93e', // jours fériés
  value: '#111111', // lieu saisi dans l'app : noir, en gras
};
const SERIF = "'Times New Roman', Tinos, 'Liberation Serif', Times, serif";
const SANS = "Arial, Arimo, 'Liberation Sans', Helvetica, sans-serif";
const PT = 0.3528; // 1 point typographique en mm

const GEO = {
  width: 297,
  height: 210,
  left: 10,
  right: 287,
  titleBaseline: 11.5,
  top: 17,
  nameRow: 7,
  weekHead: 7.4,
  subHead: 4.9,
  band: 20.6,
  totalRow: 9.4,
  footer: 31.9,
  labelCol: 22.5,
  groupGap: 1.0,
  dateRatio: 0.305,
};

const fmt = (n) => +n.toFixed(2);

export function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function text(x, y, pt, content, { weight = 700, family = SERIF, fill = COLORS.ink, anchor = 'start', extra = '' } = {}) {
  return `<text x="${fmt(x)}" y="${fmt(y)}" font-size="${fmt(pt * PT)}" font-weight="${weight}" font-family="${family}" fill="${fill}" text-anchor="${anchor}"${extra}>${content}</text>`;
}

function rect(x, y, w, h, { fill = 'none', stroke = COLORS.ink, sw = 0.35, extra = '' } = {}) {
  const strokeAttr = stroke ? ` stroke="${stroke}" stroke-width="${sw}"` : '';
  return `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="${fill}"${strokeAttr}${extra}/>`;
}

function line(x1, y1, x2, y2, sw = 0.3, extra = '') {
  return `<line x1="${fmt(x1)}" y1="${fmt(y1)}" x2="${fmt(x2)}" y2="${fmt(y2)}" stroke="${COLORS.ink}" stroke-width="${sw}"${extra}/>`;
}

function dotted(x1, x2, y) {
  return line(x1, y, x2, y, 0.3, ' stroke-linecap="round" stroke-dasharray="0.01 0.9"');
}

// Largeur approximative d'un texte (Arial ~0.53 em par caractère en moyenne).
function fitValue(value, maxWidth, sizeMm) {
  const estimate = value.length * 0.53 * sizeMm;
  if (estimate <= maxWidth) return { size: sizeMm, attrs: '' };
  const size = Math.max(2.3, sizeMm * (maxWidth / estimate));
  const shrunk = value.length * 0.53 * size;
  const attrs = shrunk > maxWidth ? ` textLength="${fmt(maxWidth)}" lengthAdjust="spacingAndGlyphs"` : '';
  return { size, attrs };
}

/**
 * @param {{year:number, month:number, name?:string, places?:Record<string,string>, interactive?:boolean}} opts
 * @returns {string} balisage SVG de la feuille
 */
export function renderSheetSVG({ year, month, name = '', places = {}, interactive = false }) {
  const g = GEO;
  const data = buildMonth(year, month);
  const n = data.weeks.length;
  const tableWidth = g.right - g.left;
  const groupW = (tableWidth - g.labelCol - (n - 1) * g.groupGap) / n;
  const dateW = groupW * g.dateRatio;
  const hrW = groupW - dateW;

  const yName = g.top;
  const yHead = yName + g.nameRow;
  const ySub = yHead + g.weekHead;
  const yBands = ySub + g.subHead;
  const yTotal = yBands + 6 * g.band;
  const yFooter = yTotal + g.totalRow;

  const out = [];

  // Titre
  out.push(text(g.left + 0.5, g.titleBaseline, 11, 'SICP'));
  out.push(text(g.left + 15.2, g.titleBaseline, 11, '(7 h 75 / jours + 4 heures le vendredi)'));
  out.push(text(g.left + 0.64 * tableWidth, g.titleBaseline, 11, 'FEUILLE DE POINTAGE'));

  // Ligne NOM Prénom + mois
  out.push(rect(g.left, yName, tableWidth, g.nameRow, { sw: 0.45 }));
  out.push(text(g.left + 2, yName + 4.9, 11, `NOM Prénom : ${esc(name)}`));
  out.push(text(g.left + 0.785 * tableWidth, yName + 4.9, 11, `${MONTH_NAMES[month]} ${year}`));

  // Case vide en haut à gauche
  out.push(rect(g.left, yHead, g.labelCol - 1, g.weekHead + g.subHead, { fill: '#fff', sw: 0.35 }));

  // Colonne des jours : un seul bloc foncé, les jours séparés par un fin trait gris
  out.push(rect(g.left, yBands, g.labelCol - 1, 6 * g.band, { fill: COLORS.dark, stroke: null, extra: ' class="colonne-jours"' }));
  WEEKDAYS.forEach((dayName, j) => {
    const by = yBands + j * g.band;
    if (j > 0) out.push(`<line class="sep-jour" x1="${fmt(g.left)}" y1="${fmt(by)}" x2="${fmt(g.left + g.labelCol - 1)}" y2="${fmt(by)}" stroke="#8a8d93" stroke-width="0.3"/>`);
    out.push(text(g.left + (g.labelCol - 1) / 2, by + g.band / 2 + 1.2, 9.5, dayName, { fill: '#ffffff', anchor: 'middle' }));
  });

  // TOTAL SEMAINE
  out.push(rect(g.left, yTotal, g.labelCol - 1, g.totalRow, { fill: '#fff', sw: 0.35 }));
  out.push(text(g.left + (g.labelCol - 1) / 2, yTotal + 4.0, 10, 'TOTAL', { anchor: 'middle' }));
  out.push(text(g.left + (g.labelCol - 1) / 2, yTotal + 8.0, 10, 'SEMAINE', { anchor: 'middle' }));

  let monthTotal = 0;
  data.weeks.forEach((week, i) => {
    const gx = g.left + g.labelCol + i * (groupW + g.groupGap);
    const dx = gx + hrW;

    // En-tête de semaine
    out.push(rect(gx, yHead, groupW, g.weekHead, { fill: COLORS.dark, stroke: null }));
    out.push(text(gx + groupW / 2, yHead + 4.9, 10, `SEMAINE ${week.number}`, {
      family: SANS, fill: '#ffffff', anchor: 'middle', extra: ' letter-spacing="0.25"',
    }));
    out.push(rect(gx, ySub, hrW, g.subHead, { fill: '#fff', sw: 0.3 }));
    out.push(rect(dx, ySub, dateW, g.subHead, { fill: '#fff', sw: 0.3 }));
    out.push(text(gx + hrW / 2, ySub + 3.5, 8.5, 'Heures Réalisées', { weight: 400, anchor: 'middle' }));
    out.push(text(dx + dateW / 2, ySub + 3.5, 8.5, 'Date', { weight: 400, anchor: 'middle' }));

    // Jours
    week.days.forEach((d, j) => {
      const by = yBands + j * g.band;
      const third = g.band / 3;
      if (!d) out.push(rect(gx, by, groupW, g.band, { fill: COLORS.grey, stroke: null, extra: ' class="hors-mois"' }));
      else if (d.holiday) out.push(rect(gx, by, groupW, g.band, { fill: COLORS.yellow, stroke: null, extra: ' class="ferie"' }));

      out.push(line(gx, by + third, dx, by + third, 0.25));
      out.push(line(gx, by + 2 * third, dx, by + 2 * third, 0.25));
      out.push(line(dx, by, dx, by + g.band, 0.4));
      out.push(line(dx, by + g.band, gx + groupW, by, 0.45));
      out.push(line(gx, by + g.band, gx + groupW, by + g.band, 0.55));

      const suffix = d ? ' :' : '';
      const base = (k) => by + third * k + third / 2 + 1.2;
      out.push(text(gx + 1.2, base(0), 9.5, `Chantier${suffix}`));
      out.push(text(gx + 1.2, base(1), 9.5, d?.holiday ? 'Lieu : FERIE' : `Lieu${suffix}`));
      out.push(text(gx + 1.2, base(2), 9.5, `Heures${suffix}`));

      if (d) {
        out.push(text(dx + 1.0, by + 3.7, 9, String(d.day).padStart(2, '0')));
        const value = !d.holiday ? places[d.date] : null;
        if (value) {
          const maxW = hrW - 12.2;
          const { size, attrs } = fitValue(value, maxW, 3.4);
          out.push(`<text class="lieu" x="${fmt(gx + 10.9)}" y="${fmt(base(1))}" font-size="${fmt(size)}" font-weight="700" font-family="${SERIF}" fill="${COLORS.value}"${attrs}>${esc(value)}</text>`);
        }
        if (interactive && !d.holiday) {
          out.push(`<rect class="hit" data-date="${d.date}" x="${fmt(gx)}" y="${fmt(by)}" width="${fmt(groupW)}" height="${fmt(g.band)}" fill="transparent"><title>${esc(d.weekday)} ${d.day}</title></rect>`);
        }
      }
    });

    // Total de la semaine
    const hours = weekHours(week);
    monthTotal += hours;
    out.push(line(dx, yTotal, dx, yFooter, 0.4));
    out.push(text(gx + hrW / 2, yTotal + 4.4, 10, formatHours(hours), { anchor: 'middle' }));
    if (i === n - 1) {
      const label = formatHours(monthTotal);
      const maxW = dateW - 1;
      const widthEstimate = label.length * 0.5 * 9 * PT;
      const fit = widthEstimate > maxW ? ` textLength="${fmt(maxW)}" lengthAdjust="spacingAndGlyphs"` : '';
      out.push(text(dx + dateW / 2, yTotal + 4.4, 9, label, { anchor: 'middle', extra: fit }));
    }

    // Cadre épais de la semaine : deux cadres voisins forment le double trait de la feuille
    out.push(rect(gx, yHead, groupW, yFooter - yHead, { sw: 0.6 }));
  });

  // Cadres du bas
  const split = g.left + 0.497 * tableWidth;
  out.push(rect(g.left, yFooter, tableWidth, g.footer, { sw: 0.45 }));
  out.push(line(split, yFooter, split, yFooter + g.footer, 0.45));
  out.push(text(g.left + 2, yFooter + 4.4, 10, 'Cadre réservé salarié : heures de route / voyage / rappel etc. …'));
  out.push(text(split + 2, yFooter + 4.4, 10, 'Cadre réservé direction'));
  for (let k = 0; k < 5; k++) out.push(dotted(g.left + 2, split - 3, yFooter + 8.6 + k * 4.2));
  out.push(dotted(g.left + 0.29 * tableWidth, g.left + 0.29 * tableWidth + 6, yFooter + 29.6));
  for (let k = 0; k < 6; k++) out.push(dotted(split + 2, g.right - 3, yFooter + 8.4 + k * 4.0));

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${g.width} ${g.height}" class="sheet-svg" role="img" aria-label="Feuille de pointage ${MONTH_NAMES[month]} ${year}">`
    + `<rect width="${g.width}" height="${g.height}" fill="#ffffff"/>`
    + out.join('')
    + '</svg>';
}
