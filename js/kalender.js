// Seite kalender.html: wird aus der Home-Bildschirm-App heraus in Safari geöffnet.
// Die Artikel stehen im URL-Fragment (#d=…), das nie an einen Server gesendet wird.
import { buildIcs } from './ics.js';
import { formatDate } from './dates.js';
import { decodePayload, prepareCalendarUrl, icsFile, ICS_FILENAME } from './calendar-delivery.js';
import { shareOrDownload, downloadBlob } from './share.js';

const content = document.getElementById('content');

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fail() {
  content.innerHTML = `<section class="card card-soon">
    <h2>Keine Termine gefunden</h2>
    <p>Bitte öffnen Sie die App <b>Notvorrat</b> und tippen Sie im Bereich <b>„Kalender“</b>
    auf <b>„Neue Erinnerungen zum Kalender hinzufügen“</b>.</p>
  </section>`;
}

async function main() {
  const m = /[#&]d=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (!m) { fail(); return; }
  let payload;
  try { payload = decodePayload(m[1]); } catch { fail(); return; }
  const { items, alarmDays } = payload;
  const ics = buildIcs(items, { alarmDays });

  // Service Worker in diesem (Safari-)Kontext registrieren, damit die Datei unter einer
  // echten Adresse mit dem Typ text/calendar ausgeliefert werden kann.
  if ('serviceWorker' in navigator) {
    try { await navigator.serviceWorker.register('./sw.js'); } catch { /* Fallback: Blob */ }
  }
  const primary = await prepareCalendarUrl(ics, { swTimeoutMs: 4000 });
  const blobUrl = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));

  content.innerHTML = `
    <section class="card card-info">
      <p class="summary-big">${items.length} ${items.length === 1 ? 'Termin' : 'Termine'}</p>
      <ul class="plain">${items.slice(0, 8).map((it) => `<li>${esc(it.name)} – ${formatDate(it.expiry)}</li>`).join('')}${items.length > 8 ? `<li>… und ${items.length - 8} weitere</li>` : ''}</ul>
      <a class="btn btn-block btn-primary btn-large" id="go" href="${esc(primary.url)}">Termine zum Kalender hinzufügen</a>
    </section>
    <section class="card">
      <h2>Danach</h2>
      <ol class="steps">
        <li>Tippen Sie oben rechts auf <b>„Alle hinzufügen“</b>.</li>
        <li>Wechseln Sie zurück zur App <b>Notvorrat</b> und tippen Sie dort auf <b>„Ja, hat geklappt“</b>.</li>
      </ol>
    </section>
    <details class="card">
      <summary>Hat nicht geklappt?</summary>
      <a class="btn btn-block btn-secondary" href="${esc(blobUrl)}">Andere Methode versuchen</a>
      <p class="hint">Oder die Datei teilen und im Teilen-Menü „Kalender“ bzw. „In Dateien sichern“ wählen:</p>
      <button class="btn btn-block btn-secondary" id="share">Datei teilen …</button>
      <button class="btn btn-block btn-link" id="dl">Datei herunterladen</button>
    </details>`;

  document.getElementById('share').addEventListener('click', () => shareOrDownload(icsFile(ics), { title: 'Notvorrat – Erinnerungen' }));
  document.getElementById('dl').addEventListener('click', () => downloadBlob(icsFile(ics), ICS_FILENAME));
  document.documentElement.dataset.ready = '1';
}

main();
