// Datumslogik – zeitzonensicher für Europe/Berlin.
// Ablaufdaten werden als reine Datums-Strings "YYYY-MM-DD" gespeichert (ohne Uhrzeit).
// Differenzen werden über UTC-Tageszahlen berechnet, damit Sommer-/Winterzeit keine Rolle spielt.

export const TIMEZONE = 'Europe/Berlin';

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Prüft, ob ein String ein gültiges Datum im Format YYYY-MM-DD ist. */
export function isValidIsoDate(s) {
  if (typeof s !== 'string') return false;
  const m = ISO_RE.exec(s);
  if (!m) return false;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Heutiges Datum in Berlin als "YYYY-MM-DD" (unabhängig von der Gerätezeitzone). */
export function todayIso(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Tageszahl seit 1970-01-01 für ein ISO-Datum (reine Kalenderrechnung, keine Zeitzone). */
export function dayNumber(iso) {
  const m = ISO_RE.exec(iso);
  return Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
}

/** Anzahl Tage von a bis b (b - a). */
export function daysBetween(aIso, bIso) {
  return dayNumber(bIso) - dayNumber(aIso);
}

/** ISO-Datum plus n Tage. */
export function addDays(iso, n) {
  const dt = new Date((dayNumber(iso) + n) * 86400000);
  return dt.toISOString().slice(0, 10);
}

/** "2027-03-05" -> "05.03.2027" */
export function formatDate(iso) {
  if (!isValidIsoDate(iso)) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

/** "2027-03-05" -> "Freitag, 5. März 2027" */
export function formatDateLong(iso) {
  if (!isValidIsoDate(iso)) return '';
  const [y, m, d] = iso.split('-').map(Number);
  // Mittag UTC: fällt in Berlin garantiert auf denselben Kalendertag
  return new Intl.DateTimeFormat('de-DE', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: TIMEZONE,
  }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}

/**
 * Status eines Artikels.
 * - expired: Ablaufdatum liegt vor heute (rosa)
 * - soon:    läuft heute oder in ≤ warnDays Tagen ab (gelb)
 * - ok:      später (grün)
 * - none:    kein Ablaufdatum
 */
export function expiryStatus(expiryIso, warnDays, today = todayIso()) {
  if (!isValidIsoDate(expiryIso)) return { status: 'none', days: null };
  const days = daysBetween(today, expiryIso);
  if (days < 0) return { status: 'expired', days };
  if (days <= warnDays) return { status: 'soon', days };
  return { status: 'ok', days };
}

/** Lesbarer Satz zum Status, z. B. "Läuft morgen ab". */
export function statusText(expiryIso, warnDays, today = todayIso()) {
  const { status, days } = expiryStatus(expiryIso, warnDays, today);
  if (status === 'none') return 'Ohne Ablaufdatum';
  if (status === 'expired') {
    const n = -days;
    return n === 1 ? 'Seit gestern abgelaufen' : `Seit ${n} Tagen abgelaufen`;
  }
  if (days === 0) return 'Läuft heute ab';
  if (days === 1) return 'Läuft morgen ab';
  if (status === 'soon') return `Läuft in ${days} Tagen ab`;
  return `Haltbar bis ${formatDate(expiryIso)}`;
}

/**
 * Macht aus Tag, Monat, Jahr (Texte aus den Auswahlfeldern) ein Datum.
 * Ohne Tag gilt das Monatsende, ohne Monat das Jahresende – so ist es auf Packungen gemeint.
 * @returns {{iso: string, error: string}}  alles leer = kein Datum, kein Fehler
 */
export function dateFromParts(day, month, year) {
  if (!day && !month && !year) return { iso: '', error: '' };
  if (!year) return { iso: '', error: 'Bitte auch das Jahr auswählen.' };
  if (day && !month) return { iso: '', error: 'Bitte auch den Monat auswählen.' };
  const m = Number(month) || 12;
  const last = new Date(Date.UTC(Number(year), m, 0)).getUTCDate();
  const d = Number(day) || last;
  if (d > last) return { iso: '', error: `Diesen Tag gibt es nicht. Der Monat hat nur ${last} Tage.` };
  return { iso: `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, error: '' };
}
