// Unit-Tests: Datumslogik, Farblogik an Grenzfällen, iCalendar-Format.
// Aufruf: npm run test:unit
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import {
  todayIso, daysBetween, addDays, expiryStatus, statusText, isValidIsoDate, formatDate,
} from '../js/dates.js';
import {
  buildIcs, escapeText, foldLine, itemsNeedingExport, markExported, triggerDaysBefore, calendarFingerprint,
} from '../js/ics.js';
import { encodePayload, decodePayload } from '../js/calendar-delivery.js';

const require = createRequire(import.meta.url);
const ICAL = require('ical.js');

// ---------------- Datum ----------------

test('todayIso rechnet in Europe/Berlin – Winterzeit (MEZ, UTC+1)', () => {
  assert.equal(todayIso(new Date('2026-01-15T22:59:59Z')), '2026-01-15');
  assert.equal(todayIso(new Date('2026-01-15T23:00:00Z')), '2026-01-16');
});

test('todayIso rechnet in Europe/Berlin – Sommerzeit (MESZ, UTC+2)', () => {
  assert.equal(todayIso(new Date('2026-07-01T21:59:59Z')), '2026-07-01');
  assert.equal(todayIso(new Date('2026-07-01T22:00:00Z')), '2026-07-02');
});

test('todayIso an Silvester um Mitternacht', () => {
  assert.equal(todayIso(new Date('2026-12-31T23:00:00Z')), '2027-01-01');
});

test('daysBetween ist unabhängig von Zeitumstellungen', () => {
  assert.equal(daysBetween('2026-03-28', '2026-03-30'), 2); // Umstellung auf Sommerzeit 29.03.
  assert.equal(daysBetween('2026-10-24', '2026-10-26'), 2); // Umstellung auf Winterzeit 25.10.
  assert.equal(daysBetween('2026-12-13', '2027-01-12'), 30);
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2); // Schaltjahr
});

test('addDays über Monats- und Jahresgrenzen', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('isValidIsoDate', () => {
  assert.ok(isValidIsoDate('2028-02-29'));
  assert.ok(!isValidIsoDate('2027-02-29'));
  assert.ok(!isValidIsoDate('2027-13-01'));
  assert.ok(!isValidIsoDate(''));
  assert.ok(!isValidIsoDate('05.03.2027'));
  assert.equal(formatDate('2027-03-05'), '05.03.2027');
});

// ---------------- Farblogik ----------------

const T = '2026-12-13';
test('Farblogik: gestern = rot (abgelaufen)', () => {
  assert.deepEqual(expiryStatus('2026-12-12', 30, T), { status: 'expired', days: -1 });
  assert.equal(statusText('2026-12-12', 30, T), 'Seit gestern abgelaufen');
  assert.equal(statusText('2026-12-03', 30, T), 'Seit 10 Tagen abgelaufen');
});
test('Farblogik: heute = orange (letzter Tag, noch nicht abgelaufen)', () => {
  assert.deepEqual(expiryStatus(T, 30, T), { status: 'soon', days: 0 });
  assert.equal(statusText(T, 30, T), 'Läuft heute ab');
});
test('Farblogik: morgen = orange', () => {
  assert.deepEqual(expiryStatus('2026-12-14', 30, T), { status: 'soon', days: 1 });
  assert.equal(statusText('2026-12-14', 30, T), 'Läuft morgen ab');
});
test('Farblogik: genau 30 Tage = orange, 31 Tage = grün', () => {
  assert.deepEqual(expiryStatus(addDays(T, 30), 30, T), { status: 'soon', days: 30 });
  assert.equal(statusText(addDays(T, 30), 30, T), 'Läuft in 30 Tagen ab');
  assert.deepEqual(expiryStatus(addDays(T, 31), 30, T), { status: 'ok', days: 31 });
  assert.equal(statusText(addDays(T, 31), 30, T), 'Haltbar bis 13.01.2027');
});
test('Farblogik: geänderte Warnschwelle (7 Tage)', () => {
  assert.equal(expiryStatus(addDays(T, 7), 7, T).status, 'soon');
  assert.equal(expiryStatus(addDays(T, 8), 7, T).status, 'ok');
});
test('Farblogik: ohne Datum', () => {
  assert.equal(expiryStatus('', 30, T).status, 'none');
  assert.equal(statusText('', 30, T), 'Ohne Ablaufdatum');
});

// ---------------- iCalendar ----------------

test('escapeText nach RFC 5545', () => {
  assert.equal(escapeText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
});

test('foldLine: max. 75 Oktette, Umlaute werden nicht zerteilt', () => {
  const long = `DESCRIPTION:${'Äpfel und Möhren in Gläsern für 10 Tage, '.repeat(6)}`;
  const folded = foldLine(long);
  const enc = new TextEncoder();
  for (const l of folded.split('\r\n')) assert.ok(enc.encode(l).length <= 75, `zu lang: ${l}`);
  assert.equal(folded.split('\r\n').map((l, i) => (i ? l.slice(1) : l)).join(''), long);
  assert.ok(!folded.includes('�'));
});

test('Erinnerungs-Zeitpunkte (9:00 Uhr)', () => {
  assert.equal(triggerDaysBefore(14), '-P13DT15H');
  assert.equal(triggerDaysBefore(7), '-P6DT15H');
  assert.equal(triggerDaysBefore(1), '-PT15H');
});

const items = [
  { id: 'a1b2', name: 'Mineralwasser, still', category: 'Getränke', quantity: 12, unit: 'Liter', expiry: '2027-01-12', location: 'Keller; Regal 2', note: '' },
  { id: 'c3d4', name: 'Ravioli (Dose) – Ä/Ö/Ü 🥫', category: 'Fertiggerichte', quantity: 4, unit: 'Stück', expiry: '2026-12-31', location: '', note: 'Lieblingssorte' },
];
const NOW = new Date('2026-12-13T10:00:00Z');

test('buildIcs: Struktur, CRLF, Zeilenlänge', () => {
  const ics = buildIcs(items, { alarmDays: 14, now: NOW });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'nur CRLF-Zeilenenden');
  const enc = new TextEncoder();
  for (const l of ics.split('\r\n')) assert.ok(enc.encode(l).length <= 75, `Zeile zu lang: ${l}`);
  for (const k of ['VERSION:2.0', 'PRODID:', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH']) assert.ok(ics.includes(k));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.equal((ics.match(/BEGIN:VALARM/g) || []).length, 4);
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20270112'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20270113'));
  assert.ok(ics.includes('DTSTART;VALUE=DATE:20261231'));
  assert.ok(ics.includes('DTEND;VALUE=DATE:20270101'), 'Jahreswechsel');
  assert.ok(ics.includes('UID:a1b2@notvorrat.app'));
  assert.ok(ics.includes('DTSTAMP:20261213T100000Z'));
  assert.ok(ics.includes('TRIGGER:-P13DT15H'));
  assert.ok(ics.includes('TRIGGER:PT9H'));
  assert.ok(ics.includes('SUMMARY:Notvorrat: Mineralwasser\\, still läuft ab'));
  assert.ok(ics.includes('LOCATION:Keller\\; Regal 2'));
});

test('buildIcs: mit ical.js (Mozilla) parsebar und inhaltlich korrekt', () => {
  const ics = buildIcs(items, { alarmDays: 14, now: NOW });
  const comp = new ICAL.Component(ICAL.parse(ics));
  const events = comp.getAllSubcomponents('vevent');
  assert.equal(events.length, 2);
  const ev = new ICAL.Event(events[1]);
  assert.equal(ev.summary, 'Notvorrat: Ravioli (Dose) – Ä/Ö/Ü 🥫 läuft ab');
  assert.equal(ev.uid, 'c3d4@notvorrat.app');
  assert.ok(ev.startDate.isDate, 'ganztägig');
  assert.equal(ev.startDate.toString(), '2026-12-31');
  assert.equal(ev.endDate.toString(), '2027-01-01');
  const alarms = events[1].getAllSubcomponents('valarm');
  assert.equal(alarms.length, 2);
  const triggers = alarms.map((a) => a.getFirstPropertyValue('trigger'));
  assert.equal(triggers[0].toSeconds(), -(13 * 86400 + 15 * 3600));
  assert.equal(triggers[1].toSeconds(), 9 * 3600);
  // Alarmzeit = 9:00 Uhr am 14. Tag vorher
  const alarmTime = ev.startDate.clone(); alarmTime.isDate = false; alarmTime.addDuration(triggers[0]);
  assert.equal(alarmTime.toString(), '2026-12-17T09:00:00');
  assert.match(ev.description, /Lagerort|Haltbar bis: 31\.12\.2026/);
});

test('Export-Merker: nur neue oder geänderte Artikel, keine Dubletten', () => {
  const today = '2026-12-13';
  let list = items.map((x) => ({ ...x }));
  assert.equal(itemsNeedingExport(list, 14, today).length, 2, 'anfangs alles neu');
  list = list.map((x) => markExported(x, 14, NOW));
  assert.equal(itemsNeedingExport(list, 14, today).length, 0, 'nach Export nichts mehr offen');
  // Menge verringern -> kein erneuter Export nötig
  list[0] = { ...list[0], quantity: 6 };
  assert.equal(itemsNeedingExport(list, 14, today).length, 0);
  // Ablaufdatum ändern -> erneut exportieren, gleiche UID, höhere SEQUENCE
  list[0] = { ...list[0], expiry: '2027-02-01' };
  const pending = itemsNeedingExport(list, 14, today);
  assert.deepEqual(pending.map((x) => x.id), ['a1b2']);
  const ics = buildIcs(pending, { alarmDays: 14, now: NOW });
  assert.ok(ics.includes('UID:a1b2@notvorrat.app'));
  assert.ok(ics.includes('SEQUENCE:1'));
  list[0] = markExported(list[0], 14, NOW);
  assert.equal(list[0].calExport.seq, 1);
  // neuer Artikel
  list.push({ id: 'e5f6', name: 'Reis', category: 'Trockenwaren', quantity: 1, unit: 'kg', expiry: '2027-06-01' });
  assert.deepEqual(itemsNeedingExport(list, 14, today).map((x) => x.id), ['e5f6']);
  // Erinnerungs-Vorlauf geändert -> alle neu
  assert.equal(itemsNeedingExport(list, 7, today).length, 3);
  // abgelaufene Artikel / ohne Datum bekommen keinen Termin
  list.push({ id: 'old', name: 'Alt', category: 'Sonstiges', quantity: 1, unit: 'Stück', expiry: '2026-12-12' });
  list.push({ id: 'nodate', name: 'Kerzen', category: 'Sonstiges', quantity: 1, unit: 'Stück', expiry: '' });
  assert.deepEqual(itemsNeedingExport(list, 14, today).map((x) => x.id), ['e5f6']);
  assert.notEqual(calendarFingerprint(list[0], 14), calendarFingerprint(list[0], 7));
});

test('Übergabe-Daten für Safari: Hin- und Rückweg identisch', () => {
  const exported = [markExported(items[0], 14, NOW), items[1]];
  const enc = encodePayload(exported, 14);
  assert.match(enc, /^[A-Za-z0-9_-]+$/, 'URL-sicher');
  const dec = decodePayload(enc);
  assert.equal(dec.alarmDays, 14);
  const a = buildIcs(exported, { alarmDays: 14, now: NOW });
  const b = buildIcs(dec.items, { alarmDays: 14, now: NOW });
  assert.equal(b, a, 'gleiche .ics-Datei aus beiden Wegen');
});

// ---------------- Optionaler Barcode-Scanner: Produktsuche ----------------
import { isValidGtin, mapCategory, buildName, parseOffResponse, lookupProduct } from '../js/product-lookup.js';

test('Barcode: Prüfziffer EAN-13, EAN-8, UPC-A', () => {
  assert.ok(isValidGtin('4008452011007'));
  assert.ok(!isValidGtin('4008452011008'));
  assert.ok(isValidGtin('96385074'));      // EAN-8
  assert.ok(isValidGtin('036000291452'));  // UPC-A
  assert.ok(!isValidGtin('12345'));
  assert.ok(!isValidGtin('40084520110a7'));
});

test('Barcode: Name und Kategorie aus Open Food Facts', () => {
  assert.equal(buildName({ name: 'Naturell', brand: 'Gerolsteiner, Bitburger', size: '1,5 l' }), 'Gerolsteiner Naturell (1,5 l)');
  assert.equal(buildName({ name: 'Gerolsteiner Naturell', brand: 'Gerolsteiner', size: '' }), 'Gerolsteiner Naturell');
  assert.equal(mapCategory(['en:beverages', 'en:waters']), 'Getränke');
  assert.equal(mapCategory(['en:plant-based-foods', 'en:pastas']), 'Trockenwaren');
  assert.equal(mapCategory(['en:canned-foods', 'en:canned-vegetables']), 'Konserven');
  assert.equal(mapCategory(['en:meals', 'en:ravioli']), 'Fertiggerichte');
  assert.equal(mapCategory(['en:baby-foods']), 'Babynahrung');
  assert.equal(mapCategory([], true), 'Hygiene/Medizin');
  assert.equal(mapCategory(['en:chocolates']), 'Sonstiges');
  assert.deepEqual(parseOffResponse({ status: 1, product: { product_name_de: 'Ravioli', brands: 'Maggi', quantity: '800 g', categories_tags: ['en:meals'] } }),
    { name: 'Maggi Ravioli (800 g)', category: 'Fertiggerichte', size: '800 g' });
  assert.equal(parseOffResponse({ status: 0 }), null);
});

test('Barcode: Suche – eigener Vorrat zuerst, dann online, sonst „nicht gefunden“/„offline“', async () => {
  const items = [{ barcode: '4008452011007', name: 'Mein Wasser', category: 'Getränke' }];
  const never = () => { throw new Error('darf nicht aufgerufen werden'); };
  assert.equal((await lookupProduct('4008452011007', { items, fetchFn: never })).status, 'local');
  const calls = [];
  const okFetch = async (url) => { calls.push(url); return { ok: true, json: async () => ({ status: 1, product: { product_name: 'Reis', brands: 'X', categories_tags: ['en:rices'] } }) }; };
  const r = await lookupProduct('96385074', { fetchFn: okFetch });
  assert.equal(r.status, 'found'); assert.equal(r.name, 'X Reis'); assert.equal(r.category, 'Trockenwaren');
  assert.match(calls[0], /^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/96385074\.json\?fields=/);
  const notFound = async () => ({ ok: false, json: async () => ({ status: 0 }) });
  assert.equal((await lookupProduct('96385074', { fetchFn: notFound })).status, 'notfound');
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  assert.equal((await lookupProduct('96385074', { fetchFn: offline })).status, 'offline');
});

test('Datum aus Tag, Monat und Jahr', async () => {
  const { dateFromParts } = await import('../js/dates.js');
  assert.deepEqual(dateFromParts('', '', ''), { iso: '', error: '' });
  assert.equal(dateFromParts('5', '8', '2027').iso, '2027-08-05');
  assert.equal(dateFromParts('', '2', '2028').iso, '2028-02-29'); // Schaltjahr
  assert.equal(dateFromParts('', '', '2028').iso, '2028-12-31');
  assert.match(dateFromParts('29', '2', '2027').error, /nur 28 Tage/);
  assert.match(dateFromParts('5', '', '2027').error, /Monat/);
  assert.match(dateFromParts('5', '8', '').error, /Jahr/);
});

test('Termin-Link: Tag des zuletzt übertragenen Termins', async () => {
  const { calendarDayUrl, exportedEvent } = await import('../js/ics.js');
  assert.equal(calendarDayUrl('2027-08-31'), 'calshow:841406400'); // auf dem iPhone bestätigt
  assert.equal(calendarDayUrl('2027-02-10'), 'calshow:823953600');
  const it = markExported({ id: 'a', name: 'Reis', expiry: '2027-08-31', category: 'Trockenwaren' }, 14);
  // Datum danach geändert, aber nicht neu übertragen: im Kalender steht noch der alte Tag
  assert.deepEqual(exportedEvent({ ...it, name: 'Reis neu', expiry: '2028-01-01' }), { name: 'Reis', date: '2027-08-31' });
  assert.equal(exportedEvent({ id: 'b', name: 'X', expiry: '2027-08-31' }), null);
});
