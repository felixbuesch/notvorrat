// Erzeugt iCalendar-Dateien (RFC 5545) mit ganztägigen Terminen und Erinnerungen.
import { isValidIsoDate, addDays, formatDate, todayIso } from './dates.js';

const CRLF = '\r\n';

/** Text-Escaping nach RFC 5545, Abschnitt 3.3.11 */
export function escapeText(s) {
  return String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/**
 * Faltet eine Zeile auf max. 75 Oktette (UTF-8) – Folgezeilen beginnen mit einem Leerzeichen.
 * Mehrbyte-Zeichen (Umlaute, Emoji) werden nie zerschnitten.
 */
export function foldLine(line) {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out = [];
  let cur = '';
  let curBytes = 0;
  let limit = 75;
  for (const ch of line) { // iteriert über Code-Points
    const b = enc.encode(ch).length;
    if (curBytes + b > limit) {
      out.push(cur);
      cur = ' ';
      curBytes = 1;
      limit = 75;
    }
    cur += ch;
    curBytes += b;
  }
  out.push(cur);
  return out.join(CRLF);
}

function pad(n) { return String(n).padStart(2, '0'); }

function utcStamp(d) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

const icsDate = (iso) => iso.replace(/-/g, '');

/** Erinnerung "X Tage vorher um 9:00 Uhr" relativ zum Beginn (0:00 Uhr) des Ganztagestermins. */
export function triggerDaysBefore(days) {
  const d = Math.max(1, Math.round(days));
  return d === 1 ? '-PT15H' : `-P${d - 1}DT15H`;
}

/** Erinnerung am Tag selbst um 9:00 Uhr. */
export const TRIGGER_SAME_DAY = 'PT9H';

export function itemUid(item) {
  return `${item.id}@notvorrat.app`;
}

/** Alles, was sich auf den Kalendertermin auswirkt. Ändert sich das, wird neu exportiert. */
export function calendarFingerprint(item, alarmDays) {
  // Menge und Notiz bewusst nicht: "1 Dose verbraucht" soll keinen neuen Kalenderexport auslösen.
  return JSON.stringify([item.name, item.expiry, item.location || '', item.category, alarmDays]);
}

/** Artikel, die (noch) nicht oder in veralteter Form im Kalender stehen. */
export function itemsNeedingExport(items, alarmDays, today = todayIso()) {
  return items.filter((it) =>
    isValidIsoDate(it.expiry) && it.expiry >= today &&
    (!it.calExport || it.calExport.fp !== calendarFingerprint(it, alarmDays)));
}

/** Alle Artikel, die überhaupt einen künftigen Termin bekommen können. */
export function exportableItems(items, today = todayIso()) {
  return items.filter((it) => isValidIsoDate(it.expiry) && it.expiry >= today);
}

function buildEvent(it, { alarmDays, stamp }) {
  const desc = [
    `Ihr Notvorrat: ${it.name}`,
    `Kategorie: ${it.category}`,
    it.location ? `Lagerort: ${it.location}` : null,
    `Haltbar bis: ${formatDate(it.expiry)}`,
    '',
    'Bitte rechtzeitig verbrauchen und neu kaufen.',
    'Schon verbraucht? Dann können Sie diesen Termin einfach löschen.',
  ].filter((l) => l !== null).join('\n');

  const seq = it.calExport ? (it.calExport.seq + 1) : 0;
  const lines = [
    'BEGIN:VEVENT',
    `UID:${itemUid(it)}`,
    `DTSTAMP:${stamp}`,
    `SEQUENCE:${seq}`,
    `DTSTART;VALUE=DATE:${icsDate(it.expiry)}`,
    `DTEND;VALUE=DATE:${icsDate(addDays(it.expiry, 1))}`,
    `SUMMARY:${escapeText(`Notvorrat: ${it.name} läuft ab`)}`,
    `DESCRIPTION:${escapeText(desc)}`,
    it.location ? `LOCATION:${escapeText(it.location)}` : null,
    `CATEGORIES:${escapeText('Notvorrat')}`,
    'TRANSP:TRANSPARENT',
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText(`${it.name} läuft in ${alarmDays} ${alarmDays === 1 ? 'Tag' : 'Tagen'} ab`)}`,
    `TRIGGER:${triggerDaysBefore(alarmDays)}`,
    'END:VALARM',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText(`${it.name} läuft heute ab`)}`,
    `TRIGGER:${TRIGGER_SAME_DAY}`,
    'END:VALARM',
    'END:VEVENT',
  ];
  return lines.filter((l) => l !== null);
}

/**
 * Baut eine komplette .ics-Datei.
 * @param items     Artikel mit gültigem Ablaufdatum
 * @param options   { alarmDays: number, now?: Date }
 */
export function buildIcs(items, { alarmDays = 14, now = new Date() } = {}) {
  const stamp = utcStamp(now);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Notvorrat//Notvorrat PWA 1.0//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  for (const it of items) {
    if (!isValidIsoDate(it.expiry)) continue;
    lines.push(...buildEvent(it, { alarmDays, stamp }));
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join(CRLF) + CRLF;
}

/** Nach erfolgreichem Export: Kalenderstand am Artikel merken. */
export function markExported(item, alarmDays, now = new Date()) {
  return {
    ...item,
    calExport: {
      fp: calendarFingerprint(item, alarmDays),
      seq: item.calExport ? item.calExport.seq + 1 : 0,
      at: now.toISOString(),
    },
  };
}

/** Name und Tag des Termins, so wie er zuletzt in den Kalender übertragen wurde – oder null. */
export function exportedEvent(item) {
  try {
    const [name, date] = JSON.parse(item.calExport.fp);
    return isValidIsoDate(date) ? { name, date } : null;
  } catch { return null; }
}

/**
 * Link, der die iPhone-Kalender-App an einem Tag öffnet (Sekunden seit 1.1.2001 UTC, 12 Uhr mittags).
 * Von Apple nicht dokumentiert, in Safari auf einem iPhone ausprobiert (Dezember 2026).
 */
export function calendarDayUrl(iso) {
  return `calshow:${(Date.parse(`${iso}T12:00:00Z`) - Date.UTC(2001, 0, 1)) / 1000}`;
}
