// Notvorrat – Hauptlogik der Oberfläche
import * as db from './db.js';
import {
  todayIso, isValidIsoDate, expiryStatus, statusText, formatDate, formatDateLong, daysBetween, dateFromParts,
} from './dates.js';
import {
  buildIcs, itemsNeedingExport, exportableItems, markExported, exportedEvent, calendarDayUrl,
} from './ics.js';
import { shareOrDownload, isStandalone, downloadBlob, canShareFile } from './share.js';
import {
  encodePayload, kalenderPageUrl, prepareCalendarUrl, icsFile, ICS_FILENAME,
} from './calendar-delivery.js';
import { BBK_GROUPS, BBK_SOURCE, scaledQuantity } from './bbk.js';

export const APP_VERSION = '1.8.1';

export const CATEGORIES = ['Getränke', 'Konserven', 'Trockenwaren', 'Fertiggerichte',
  'Babynahrung', 'Hygiene/Medizin', 'Sonstiges'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September',
  'Oktober', 'November', 'Dezember'];
export const UNITS = ['Stück', 'Liter', 'kg', 'Packungen'];

// scanner: optionaler Barcode-Scanner (abschaltbar in den Einstellungen, ausbaubar – siehe README)
const DEFAULT_SETTINGS = { warnDays: 30, alarmDays: 14, persons: 1, scanner: true, theme: 'light' };

const state = {
  items: [],
  settings: { ...DEFAULT_SETTINGS },
  lastBackupAt: null,       // ISO-Zeitstempel
  checklist: new Set(),     // abgehakte Einträge der BBK-Checkliste (Schlüssel)
  view: 'vorrat',
  search: '',
  category: '',
  sort: 'expiry',
  onlyAttention: false,
};

// ---------- Hilfsfunktionen ----------

const $ = (sel, root = document) => root.querySelector(sel);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function parseQuantity(v) {
  const n = Number(String(v ?? '').trim().replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : NaN;
}

function fmtQty(q) {
  return Number(q).toLocaleString('de-DE', { maximumFractionDigits: 2 });
}

function plural(n, one, many) { return n === 1 ? one : many; }

function today() { return todayIso(); }

function itemStatus(it) {
  return expiryStatus(it.expiry, state.settings.warnDays, today());
}

function counts() {
  let expired = 0, soon = 0;
  for (const it of state.items) {
    const s = itemStatus(it).status;
    if (s === 'expired') expired++;
    else if (s === 'soon') soon++;
  }
  return { expired, soon };
}

function sortItems(list) {
  const byName = (a, b) => a.name.localeCompare(b.name, 'de');
  const byExpiry = (a, b) => {
    const ea = isValidIsoDate(a.expiry) ? a.expiry : '9999-99-99';
    const eb = isValidIsoDate(b.expiry) ? b.expiry : '9999-99-99';
    return ea < eb ? -1 : ea > eb ? 1 : byName(a, b);
  };
  const sorted = [...list];
  if (state.sort === 'name') sorted.sort(byName);
  else if (state.sort === 'category') {
    sorted.sort((a, b) => (CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category)) || byExpiry(a, b));
  } else sorted.sort(byExpiry);
  return sorted;
}

function visibleItems() {
  const q = state.search.trim().toLocaleLowerCase('de');
  return sortItems(state.items.filter((it) => {
    if (state.category && it.category !== state.category) return false;
    if (state.onlyAttention && !['expired', 'soon'].includes(itemStatus(it).status)) return false;
    if (q) {
      const hay = `${it.name} ${it.location || ''} ${it.note || ''} ${it.category}`.toLocaleLowerCase('de');
      if (!hay.includes(q)) return false;
    }
    return true;
  }));
}

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

// ---------- Laden & Speichern ----------

async function load() {
  state.items = await db.getAllItems();
  state.settings = { ...DEFAULT_SETTINGS, ...(await db.getMeta('settings', {})) };
  window.setNotvorratTheme(state.settings.theme);
  state.lastBackupAt = await db.getMeta('lastBackupAt', null);
  state.checklist = new Set(await db.getMeta('checklist', []));
}

async function saveItem(item) {
  await db.putItem(item);
  const i = state.items.findIndex((x) => x.id === item.id);
  if (i >= 0) state.items[i] = item; else state.items.push(item);
}

async function removeItem(id) {
  await db.deleteItem(id);
  state.items = state.items.filter((x) => x.id !== id);
}

async function saveSettings() {
  await db.setMeta('settings', state.settings);
}

// ---------- Navigation ----------

const VIEW_TITLES = {
  vorrat: 'Mein Notvorrat', checkliste: 'Checkliste', kalender: 'Erinnerungen', einstellungen: 'Einstellungen',
};

function showView(view, { scroll = true } = {}) {
  state.view = view;
  for (const sec of document.querySelectorAll('.view')) sec.hidden = sec.id !== `view-${view}`;
  for (const b of document.querySelectorAll('.tabbar button')) {
    b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false');
  }
  $('#title').textContent = VIEW_TITLES[view];
  $('#title-small').textContent = VIEW_TITLES[view];
  render();
  if (scroll) window.scrollTo(0, 0);
}

// Nach links oder rechts wischen wechselt zum nächsten oder vorigen Bereich
const VIEW_ORDER = ['vorrat', 'checkliste', 'kalender', 'einstellungen'];
const SWIPE = { minDistance: 60, maxTime: 700, edge: 24 }; // edge: Bildschirmrand gehört der Zurück-Geste des iPhones

function bindSwipe() {
  let start = null;
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    start = null;
    if (e.touches.length !== 1 || !$('#sheet').hidden || document.querySelector('.scanner')) return;
    if (e.target.closest('.tabbar') || (window.visualViewport && window.visualViewport.scale > 1.01)) return;
    if (t.clientX < SWIPE.edge || t.clientX > window.innerWidth - SWIPE.edge) return;
    start = { x: t.clientX, y: t.clientY, time: Date.now() };
  }, { passive: true });
  document.addEventListener('touchcancel', () => { start = null; }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!start) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x; const dy = t.clientY - start.y;
    const slow = Date.now() - start.time > SWIPE.maxTime;
    start = null;
    // Nur klar waagerechtes, zügiges Wischen – normales Scrollen bleibt unberührt
    if (slow || Math.abs(dx) < SWIPE.minDistance || Math.abs(dx) < Math.abs(dy) * 2) return;
    const next = VIEW_ORDER[VIEW_ORDER.indexOf(state.view) + (dx < 0 ? 1 : -1)];
    if (!next) return;
    showView(next);
    const el = $(`#view-${next}`);
    el.classList.remove('from-left', 'from-right');
    void el.offsetWidth; // Animation neu starten
    el.classList.add(dx < 0 ? 'from-right' : 'from-left');
    el.addEventListener('animationend', () => el.classList.remove('from-left', 'from-right'), { once: true });
  }, { passive: true });
}

function render() {
  if (state.view === 'vorrat') renderVorrat();
  if (state.view === 'checkliste') renderCheckliste();
  if (state.view === 'kalender') renderKalender();
  if (state.view === 'einstellungen') renderEinstellungen();
}

// ---------- Ansicht: Vorrat ----------

// Eigene, schlichte Liniensymbole
const ICONS = {
  expired: '<path d="M12 7v6M12 16.6v.1"/>',
  soon: '<path d="M12 7v5.2l3.2 2"/>',
  ok: '<path d="M7.8 12.4l2.9 2.9 5.6-6.2"/>',
  none: '<path d="M8 12h8"/>',
};
function icon(name, cls = '') {
  return `<svg class="badge ${cls || `badge-${name}`}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
}

function summaryCard() {
  const { expired, soon } = counts();
  const w = state.settings.warnDays;
  if (expired === 0 && soon === 0) return ''; // Karte nur, wenn etwas abgelaufen ist oder bald abläuft
  const lines = [];
  if (expired > 0) lines.push(`<p class="hero-title">${expired} ${plural(expired, 'Artikel ist', 'Artikel sind')} abgelaufen</p>`);
  if (soon > 0) {
    lines.push(`<p class="${expired > 0 ? 'hero-second' : 'hero-title'}">${soon} ${plural(soon, 'Artikel läuft', 'Artikel laufen')} bald ab</p>`);
    if (expired === 0) lines.push(`<p>Heute oder in den nächsten ${w} Tagen.</p>`);
  }
  return `<section class="hero ${expired > 0 ? 'hero-expired' : 'hero-soon'} summary" aria-live="polite">
    ${lines.join('')}
    ${state.onlyAttention ? '' : '<button class="btn btn-hero" data-action="show-attention">Diese Artikel anzeigen</button>'}
  </section>`;
}

function itemCard(it) {
  const { status } = itemStatus(it);
  const meta = [`${fmtQty(it.quantity)} ${esc(it.unit)}`, esc(it.category)];
  if (it.location) meta.push(esc(it.location));
  // Bei „ok“ steht das Datum schon im Statustext
  const date = status === 'expired' || status === 'soon' ? ` <span class="item-date">(${formatDate(it.expiry)})</span>` : '';
  // Einfacher Countdown; abgelaufen = 0, ohne Datum gar nicht
  const left = status === 'none' ? '' : `<span class="days-left">Days left: ${Math.max(0, daysBetween(today(), it.expiry))}</span>`;
  return `<li class="item status-${status}">
    ${icon(status)}
    <div class="item-body">
      <h3 class="item-name">${esc(it.name)}</h3>
      <p class="item-status">${esc(statusText(it.expiry, state.settings.warnDays, today()))}${date}</p>
      ${left}
      <p class="item-meta">${meta.join(' · ')}</p>
      ${it.note ? `<p class="item-note">${esc(it.note)}</p>` : ''}
      <div class="text-actions">
        <button class="btn-text" data-action="consume" data-id="${esc(it.id)}">Verbraucht</button>
        <button class="btn-text" data-action="edit" data-id="${esc(it.id)}">Bearbeiten</button>
      </div>
    </div>
  </li>`;
}

const STATUS_HEADS = { expired: 'Abgelaufen', soon: 'Läuft bald ab', ok: 'Haltbar', none: 'Ohne Ablaufdatum' };

/** Abschnitte wie in einer iOS-Liste: nach Status, nach Kategorie oder alles zusammen. */
function sections(list) {
  if (state.sort === 'name') return [['Alle Artikel', list]];
  const out = [];
  for (const it of list) {
    const head = state.sort === 'category' ? it.category : STATUS_HEADS[itemStatus(it).status];
    if (!out.length || out[out.length - 1][0] !== head) out.push([head, []]);
    out[out.length - 1][1].push(it);
  }
  return out;
}

function listAreaHtml() {
  const list = visibleItems();
  if (state.items.length === 0) return '';
  const filterActive = state.onlyAttention
    ? `<div class="filter-note"><span>Nur abgelaufene und bald ablaufende</span>
       <button class="btn-text" data-action="reset-filter">Alle zeigen</button></div>` : '';
  if (list.length === 0) {
    return `${filterActive}<p class="empty">Keine passenden Artikel gefunden.</p>
      <button class="btn btn-block btn-secondary" data-action="reset-filter">Alle Artikel zeigen</button>`;
  }
  return filterActive + sections(list).map(([head, its]) => `
    <h2 class="section-head">${esc(head)} <span class="section-count">${its.length}</span></h2>
    <ul class="group items" aria-label="${esc(head)}">${its.map(itemCard).join('')}</ul>`).join('');
}

/** Nur die Liste neu zeichnen – das Suchfeld bleibt bestehen (Tastatur bleibt offen). */
function renderList() {
  const area = $('#list-area');
  if (area) area.innerHTML = listAreaHtml(); else renderVorrat();
}

function renderVorrat() {
  const catOptions = ['<option value="">Alle Kategorien</option>',
    ...CATEGORIES.map((c) => `<option ${c === state.category ? 'selected' : ''}>${esc(c)}</option>`)].join('');
  const sortOptions = [['expiry', 'Nach Datum'], ['name', 'Nach Name'], ['category', 'Nach Kategorie']]
    .map(([v, l]) => `<option value="${v}" ${v === state.sort ? 'selected' : ''}>${l}</option>`).join('');

  $('#view-vorrat').innerHTML = `
    ${summaryCard()}
    <button class="btn btn-block btn-primary btn-large add-btn" data-action="add">
      <svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Artikel hinzufügen</button>
    ${state.items.length ? `
    <div class="controls">
      <div class="search-wrap">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>
        <input type="search" id="search" aria-label="Suchen" value="${esc(state.search)}" placeholder="Suchen" autocomplete="off" enterkeyhint="search">
      </div>
      <div class="menus">
        <select id="filter-category" class="menu" aria-label="Kategorie">${catOptions}</select>
        <select id="sort" class="menu" aria-label="Sortieren nach">${sortOptions}</select>
      </div>
    </div>` : ''}
    <div id="list-area">${listAreaHtml()}</div>
  `;
}

// ---------- Bottom-Sheet / Dialoge ----------

// Offene Tastatur: Dialog auf den sichtbaren Bereich begrenzen, damit die Knöpfe nicht verdeckt sind
if (window.visualViewport) {
  const vv = window.visualViewport;
  const fit = () => {
    const covered = vv.scale > 1.01 ? 0 : Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    const el = $('#sheet');
    el.style.top = covered > 80 ? `${vv.offsetTop}px` : '';
    el.style.bottom = covered > 80 ? `${covered}px` : '';
    el.classList.toggle('keyboard', covered > 80);
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
}

let sheetResolve = null;
let lastFocus = null;

function openSheet(html, { onOpen } = {}) {
  const sheet = $('#sheet');
  lastFocus = document.activeElement;
  $('#toast').hidden = true; // eine alte Kurzmeldung darf keine Knöpfe verdecken
  $('#sheet-body').innerHTML = html;
  sheet.hidden = false;
  document.body.classList.add('sheet-open');
  $('#sheet-body').scrollTop = 0;
  const first = $('#sheet-body h2');
  if (first) { first.setAttribute('tabindex', '-1'); first.focus({ preventScroll: true }); }
  if (onOpen) onOpen($('#sheet-body'));
}

function closeSheet(value) {
  $('#sheet').hidden = true;
  $('#sheet-body').innerHTML = '';
  document.body.classList.remove('sheet-open');
  if (sheetResolve) { const r = sheetResolve; sheetResolve = null; r(value); }
  if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
}

/** Rückfrage mit großen, eindeutig beschrifteten Knöpfen. */
function confirmDialog({ title, text, ok = 'Ja', cancel = 'Abbrechen', danger = false }) {
  return new Promise((resolve) => {
    openSheet(`<h2>${esc(title)}</h2>
      ${text ? `<p>${text}</p>` : ''}
      <div class="btn-col">
        <button class="btn btn-block ${danger ? 'btn-danger' : 'btn-primary'}" data-sheet-result="1">${esc(ok)}</button>
        <button class="btn btn-block btn-secondary" data-sheet-result="0">${esc(cancel)}</button>
      </div>`);
    sheetResolve = (v) => resolve(v === '1');
  });
}

// ---------- Formular: Artikel anlegen / bearbeiten ----------

function knownLocations() {
  return [...new Set(state.items.map((i) => (i.location || '').trim()).filter(Boolean))].sort();
}

function openItemForm(item, { isNew = !item || !item.id } = {}) {
  const it = {
    name: '', category: 'Sonstiges', quantity: 1, unit: 'Stück', expiry: '', location: '', note: '',
    ...item,
  };
  const catOpts = CATEGORIES.map((c) => `<option ${c === it.category ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const unitOpts = UNITS.map((u) => `<option ${u === it.unit ? 'selected' : ''}>${esc(u)}</option>`).join('');
  const locOpts = knownLocations().map((l) => `<option value="${esc(l)}"></option>`).join('');

  const nameField = `
      <label class="field">
        <span class="label">Name <span class="req">(Pflicht)</span></span>
        <input name="name" type="text" value="${esc(it.name)}" required autocomplete="off" autocapitalize="sentences" enterkeyhint="next" placeholder="z. B. Mineralwasser">
        <span class="error" id="err-name" hidden>Bitte einen Namen eingeben.</span>
      </label>`;
  const quantityFields = `
      <div class="field-row">
        <label class="field">
          <span class="label">Menge</span>
          <input name="quantity" type="text" inputmode="decimal" value="${esc(fmtQty(it.quantity))}" autocomplete="off">
        </label>
        <label class="field">
          <span class="label">Einheit</span>
          <select name="unit" aria-label="Einheit">${unitOpts}</select>
        </label>
      </div>
      <span class="error" id="err-quantity" hidden>Bitte eine Zahl eingeben, z. B. 6 oder 1,5.</span>`;
  const [y0, m0, d0] = isValidIsoDate(it.expiry) ? it.expiry.split('-').map(Number) : [];
  const thisYear = Number(today().slice(0, 4));
  const years = Array.from({ length: Math.max(2060, thisYear + 15) - thisYear + 2 }, (_, i) => thisYear - 1 + i);
  if (y0 && !years.includes(y0)) { years.push(y0); years.sort((a, b) => a - b); }
  // Beschriftung liegt über dem leeren Feld, damit „Tag“ usw. nicht als Auswahl in der Liste steht
  const datePart = (name, label, list, selected) => `<div class="date-part date-${name}">
            <select name="${name}" aria-label="${label}">${list.map(([v, l]) => `<option value="${v}" ${v === selected ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <span class="date-empty" aria-hidden="true">${label}</span></div>`;
  const expiryField = `
      <div class="field" role="group" aria-labelledby="expiry-label">
        <span class="label" id="expiry-label">Haltbar bis (Ablaufdatum)</span>
        <div class="date-pill">
          ${datePart('day', 'Tag', Array.from({ length: 31 }, (_, i) => [i + 1, i + 1]), d0)}
          ${datePart('month', 'Monat', MONTHS.map((l, i) => [i + 1, l]), m0)}
          ${datePart('year', 'Jahr', years.map((y) => [y, y]), y0)}
        </div>
        <span class="error" id="err-expiry" hidden></span>
        <span class="hint" id="expiry-hint" aria-live="polite"></span>
      </div>
      <button type="button" class="btn btn-link" data-action="clear-date" hidden>Datum entfernen</button>`;
  const placeFields = `
      <label class="field">
        <span class="label">Lagerort <span class="opt">(freiwillig)</span></span>
        <input name="location" type="text" value="${esc(it.location)}" list="locations" autocomplete="off" placeholder="z. B. Keller, Regal links">
        <datalist id="locations">${locOpts}</datalist>
      </label>
      <label class="field">
        <span class="label">Notiz <span class="opt">(freiwillig)</span></span>
        <textarea name="note" rows="2">${esc(it.note)}</textarea>
      </label>`;

  // Neuer Artikel: ein Schritt pro Fenster, ohne Scrollen. Bearbeiten: alles auf einen Blick.
  const steps = [
    ['Was ist es?', `${state.settings.scanner ? `
      <button type="button" class="btn btn-block btn-secondary btn-large" data-action="scan">Barcode scannen</button>
      <p class="hint" id="scan-result" aria-live="polite">Oder den Namen selbst eintragen:</p>` : ''}${nameField}`],
    ['Wie viel ist es?', quantityFields],
    ['Wie lange haltbar?', expiryField],
    ['Welche Kategorie?', `<div class="choices" role="radiogroup" aria-label="Kategorie">${CATEGORIES.map((c) => `
      <label class="choice"><input type="radio" name="category" value="${esc(c)}" ${c === it.category ? 'checked' : ''}><span><b>${esc(c).replace('/', '/<wbr>')}</b></span></label>`).join('')}</div>`],
    ['Wo liegt es?', placeFields],
  ];
  const arrow = (d) => `<svg class="btn-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

  openSheet(isNew ? `
    <form id="item-form" class="wizard" novalidate>
      <div class="wizard-top">
        <span id="step-count" aria-live="polite"></span>
        <button type="button" class="btn-text" data-sheet-result="">Abbrechen</button>
      </div>
      <div class="bar" aria-hidden="true"><span id="step-bar"></span></div>
      ${steps.map(([title, html], n) => `<section class="step" ${n ? 'hidden' : ''}><h2 tabindex="-1">${title}</h2>${html}</section>`).join('')}
      <div class="wizard-nav">
        <button type="button" class="btn btn-secondary btn-large" data-action="step-back">${arrow('M15 5l-7 7 7 7')}Zurück</button>
        <button type="submit" class="btn btn-primary btn-large"><span id="step-next"></span>${arrow('M9 5l7 7-7 7')}</button>
      </div>
    </form>` : `
    <h2>Artikel bearbeiten</h2>
    <form id="item-form" novalidate>
      ${nameField}
      <label class="field">
        <span class="label">Kategorie</span>
        <select name="category" aria-label="Kategorie">${catOpts}</select>
      </label>
      ${quantityFields}${expiryField}${placeFields}
      <div class="btn-col">
        <button type="submit" class="btn btn-block btn-primary btn-large">Speichern</button>
        <button type="button" class="btn btn-block btn-secondary" data-sheet-result="">Abbrechen</button>
        <button type="button" class="btn btn-block btn-danger-outline" data-action="delete" data-id="${esc(it.id)}">Artikel löschen</button>
      </div>
    </form>`, {
    onOpen(root) {
      const form = $('#item-form', root);
      let scannedCode = null;
      // --- Schritte (nur beim Anlegen) ---
      const sections = [...root.querySelectorAll('.step')];
      let current = 0;
      const goTo = (n, focus = true) => {
        current = n;
        sections.forEach((el, i) => { el.hidden = i !== n; });
        const last = n === sections.length - 1;
        $('#step-count', root).textContent = `Neuer Artikel · Schritt ${n + 1} von ${sections.length}`;
        $('#step-bar', root).style.width = `${((n + 1) / sections.length) * 100}%`;
        $('#step-next', root).textContent = last ? 'Speichern' : 'Weiter';
        $('#step-next', root).nextElementSibling.toggleAttribute('hidden', last);
        $('[data-action="step-back"]', root).hidden = n === 0;
        if (focus) $('h2', sections[n]).focus({ preventScroll: true }); // schließt auch die Tastatur
        root.scrollTop = 0;
      };
      if (sections.length) {
        goTo(0, false);
        $('[data-action="step-back"]', root).addEventListener('click', () => goTo(current - 1));
      }
      // --- optionaler Barcode-Scanner (Modul wird erst beim Antippen geladen) ---
      const scanBtn = $('[data-action="scan"]', root);
      if (scanBtn) {
        scanBtn.addEventListener('click', async () => {
          const out = $('#scan-result', root);
          let res;
          try {
            const { openScanner } = await import('./scanner.js');
            res = await openScanner({ items: state.items });
          } catch {
            out.textContent = 'Der Scanner konnte nicht geladen werden. Bitte den Namen selbst eintragen.';
            return;
          }
          if (!res) return;
          scannedCode = res.code;
          const r = res.result;
          if (r.status === 'found' || r.status === 'local') {
            form.elements.name.value = r.name;
            if (CATEGORIES.includes(r.category)) form.elements.category.value = r.category;
            out.innerHTML = r.status === 'local'
              ? `<b>Diesen Artikel haben Sie schon im Vorrat.</b> Tippen Sie auf <b>Weiter</b>.`
              : `<b>Gefunden.</b> Stimmt der Name? Dann auf <b>Weiter</b> tippen.`;
          } else {
            out.innerHTML = r.status === 'offline'
              ? '<b>Kein Internet.</b> Der Name konnte nicht gesucht werden. Bitte selbst eintragen.'
              : '<b>Produkt nicht gefunden.</b> Bitte den Namen selbst eintragen.';
          }
          out.classList.add('scan-result');
          $('#err-name', root).hidden = true;
          if (form.elements.name.value) $('[type="submit"]', form).focus(); else form.elements.name.focus();
        });
      }
      // Menge: beim Antippen ist die Vorgabe markiert, die erste Ziffer ersetzt sie (aus 1 wird 4, nicht 14)
      const qtyInput = form.elements.quantity;
      let fresh = false;
      const selectQty = () => qtyInput.setSelectionRange(0, qtyInput.value.length);
      qtyInput.addEventListener('focus', () => { fresh = true; selectQty(); setTimeout(() => { if (fresh) selectQty(); }, 0); });
      qtyInput.addEventListener('click', () => { if (fresh) selectQty(); }); // iOS setzt den Cursor erst beim Antippen
      qtyInput.addEventListener('pointerdown', () => { if (document.activeElement === qtyInput) fresh = false; }); // zweites Antippen: Cursor frei setzen
      qtyInput.addEventListener('beforeinput', (e) => {
        if (fresh && e.inputType.startsWith('insert')) selectQty();
        fresh = false;
      });
      const dateParts = ['day', 'month', 'year'].map((n) => form.elements[n]);
      if (!y0) dateParts.forEach((el) => { el.selectedIndex = -1; }); // noch nichts ausgewählt
      const readDate = () => dateFromParts(...dateParts.map((el) => el.value));
      const showDate = () => {
        const { iso } = readDate();
        const [d, m, y] = dateParts.map((el) => el.value);
        dateParts.forEach((el) => { el.nextElementSibling.hidden = !!el.value; });
        $('#err-expiry', root).hidden = true;
        $('[data-action="clear-date"]', root).hidden = !(d || m || y);
        $('#expiry-hint', root).textContent = iso && !d
          ? `Ohne ${m ? 'Tag' : 'Tag und Monat'} gilt das Ende: ${formatDate(iso)}.`
          : 'Steht auf der Packung. Fehlt dort der Tag, einfach leer lassen. Ohne Datum: alles leer lassen.';
      };
      dateParts.forEach((el) => el.addEventListener('change', showDate));
      $('[data-action="clear-date"]', root).addEventListener('click', () => {
        dateParts.forEach((el) => { el.selectedIndex = -1; });
        showDate();
      });
      showDate();
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = form.elements.name.value.trim();
        const qty = parseQuantity(form.elements.quantity.value);
        const { iso: expiry, error: dateError } = readDate();
        const wizard = sections.length > 0;
        // Im Schritt-Ablauf nur prüfen, was gerade zu sehen ist
        if (!wizard || current === 0) $('#err-name', root).hidden = !!name;
        if (!wizard || current === 1) $('#err-quantity', root).hidden = !Number.isNaN(qty);
        if (!name) { form.elements.name.focus(); return; }
        if (Number.isNaN(qty) && (!wizard || current >= 1)) { form.elements.quantity.focus(); return; }
        if (dateError && (!wizard || current >= 2)) {
          $('#err-expiry', root).textContent = dateError;
          $('#err-expiry', root).hidden = false;
          dateParts.find((el) => !el.value)?.focus();
          return;
        }
        if (wizard && current < sections.length - 1) { goTo(current + 1); return; }
        if (form.dataset.saving) return; // doppeltes Tippen legt keinen zweiten Artikel an
        form.dataset.saving = '1';
        const now = new Date().toISOString();
        const saved = {
          ...it,
          id: it.id || db.newId(),
          name,
          category: form.elements.category.value,
          quantity: qty,
          unit: form.elements.unit.value,
          expiry,
          location: form.elements.location.value.trim(),
          note: form.elements.note.value.trim(),
          ...(scannedCode ? { barcode: scannedCode } : {}),
          createdAt: it.createdAt || now,
          updatedAt: now,
        };
        await saveItem(saved);
        if (isNew && saved.bbkKey && !state.checklist.has(saved.bbkKey)) await setChecked(saved.bbkKey, true);
        closeSheet();
        toast(isNew ? `„${saved.name}“ wurde hinzugefügt.` : 'Änderungen gespeichert.');
        if (state.view !== 'vorrat') render(); else renderVorrat();
      });
    },
  });
}

/** Nach dem Entfernen: Steht noch ein künftiger Termin im Kalender, beim Löschen helfen. Sonst kurze Meldung. */
function afterRemove(it, message) {
  const ev = exportedEvent(it);
  if (!ev || ev.date < today()) { toast(message); return; }
  openSheet(`<h2>Auch den Termin löschen?</h2>
    <p>${esc(message)} Im Kalender steht noch der Termin am <b>${formatDate(ev.date)}</b>. Löschen Sie ihn, sonst erinnert Ihr iPhone Sie weiter daran.</p>
    <ol class="steps">
      <li>Tippen Sie auf <b>„Kalender öffnen“</b>.</li>
      <li>Tippen Sie auf <b>„Notvorrat: ${esc(ev.name)} läuft ab“</b>.</li>
      <li>Tippen Sie auf <b>„Löschen“</b>.</li>
    </ol>
    <div class="btn-col">
      <a class="btn btn-block btn-primary btn-large" id="open-calendar-day" href="${calendarDayUrl(ev.date)}">Kalender öffnen</a>
      <button type="button" class="btn btn-block btn-secondary" data-sheet-result="">Fertig</button>
    </div>`);
}

async function deleteWithConfirm(id) {
  const it = state.items.find((x) => x.id === id);
  if (!it) return;
  const ok = await confirmDialog({
    title: 'Artikel löschen?',
    text: `Möchten Sie <b>„${esc(it.name)}“</b> wirklich löschen? Das kann nicht rückgängig gemacht werden.`,
    ok: 'Ja, löschen', cancel: 'Nein, behalten', danger: true,
  });
  if (!ok) return;
  await removeItem(id);
  render();
  afterRemove(it, `„${it.name}“ wurde gelöscht.`);
}

// ---------- Verbraucht / Menge verringern ----------

function openConsume(id) {
  const it = state.items.find((x) => x.id === id);
  if (!it) return;
  const step = (it.unit === 'Liter' || it.unit === 'kg') ? 0.5 : 1;
  let value = it.quantity;
  openSheet(`
    <h2>${esc(it.name)}</h2>
    <p>Wie viel ist <b>noch da</b>? Tippen Sie auf <b>Minus</b>, wenn Sie etwas verbraucht haben.</p>
    <div class="stepper" role="group" aria-label="Menge">
      <button type="button" class="btn btn-step" data-step="-1" aria-label="Weniger">−</button>
      <output id="consume-value" aria-live="polite"></output>
      <button type="button" class="btn btn-step" data-step="1" aria-label="Mehr">+</button>
    </div>
    <div class="btn-col">
      <button type="button" class="btn btn-block btn-primary btn-large" data-action="consume-save">Speichern</button>
      <button type="button" class="btn btn-block btn-danger-outline" data-action="consume-all">Alles verbraucht – Artikel entfernen</button>
      <button type="button" class="btn btn-block btn-secondary" data-sheet-result="">Abbrechen</button>
    </div>`, {
    onOpen(root) {
      const out = $('#consume-value', root);
      const show = () => { out.textContent = `${fmtQty(value)} ${it.unit}`; };
      show();
      root.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
        value = Math.max(0, Math.round((value + Number(b.dataset.step) * step) * 1000) / 1000);
        show();
      }));
      $('[data-action="consume-save"]', root).addEventListener('click', async () => {
        if (value === 0) {
          closeSheet();
          const ok = await confirmDialog({
            title: 'Nichts mehr da?',
            text: `Soll <b>„${esc(it.name)}“</b> aus der Liste entfernt werden?`,
            ok: 'Ja, entfernen', cancel: 'Nein, mit Menge 0 behalten', danger: true,
          });
          if (ok) await removeItem(it.id);
          else await saveItem({ ...it, quantity: 0, updatedAt: new Date().toISOString() });
          render();
          if (ok) afterRemove(it, `„${it.name}“ wurde entfernt.`);
          return;
        }
        await saveItem({ ...it, quantity: value, updatedAt: new Date().toISOString() });
        closeSheet();
        toast(`Noch da: ${fmtQty(value)} ${it.unit}`);
        render();
      });
      $('[data-action="consume-all"]', root).addEventListener('click', async () => {
        closeSheet();
        const ok = await confirmDialog({
          title: 'Alles verbraucht?',
          text: `<b>„${esc(it.name)}“</b> wird aus der Liste entfernt.`,
          ok: 'Ja, entfernen', cancel: 'Abbrechen', danger: true,
        });
        if (!ok) return;
        await removeItem(it.id);
        render();
        afterRemove(it, `„${it.name}“ wurde entfernt.`);
      });
    },
  });
}

// ---------- Ansicht: Checkliste ----------

async function setChecked(key, on) {
  if (on) state.checklist.add(key); else state.checklist.delete(key);
  await db.setMeta('checklist', [...state.checklist]);
}

function renderCheckliste() {
  const persons = state.settings.persons;
  const total = BBK_GROUPS.reduce((n, g) => n + g.items.length, 0);
  const doneAll = BBK_GROUPS.reduce((n, g) => n + g.items.filter((bi) => state.checklist.has(bi.key)).length, 0);
  const pct = Math.round((doneAll / total) * 100);

  const groups = BBK_GROUPS.map((g, gi) => {
    const rows = g.items.map((bi, ii) => {
      const checked = state.checklist.has(bi.key);
      const inStock = state.items.some((it) => it.bbkKey === bi.key);
      const q = scaledQuantity(bi, g, persons);
      return `<li class="check-item ${checked ? 'done' : ''}">
        <label class="check-label">
          <input type="checkbox" class="check-box" data-key="${esc(bi.key)}" ${checked ? 'checked' : ''}>
          <span class="check-text">
            <span class="check-name">${esc(bi.name)}</span>
            <span class="check-qty">Empfehlung: ${fmtQty(q)} ${esc(bi.unit)}${inStock ? ' · im Vorrat eingetragen' : ''}</span>
          </span>
        </label>
        <button class="btn btn-secondary btn-small" data-action="take-bbk" data-g="${gi}" data-i="${ii}"
          aria-label="${esc(bi.name)} in den Vorrat eintragen">Eintragen</button>
      </li>`;
    }).join('');
    const done = g.items.filter((bi) => state.checklist.has(bi.key)).length;
    return `<h2 class="section-head">${esc(g.title)} <span class="section-count">${done}/${g.items.length}</span></h2>
      <p class="section-note">${esc(g.hint)}</p>
      <ul class="group check-list">${rows}</ul>`;
  }).join('');

  $('#view-checkliste').innerHTML = `
    <section class="card">
      <p class="progress" id="check-total">${doneAll} von ${total} abgehakt</p>
      <div class="bar" role="progressbar" aria-label="Fortschritt" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${doneAll}"><span style="width:${pct}%"></span></div>
      <p>Empfohlen für <b>10 Tage</b> und <b>${persons} ${plural(persons, 'Person', 'Personen')}</b>. Haken Sie ab, was Sie zu Hause haben.</p>
      <p>Mit <b>„Eintragen“</b> kommt ein Artikel mit Ablaufdatum in Ihren Vorrat.</p>
      <button class="btn btn-block btn-secondary" data-action="goto-settings">Personenzahl ändern</button>
    </section>
    ${groups}
    ${doneAll ? '<button class="btn btn-block btn-secondary" data-action="reset-checklist">Alle Haken entfernen</button>' : ''}
    <p class="source">${esc(BBK_SOURCE)}. Die Mengen sind Richtwerte.</p>`;
}

function takeBbk(gi, ii) {
  const g = BBK_GROUPS[gi]; const bi = g.items[ii];
  openItemForm({
    name: bi.name, category: bi.category, unit: bi.unit,
    quantity: scaledQuantity(bi, g, state.settings.persons), bbkKey: bi.key,
  }, { isNew: true });
}

// ---------- Ansicht: Kalender ----------

function calendarMock() {
  // Nachbildung dessen, was das iPhone zeigt – als „Screenshot-Hinweis“.
  return `<figure class="mock" aria-label="So sieht das Fenster auf dem iPhone ungefähr aus">
    <div class="mock-phone">
      <div class="mock-bar"><span>Abbrechen</span><b class="mock-highlight">Alle hinzufügen</b></div>
      <div class="mock-row">Notvorrat: Mineralwasser läuft ab</div>
      <div class="mock-row">Notvorrat: Reis läuft ab</div>
      <div class="mock-row mock-faint">…</div>
    </div>
    <figcaption>So ungefähr sieht es aus. Tippen Sie oben rechts auf <b>„Alle hinzufügen“</b>.</figcaption>
  </figure>`;
}

function renderKalender() {
  const pending = itemsNeedingExport(state.items, state.settings.alarmDays, today());
  const all = exportableItems(state.items, today());
  const a = state.settings.alarmDays;
  const statusHtml = all.length === 0
    ? '<p class="hero-title">Noch keine Termine</p><p>Tragen Sie zuerst Artikel mit einem Ablaufdatum ein.</p>'
    : pending.length === 0
      ? `<p class="hero-title">Alle Erinnerungen sind im Kalender</p><p>${all.length} Artikel mit Erinnerung.</p>`
      : `<p class="hero-title">${pending.length} ${plural(pending.length, 'Artikel ist', 'Artikel sind')} neu oder geändert</p>
         <ul>${pending.slice(0, 6).map((it) => `<li>${esc(it.name)} – ${formatDate(it.expiry)}</li>`).join('')}${pending.length > 6 ? `<li>… und ${pending.length - 6} weitere</li>` : ''}</ul>`;

  $('#view-kalender').innerHTML = `
    <section class="hero ${pending.length ? 'hero-soon' : 'hero-ok'}">
      ${statusHtml}
      <button class="btn btn-hero btn-large" data-action="export-new" ${pending.length ? '' : 'disabled'}>Neue Erinnerungen zum Kalender hinzufügen</button>
    </section>
    <p class="section-note after-hero">Ihr iPhone erinnert Sie <b>${a} Tage vorher</b> und <b>am Ablauftag</b>, jeweils um 9 Uhr.</p>
    <h2 class="section-head">So geht es</h2>
    <section class="card">
      <ol class="steps">
        <li>Tippen Sie oben auf <b>„Neue Erinnerungen zum Kalender hinzufügen“</b>.</li>
        <li>Es öffnet sich ein Fenster mit Ihren Terminen. Tippen Sie oben rechts auf <b>„Alle hinzufügen“</b>.</li>
        <li>Wechseln Sie zurück zur App Notvorrat und tippen Sie auf <b>„Ja, hat geklappt“</b>.</li>
      </ol>
      ${calendarMock()}
    </section>
    <p class="section-note after-hero">Artikel verbraucht? Wenn Sie ihn aus dem Vorrat entfernen, hilft die App beim Löschen des Termins.</p>
    <details class="card">
      <summary>Weitere Möglichkeiten</summary>
      <p>Falls Termine im Kalender fehlen, können Sie alle Erinnerungen noch einmal übergeben.
      Bereits vorhandene Termine werden dabei normalerweise aktualisiert und nicht verdoppelt.</p>
      <button class="btn btn-block btn-secondary" data-action="export-all" ${all.length ? '' : 'disabled'}>Alle Erinnerungen noch einmal übergeben</button>
    </details>`;
}

/** Ablauf: Datei vorbereiten → übergeben → nachfragen, ob es geklappt hat. */
async function startExport(items) {
  if (items.length === 0) return;
  const alarmDays = state.settings.alarmDays;
  const ics = buildIcs(items, { alarmDays });
  const standalone = isStandalone();

  openSheet(`<h2>Erinnerungen übergeben</h2><p>Einen Moment bitte …</p>`);
  let primaryHref; let primaryTarget = '';
  if (standalone) {
    // Vom Home-Bildschirm: in Safari öffnen (dort funktioniert die Kalendervorschau zuverlässig).
    primaryHref = kalenderPageUrl(encodePayload(items, alarmDays));
    primaryTarget = 'target="_blank" rel="noopener"';
  } else {
    primaryHref = (await prepareCalendarUrl(ics)).url;
  }
  const n = items.length;

  openSheet(`
    <h2>Erinnerungen übergeben</h2>
    <p>${n} ${plural(n, 'Termin wird', 'Termine werden')} an Ihren Kalender übergeben.</p>
    <ol class="steps">
      <li>Tippen Sie auf <b>„Zum Kalender“</b>.${standalone ? ' Safari öffnet sich. Tippen Sie dort auf <b>„Termine zum Kalender hinzufügen“</b>.' : ''}</li>
      <li>Tippen Sie oben rechts auf <b>„Alle hinzufügen“</b>.</li>
      <li>Kommen Sie hierher zurück und tippen Sie auf <b>„Ja, hat geklappt“</b>.</li>
    </ol>
    <a class="btn btn-block btn-primary btn-large" id="cal-go" href="${esc(primaryHref)}" ${primaryTarget}>Zum Kalender</a>
    <div id="cal-confirm" class="btn-col">
      <p class="question">Sind die Termine jetzt im Kalender?</p>
      <button class="btn btn-block btn-ok" data-action="cal-yes">Ja, hat geklappt</button>
      <button class="btn btn-block btn-secondary" data-action="cal-no">Nein, hat nicht geklappt</button>
    </div>
    <div id="cal-alt" hidden>
      <h3>Andere Möglichkeiten</h3>
      <p>1. <b>Teilen:</b> Im Teilen-Menü <b>„Kalender“</b> wählen, falls vorhanden. Sonst <b>„In Dateien sichern“</b>,
      dann die App <b>Dateien</b> öffnen, die Datei <b>${ICS_FILENAME}</b> antippen und <b>„Alle hinzufügen“</b> wählen.</p>
      <button class="btn btn-block btn-primary" data-action="cal-share">Datei teilen …</button>
      ${standalone ? `<p>2. <b>Direkt hier öffnen:</b></p><button class="btn btn-block btn-secondary" data-action="cal-inapp">Kalenderdatei hier öffnen</button>` : ''}
      <p>${standalone ? '3' : '2'}. <b>Herunterladen:</b> Die Datei landet im Ordner „Downloads“ der App Dateien.</p>
      <button class="btn btn-block btn-secondary" data-action="cal-download">Datei herunterladen</button>
    </div>
    <button class="btn btn-block btn-link" data-sheet-result="">Abbrechen</button>`, {
    onOpen(root) {
      $('[data-action="cal-yes"]', root).addEventListener('click', async () => {
        const updated = items.map((it) => markExported(state.items.find((x) => x.id === it.id) || it, alarmDays));
        await db.putItems(updated);
        for (const u of updated) {
          const i = state.items.findIndex((x) => x.id === u.id);
          if (i >= 0) state.items[i] = u;
        }
        closeSheet();
        toast('Prima! Die Erinnerungen sind gespeichert.');
        render();
      });
      $('[data-action="cal-no"]', root).addEventListener('click', () => {
        $('#cal-alt', root).hidden = false;
        $('#cal-alt', root).scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      $('[data-action="cal-share"]', root).addEventListener('click', async () => {
        const res = await shareOrDownload(icsFile(ics), { title: 'Notvorrat – Erinnerungen' });
        if (res === 'downloaded') toast('Die Datei wurde heruntergeladen.');
      });
      $('[data-action="cal-download"]', root).addEventListener('click', () => {
        downloadBlob(icsFile(ics), ICS_FILENAME);
      });
      const inapp = $('[data-action="cal-inapp"]', root);
      if (inapp) {
        inapp.addEventListener('click', async () => {
          const { url } = await prepareCalendarUrl(ics);
          window.location.href = url;
        });
      }
    },
  });
}

// ---------- Ansicht: Einstellungen & Sicherung ----------

function selectOptions(values, current, label) {
  return values.map((v) => `<option value="${v}" ${v === current ? 'selected' : ''}>${label(v)}</option>`).join('');
}

function renderEinstellungen() {
  const s = state.settings;
  let backupInfo = 'Sie haben noch keine Sicherung gemacht.';
  if (state.lastBackupAt) {
    const d = daysBetween(state.lastBackupAt.slice(0, 10), today());
    backupInfo = `Letzte Sicherung: <b>${formatDate(state.lastBackupAt.slice(0, 10))}</b> (${d === 0 ? 'heute' : d === 1 ? 'gestern' : `vor ${d} Tagen`}).`;
  }
  const warnValues = [...new Set([7, 14, 30, 45, 60, 90, s.warnDays])].sort((a, b) => a - b);
  const alarmValues = [...new Set([3, 7, 14, 21, 30, s.alarmDays])].sort((a, b) => a - b);

  $('#view-einstellungen').innerHTML = `
    <h2 class="section-head first">Checkliste</h2>
    <div class="group">
      <label class="row"><span class="row-text">Personen im Haushalt</span>
        <select id="set-persons" aria-label="Personen im Haushalt">${selectOptions([1, 2, 3, 4, 5, 6], s.persons, (v) => String(v))}</select></label>
    </div>

    <h2 class="section-head">Darstellung</h2>
    <div class="group">
      <label class="row"><span class="row-text">Hell oder dunkel</span>
        <select id="set-theme" aria-label="Hell oder dunkel">${[['light', 'Hell'], ['dark', 'Dunkel'], ['auto', 'Wie iPhone']]
          .map(([v, l]) => `<option value="${v}" ${v === s.theme ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    </div>

    <h2 class="section-head">Farben in der Liste</h2>
    <div class="group">
      <div class="row">${icon('expired')}<span class="row-text">Abgelaufen</span></div>
      <div class="row">${icon('soon')}<span class="row-text">Läuft heute oder bald ab</span></div>
      <div class="row">${icon('ok')}<span class="row-text">Alles in Ordnung</span></div>
    </div>

    <h2 class="section-head">Erinnern und markieren</h2>
    <div class="group">
      <label class="row"><span class="row-text">Kalender-Erinnerung<span class="row-sub">vor dem Ablaufdatum</span></span>
        <select id="set-alarm" aria-label="Erinnern vor dem Ablaufdatum">${selectOptions(alarmValues, s.alarmDays, (v) => `${v} Tage`)}</select></label>
      <label class="row"><span class="row-text">„Läuft bald ab“<span class="row-sub">vor dem Ablauf gelb markieren</span></span>
        <select id="set-warn" aria-label="Gelb markieren, wenn ein Artikel abläuft innerhalb von">${selectOptions(warnValues, s.warnDays, (v) => `${v} Tage`)}</select></label>
    </div>
    <p class="section-note after-hero">Nach einer Änderung der Kalender-Erinnerung bitte die Erinnerungen im Bereich „Kalender“ neu übergeben.</p>

    <h2 class="section-head">Barcode-Scanner</h2>
    <div class="group">
      <label class="row"><span class="row-text">Knopf <b>„Barcode scannen“</b> beim Hinzufügen anzeigen</span>
        <input type="checkbox" class="check-box switch" id="set-scanner" ${s.scanner ? 'checked' : ''}></label>
    </div>
    <p class="section-note after-hero">Der Scanner sucht den Produktnamen. Dafür wird nur die Nummer des Strichcodes an die freie Datenbank
      Open Food Facts geschickt. Das Ablaufdatum tragen Sie immer selbst ein.</p>

    <h2 class="section-head">Datensicherung</h2>
    <section class="card" id="backup-section">
      <p>${backupInfo}</p>
      <button class="btn btn-block btn-primary btn-large" data-action="backup">Sicherung erstellen</button>
      <p class="hint">Danach im Teilen-Menü <b>„In Dateien sichern“</b> antippen, <b>iCloud Drive</b> wählen und <b>„Sichern“</b> antippen.</p>
      <label class="btn btn-block btn-secondary file-btn">
        Sicherung wiederherstellen …
        <input type="file" id="restore-input" accept=".json,application/json">
      </label>
      <p class="hint">Achtung: Beim Wiederherstellen wird die aktuelle Liste ersetzt.</p>
    </section>

    <h2 class="section-head">Hilfe</h2>
    <section class="card">
      <a class="btn btn-block btn-secondary" href="anleitung.html">Anleitung anzeigen</a>
    </section>
    <p class="section-note after-hero">Alle Daten bleiben auf diesem iPhone. Die App funktioniert auch ohne Internet. Version ${APP_VERSION}</p>`;
}

async function makeBackup() {
  const data = {
    app: 'notvorrat',
    format: 1,
    exportedAt: new Date().toISOString(),
    settings: state.settings,
    checklist: [...state.checklist],
    items: state.items,
  };
  const name = `notvorrat-sicherung-${today()}.json`;
  const file = new File([JSON.stringify(data, null, 2)], name, { type: 'application/json' });
  const res = await shareOrDownload(file, { title: 'Notvorrat – Sicherung' });
  if (res === 'cancelled') { toast('Sicherung abgebrochen.'); return; }
  state.lastBackupAt = new Date().toISOString();
  await db.setMeta('lastBackupAt', state.lastBackupAt);
  toast(res === 'downloaded' ? 'Sicherung wurde heruntergeladen.' : 'Sicherung erstellt. Danke!');
  render();
}

/** Prüft und bereinigt eine Sicherungsdatei. Wirft bei ungültigem Inhalt. */
export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Die Datei ist keine gültige Sicherung.'); }
  if (!data || data.app !== 'notvorrat' || !Array.isArray(data.items)) {
    throw new Error('Diese Datei ist keine Notvorrat-Sicherung.');
  }
  const items = data.items.filter((x) => x && typeof x.name === 'string' && x.name.trim()).map((x) => {
    const q = typeof x.quantity === 'number' ? x.quantity : parseQuantity(x.quantity);
    return {
      ...x,
      id: typeof x.id === 'string' && x.id ? x.id : db.newId(),
      name: x.name.trim(),
      category: CATEGORIES.includes(x.category) ? x.category : 'Sonstiges',
      unit: UNITS.includes(x.unit) ? x.unit : 'Stück',
      quantity: Number.isFinite(q) && q >= 0 ? q : 1,
      expiry: isValidIsoDate(x.expiry) ? x.expiry : '',
      location: typeof x.location === 'string' ? x.location : '',
      note: typeof x.note === 'string' ? x.note : '',
    };
  });
  const s = data.settings || {};
  const settings = {
    warnDays: Number.isInteger(s.warnDays) && s.warnDays > 0 ? s.warnDays : DEFAULT_SETTINGS.warnDays,
    alarmDays: Number.isInteger(s.alarmDays) && s.alarmDays > 0 ? s.alarmDays : DEFAULT_SETTINGS.alarmDays,
    persons: Number.isInteger(s.persons) && s.persons > 0 ? s.persons : DEFAULT_SETTINGS.persons,
    scanner: typeof s.scanner === 'boolean' ? s.scanner : DEFAULT_SETTINGS.scanner,
    theme: ['light', 'dark', 'auto'].includes(s.theme) ? s.theme : DEFAULT_SETTINGS.theme,
  };
  const checklist = Array.isArray(data.checklist) ? data.checklist.filter((k) => typeof k === 'string') : [];
  return { items, settings, checklist, exportedAt: data.exportedAt };
}

async function restoreBackup(file) {
  let parsed;
  try {
    parsed = parseBackup(await file.text());
  } catch (e) {
    await confirmDialog({ title: 'Das hat nicht geklappt', text: esc(e.message), ok: 'OK', cancel: 'Schließen' });
    return;
  }
  const when = parsed.exportedAt && isValidIsoDate(String(parsed.exportedAt).slice(0, 10))
    ? ` vom <b>${formatDateLong(parsed.exportedAt.slice(0, 10))}</b>` : '';
  const ok = await confirmDialog({
    title: 'Sicherung wiederherstellen?',
    text: `Die Sicherung${when} enthält <b>${parsed.items.length} Artikel</b>.
      Ihre aktuelle Liste (${state.items.length} Artikel) wird dadurch <b>ersetzt</b>.`,
    ok: 'Ja, wiederherstellen', cancel: 'Abbrechen', danger: true,
  });
  if (!ok) return;
  await db.replaceAll(parsed.items, { settings: parsed.settings, checklist: parsed.checklist });
  await load();
  toast(`${parsed.items.length} Artikel wiederhergestellt.`);
  showView('vorrat');
}

// ---------- Ereignisse ----------

function bindEvents() {
  // Großer Titel scrollt weg, danach erscheint der kleine Titel in der Leiste (wie in iOS)
  const onScroll = () => document.body.classList.toggle('scrolled', window.scrollY > 44);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  document.querySelector('.tabbar').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-view]');
    if (b) showView(b.dataset.view);
  });

  document.addEventListener('click', async (e) => {
    const res = e.target.closest('[data-sheet-result]');
    if (res) { closeSheet(res.dataset.sheetResult); return; }
    const el = e.target.closest('[data-action]');
    if (!el) return;
    const { action, id } = el.dataset;
    switch (action) {
      case 'add': openItemForm(null); break;
      case 'edit': openItemForm(state.items.find((x) => x.id === id), { isNew: false }); break;
      case 'delete': closeSheet(); await deleteWithConfirm(id); break;
      case 'consume': openConsume(id); break;
      case 'show-attention': state.onlyAttention = true; state.search = ''; state.category = ''; state.sort = 'expiry'; renderVorrat(); break;
      case 'reset-filter': state.onlyAttention = false; state.search = ''; state.category = ''; renderVorrat(); break;
      case 'goto-settings': showView('einstellungen'); break;
      case 'backup': await makeBackup(); break;
      case 'take-bbk': takeBbk(Number(el.dataset.g), Number(el.dataset.i)); break;
      case 'reset-checklist': {
        const ok = await confirmDialog({
          title: 'Alle Haken entfernen?',
          text: 'Die Checkliste beginnt dann wieder von vorn. Ihr Vorrat bleibt unverändert.',
          ok: 'Ja, Haken entfernen', cancel: 'Abbrechen', danger: true,
        });
        if (ok) { state.checklist.clear(); await db.setMeta('checklist', []); renderCheckliste(); }
        break;
      }
      case 'export-new': await startExport(itemsNeedingExport(state.items, state.settings.alarmDays, today())); break;
      case 'export-all': await startExport(exportableItems(state.items, today())); break;
      default: break;
    }
  });

  document.addEventListener('input', (e) => {
    if (e.target.id === 'search') {
      state.search = e.target.value;
      renderList();
    }
  });

  document.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'filter-category') { state.category = t.value; renderList(); }
    if (t.id === 'sort') { state.sort = t.value; renderList(); }
    if (t.id === 'set-warn') { state.settings.warnDays = Number(t.value); await saveSettings(); toast('Gespeichert.'); }
    if (t.id === 'set-alarm') { state.settings.alarmDays = Number(t.value); await saveSettings(); toast('Gespeichert.'); }
    if (t.classList.contains('check-box') && t.dataset.key) {
      await setChecked(t.dataset.key, t.checked);
      renderCheckliste();
    }
    if (t.id === 'set-scanner') { state.settings.scanner = t.checked; await saveSettings(); toast(t.checked ? 'Scanner eingeschaltet.' : 'Scanner ausgeschaltet.'); }
    if (t.id === 'set-theme') { state.settings.theme = t.value; window.setNotvorratTheme(t.value); await saveSettings(); toast('Gespeichert.'); }
    if (t.id === 'set-persons') { state.settings.persons = Number(t.value); await saveSettings(); toast('Gespeichert.'); }
    if (t.id === 'restore-input' && t.files && t.files[0]) {
      const f = t.files[0];
      t.value = '';
      await restoreBackup(f);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet();
  });

  // Beim Zurückkehren in die App (z. B. nach Mitternacht) neu zeichnen, damit die Farben stimmen.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && $('#sheet').hidden) render();
  });
}

// ---------- Start ----------

async function init() {
  try {
    await load();
  } catch (e) {
    $('#view-vorrat').innerHTML = `<section class="card card-expired"><h2>Fehler beim Laden</h2>
      <p>Die Daten konnten nicht geladen werden. Bitte die App schließen und neu öffnen.</p>
      <p class="hint">${esc(e && e.message)}</p></section>`;
    return;
  }
  bindEvents();
  bindSwipe();
  showView('vorrat', { scroll: false });
  db.requestPersistence();
  document.documentElement.dataset.ready = '1';

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* offline-Funktion nicht verfügbar */ });
  }
}

init();
