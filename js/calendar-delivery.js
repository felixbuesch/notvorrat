// Übergabe der .ics-Datei an den iPhone-Kalender.
//
// Weg 1 (bevorzugt): Die Datei wird unter einer echten Adresse der App ausgeliefert
//   (…/kalender.ics?t=…). Der Service Worker beantwortet diese Adresse mit dem Dateityp
//   text/calendar aus dem Cache – genau so, als käme sie von einem Server. Safari zeigt
//   dann die Kalendervorschau mit „Alle hinzufügen“.
// Weg 2 (Fallback): Blob-Adresse mit Dateityp text/calendar.
// Weg 3: Teilen-Menü (navigator.share mit Datei) bzw. Download – siehe share.js.
//
// Vom Home-Bildschirm (Standalone) aus wird die Seite kalender.html in Safari geöffnet
// (target="_blank"). Die Artikel reisen im URL-Fragment (#…) mit – das Fragment wird nie an
// einen Server geschickt. kalender.html baut daraus die .ics-Datei und nutzt Weg 1/2.

import { toBase64Url, fromBase64Url } from './share.js';

export const EXPORT_CACHE = 'notvorrat-export';
export const ICS_FILENAME = 'notvorrat-erinnerungen.ics';

/** Nur die für den Kalender nötigen Felder, möglichst kompakt. */
export function encodePayload(items, alarmDays) {
  const compact = items.map((it) => {
    const o = { i: it.id, n: it.name, e: it.expiry, c: it.category };
    if (it.location) o.l = it.location;
    if (it.calExport) o.s = it.calExport.seq;
    return o;
  });
  return toBase64Url(JSON.stringify({ v: 1, a: alarmDays, x: compact }));
}

export function decodePayload(str) {
  const data = JSON.parse(fromBase64Url(str));
  if (!data || data.v !== 1 || !Array.isArray(data.x)) throw new Error('Ungültige Daten');
  return {
    alarmDays: Number(data.a) || 14,
    items: data.x.map((o) => ({
      id: String(o.i), name: String(o.n), expiry: String(o.e), category: String(o.c || ''),
      location: o.l ? String(o.l) : '',
      calExport: typeof o.s === 'number' ? { seq: o.s } : undefined,
    })),
  };
}

export function kalenderPageUrl(payload) {
  return new URL(`kalender.html#d=${payload}`, document.baseURI).href;
}

function randomToken() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function swActive(timeoutMs) {
  if (!('serviceWorker' in navigator)) return false;
  if (navigator.serviceWorker.controller) return true;
  try {
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((r) => setTimeout(() => r(null), timeoutMs)),
    ]);
    return !!(reg && reg.active);
  } catch {
    return false;
  }
}

/**
 * Legt die .ics-Datei bereit und liefert eine Adresse, die man antippen kann.
 * @returns {Promise<{url: string, kind: 'sw'|'blob'}>}
 */
export async function prepareCalendarUrl(ics, { swTimeoutMs = 3000 } = {}) {
  if (window.caches && await swActive(swTimeoutMs)) {
    try {
      const cache = await caches.open(EXPORT_CACHE);
      for (const req of await cache.keys()) await cache.delete(req);
      const url = new URL(`kalender.ics?t=${randomToken()}`, document.baseURI).href;
      await cache.put(url, new Response(ics, {
        headers: { 'Content-Type': 'text/calendar; charset=utf-8' },
      }));
      return { url, kind: 'sw' };
    } catch { /* weiter mit Blob */ }
  }
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  return { url: URL.createObjectURL(blob), kind: 'blob' };
}

export function icsFile(ics) {
  return new File([ics], ICS_FILENAME, { type: 'text/calendar' });
}
