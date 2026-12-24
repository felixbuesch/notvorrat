// End-to-End-Test im echten Browser (Chromium mit iPhone-Emulation, Zeitzone Europe/Berlin).
// Prüft: Anlegen/Bearbeiten/Löschen, Farblogik, Suche/Filter, Persistenz nach Browser-Neustart,
// Offline-Start, Kalender-Export (.ics), Safari-Übergabeseite, Sicherung/Wiederherstellung, Checkliste.
// Aufruf: npm run test:e2e
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { startServer } from '../tools/serve.mjs';
import { todayIso, addDays } from '../js/dates.js';
import { encodePayload } from '../js/calendar-delivery.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const ICAL = require('ical.js');

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, 'out');
mkdirSync(OUT, { recursive: true });
const SHOTS = join(HERE, '..', 'docs', 'screenshots');
mkdirSync(SHOTS, { recursive: true });

const PORT = 8765;
const URL_APP = `http://localhost:${PORT}/notvorrat/`;
const T = todayIso();
const userDataDir = mkdtempSync(join(tmpdir(), 'notvorrat-e2e-'));

let passed = 0;

/** Screenshot für die Doku: Toast ausblenden, nach oben scrollen. */
async function shot(p, name) {
  await p.evaluate(() => {
    const t = document.getElementById('toast'); if (t) t.hidden = true;
    window.scrollTo(0, 0);
    const sb = document.getElementById('sheet-body'); if (sb) sb.scrollTop = 0;
  });
  await p.waitForTimeout(150);
  await p.screenshot({ path: join(SHOTS, name) });
}
async function step(name, fn) {
  process.stdout.write(`• ${name} … `);
  await fn();
  passed++;
  console.log('ok');
}

const ctxOptions = (colorScheme = 'light') => ({
  ...devices['iPhone 13'],
  locale: 'de-DE',
  timezoneId: 'Europe/Berlin',
  colorScheme,
  acceptDownloads: true,
  serviceWorkers: 'allow',
});

async function launch(colorScheme) {
  const ctx = await chromium.launchPersistentContext(userDataDir, ctxOptions(colorScheme));
  const page = ctx.pages()[0] || await ctx.newPage();
  page.on('pageerror', (e) => { console.error('\nSeitenfehler:', e); process.exitCode = 1; });
  return { ctx, page };
}

async function openApp(page) {
  await page.goto(URL_APP);
  await page.waitForSelector('html[data-ready="1"]');
}

const formButton = (page, name) => page.locator('#item-form').getByRole('button', { name });

/** Datum über die drei Auswahlfelder Tag, Monat, Jahr. */
async function setDate(page, iso) {
  const [y, m, d] = iso.split('-').map(Number);
  await page.getByLabel('Tag', { exact: true }).selectOption(String(d));
  await page.getByLabel('Monat', { exact: true }).selectOption(String(m));
  await page.getByLabel('Jahr', { exact: true }).selectOption(String(y));
}

/** Geht die Schritte durch: Name, Menge, Haltbarkeit, Kategorie, Lagerort. */
async function addItem(page, { name, category, quantity, unit, expiry, location }) {
  await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
  const form = page.locator('#item-form');
  const next = () => formButton(page, 'Weiter').click();
  await form.getByLabel('Name').fill(name);
  await next();
  if (quantity !== undefined) await form.getByLabel('Menge').fill(String(quantity));
  if (unit) await form.getByLabel('Einheit').selectOption(unit);
  await next();
  if (expiry) await setDate(page, expiry);
  await next();
  if (category) await form.getByRole('radio', { name: category }).check();
  await next();
  if (location) await form.locator('input[name="location"]').fill(location);
  await formButton(page, 'Speichern').click();
  await page.waitForSelector('#sheet', { state: 'hidden' });
}

function cardFor(page, name) {
  return page.locator('li.item', { has: page.locator('.item-name', { hasText: name }) });
}

const server = await startServer(PORT);
let { ctx, page } = await launch('light');

try {
  await step('App startet, Service Worker übernimmt die Kontrolle', async () => {
    await openApp(page);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 10000 })
      .catch(async () => { await page.reload(); await page.waitForFunction(() => navigator.serviceWorker.controller !== null); });
    // Leere Liste: keine Hinweiskarte, nur der Knopf
    await page.getByRole('button', { name: 'Artikel hinzufügen' }).waitFor();
    assert.equal(await page.locator('#view-vorrat .hero').count(), 0);
    await shot(page, '01-start-leer.png');
  });

  await step('Manifest und Icons sind korrekt eingebunden', async () => {
    const manifest = await (await page.request.get(`${URL_APP}manifest.webmanifest`)).json();
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.name, 'Notvorrat');
    assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
    const touch = await page.getAttribute('link[rel="apple-touch-icon"]', 'href');
    // Logo steckt in der Seite und ist dasselbe wie die Datei
    assert.equal(touch, `data:image/png;base64,${readFileSync(join(HERE, '..', 'icons', 'apple-touch-icon.png')).toString('base64')}`);
    const size = await page.evaluate(async (src) => { const i = new Image(); i.src = src; await i.decode(); return [i.naturalWidth, i.naturalHeight]; }, touch);
    assert.deepEqual(size, [180, 180]);
  });

  const testItems = [
    { name: 'Thunfisch', category: 'Konserven', quantity: 3, unit: 'Stück', expiry: addDays(T, -1), location: 'Keller' },
    { name: 'H-Milch', category: 'Getränke', quantity: 2, unit: 'Liter', expiry: T },
    { name: 'Zwieback', category: 'Trockenwaren', quantity: 2, unit: 'Packungen', expiry: addDays(T, 1) },
    { name: 'Mineralwasser', category: 'Getränke', quantity: '12', unit: 'Liter', expiry: addDays(T, 30), location: 'Keller' },
    { name: 'Reis', category: 'Trockenwaren', quantity: '1,5', unit: 'kg', expiry: addDays(T, 31) },
    { name: 'Kerzen', category: 'Sonstiges', quantity: 10, unit: 'Stück' },
  ];

  await step('Artikel anlegen (inkl. Pflichtfeld-Prüfung)', async () => {
    await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
    await formButton(page, 'Weiter').click();
    await page.getByText('Bitte einen Namen eingeben.').waitFor();
    assert.equal(await page.getByText('Bitte eine Zahl eingeben', { exact: false }).isVisible(), false);
    await page.locator('#item-form').getByRole('button', { name: 'Abbrechen' }).click();
    await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
    assert.equal(await page.getByText('Bitte einen Namen eingeben.').isVisible(), false, 'Fehlertext nur nach Fehler');
    assert.equal(await page.getByRole('button', { name: 'Datum entfernen' }).isVisible(), false);
    await page.locator('#item-form').getByRole('button', { name: 'Abbrechen' }).click();
    for (const it of testItems) await addItem(page, it);
    assert.equal(await page.locator('li.item').count(), 6);
  });

  await step('Neuer Artikel: fünf Schritte ohne Scrollen, vor und zurück', async () => {
    const full = page.viewportSize();
    for (const size of [full, { width: 375, height: 553 }, { width: 320, height: 568 }]) {
      await page.setViewportSize(size);
      await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
      await page.locator('#item-form input[name="name"]').fill('Probe');
      const tops = [];
      for (const [i, title] of ['Was ist es?', 'Wie viel ist es?', 'Wie lange haltbar?', 'Welche Kategorie?', 'Wo liegt es?'].entries()) {
        await page.getByRole('heading', { name: title }).waitFor();
        await page.getByText(`Schritt ${i + 1} von 5`).waitFor();
        assert.equal(await page.locator('.step:visible').count(), 1);
        const m = await page.evaluate(() => {
          const b = document.querySelector('#sheet-body');
          return { over: b.scrollHeight - b.clientHeight, overX: b.scrollWidth - b.clientWidth, top: document.querySelector('.wizard-nav').getBoundingClientRect().top };
        });
        assert.ok(m.over <= 0 && m.overX <= 0, `${title} muss bei ${size.width}×${size.height} ohne Scrollen passen (${JSON.stringify(m)})`);
        tops.push(Math.round(m.top));
        if (size === full) await page.screenshot({ path: join(OUT, `schritt-${i + 1}.png`) });
        if (i === 3) await page.getByRole('radio', { name: 'Konserven' }).check();
        if (i < 4) await formButton(page, 'Weiter').click();
      }
      assert.equal(new Set(tops).size, 1, `Pfeile bleiben an derselben Stelle: ${tops}`);
      // Zurück behält alle Eingaben
      await formButton(page, 'Zurück').click();
      assert.equal(await page.getByRole('radio', { name: 'Konserven' }).isChecked(), true);
      for (let i = 0; i < 3; i++) await formButton(page, 'Zurück').click();
      assert.equal(await page.locator('#item-form input[name="name"]').inputValue(), 'Probe');
      assert.equal(await formButton(page, 'Zurück').isVisible(), false);
      // Ungültige Menge hält den Schritt an
      await formButton(page, 'Weiter').click();
      await page.locator('#item-form input[name="quantity"]').fill('abc');
      await formButton(page, 'Weiter').click();
      await page.getByText('Bitte eine Zahl eingeben').waitFor();
      await page.getByText('Schritt 2 von 5').waitFor();
      await formButton(page, 'Abbrechen').click();
    }
    // Offene Tastatur (nachgestellt): Eingabefeld und Pfeile bleiben ohne Scrollen sichtbar
    for (const [width, height, keyboard] of [[390, 664, 336], [375, 553, 260], [320, 568, 253]]) {
      await page.setViewportSize({ width, height });
      await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
      const setKeyboard = (k) => page.evaluate((px) => {
        Object.defineProperty(visualViewport, 'height', { get: () => innerHeight - px, configurable: true });
        visualViewport.dispatchEvent(new Event('resize'));
      }, k);
      await page.locator('#item-form input[name="name"]').fill('Probe');
      for (const n of [1, 2, 5]) { // Schritte mit Tastatur
        await setKeyboard(keyboard);
        const m = await page.evaluate(() => {
          const b = document.querySelector('#sheet-body');
          return { over: b.scrollHeight - b.clientHeight, bottom: document.querySelector('.wizard-nav').getBoundingClientRect().bottom, visible: visualViewport.height };
        });
        assert.ok(m.over <= 0 && m.bottom <= m.visible, `Schritt ${n} mit Tastatur bei ${width}×${height}: ${JSON.stringify(m)}`);
        if (width === 390) await page.screenshot({ path: join(OUT, `tastatur-${n}.png`) });
        await setKeyboard(0);
        for (let i = 0; i < (n === 2 ? 3 : n === 1 ? 1 : 0); i++) await formButton(page, 'Weiter').click();
      }
      await formButton(page, 'Abbrechen').click();
    }
    await page.evaluate(() => { delete visualViewport.height; });
    await page.setViewportSize(full);
    assert.equal(await page.locator('li.item').count(), 6, 'Abbrechen legt nichts an');
  });

  await step('Menge: Antippen markiert die 1, die erste Ziffer ersetzt sie', async () => {
    await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
    await page.locator('#item-form input[name="name"]').fill('Probe');
    await formButton(page, 'Weiter').click();
    const qty = page.locator('#item-form input[name="quantity"]');
    await qty.tap();
    assert.equal(await qty.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd)), '1');
    await page.keyboard.type('4');
    assert.equal(await qty.inputValue(), '4');
    await page.keyboard.type('5');
    assert.equal(await qty.inputValue(), '45', 'weitere Ziffern werden angehängt');
    // Auch wenn das iPhone die Markierung verwirft und den Cursor ans Ende setzt
    await qty.evaluate((el) => { el.value = '1'; el.blur(); });
    await qty.tap();
    await page.waitForTimeout(50);
    await qty.evaluate((el) => el.setSelectionRange(1, 1));
    await page.keyboard.type('4');
    assert.equal(await qty.inputValue(), '4');
    await formButton(page, 'Abbrechen').click();
  });

  await step('Ablaufdatum: Tag, Monat, Jahr – unvollständig, ungültig, wieder entfernen', async () => {
    const y = String(Number(T.slice(0, 4)) + 1);
    await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
    await page.locator('#item-form input[name="name"]').fill('Probe');
    for (let i = 0; i < 2; i++) await formButton(page, 'Weiter').click();
    // Kein Platzhalter in den Listen: erster Tag, 12 Monate, Jahre bis 2060
    const options = (label) => page.getByLabel(label, { exact: true }).locator('option').allInnerTexts();
    assert.equal((await options('Tag'))[0], '1');
    assert.deepEqual([(await options('Monat'))[0], (await options('Monat')).length], ['Januar', 12]);
    assert.ok(Number((await options('Jahr')).at(-1)) >= 2060);
    assert.equal(await page.getByLabel('Tag', { exact: true }).inputValue(), '');
    await page.screenshot({ path: join(OUT, 'datum-leer.png') });
    await page.getByLabel('Tag', { exact: true }).selectOption('31');
    await formButton(page, 'Weiter').click();
    await page.getByText('Bitte auch das Jahr auswählen.').waitFor();
    await page.getByLabel('Monat', { exact: true }).selectOption({ label: 'April' });
    await page.getByLabel('Jahr', { exact: true }).selectOption(y);
    await formButton(page, 'Weiter').click();
    await page.getByText('Der Monat hat nur 30 Tage.').waitFor();
    await page.getByText('Schritt 3 von 5').waitFor();
    await page.getByRole('button', { name: 'Datum entfernen' }).click();
    await page.getByLabel('Monat', { exact: true }).selectOption({ label: 'April' });
    await page.getByLabel('Jahr', { exact: true }).selectOption(y);
    await page.getByText(`Ohne Tag gilt das Ende: 30.04.${y}.`).waitFor();
    await page.screenshot({ path: join(OUT, 'datum.png') });
    await page.getByRole('button', { name: 'Datum entfernen' }).click();
    assert.equal(await page.getByLabel('Jahr', { exact: true }).inputValue(), '');
    await formButton(page, 'Weiter').click();
    await page.getByText('Schritt 4 von 5').waitFor();
    await formButton(page, 'Abbrechen').click();
  });

  await step('Farblogik: gestern rosa, heute/morgen/30 Tage gelb, 31 Tage grün', async () => {
    const expect = {
      Thunfisch: ['status-expired', 'Seit gestern abgelaufen'],
      'H-Milch': ['status-soon', 'Läuft heute ab'],
      Zwieback: ['status-soon', 'Läuft morgen ab'],
      Mineralwasser: ['status-soon', 'Läuft in 30 Tagen ab'],
      Reis: ['status-ok', 'Haltbar bis'],
      Kerzen: ['status-none', 'Ohne Ablaufdatum'],
    };
    for (const [name, [cls, text]] of Object.entries(expect)) {
      const c = cardFor(page, name);
      assert.ok((await c.getAttribute('class')).includes(cls), `${name}: ${cls}`);
      assert.ok((await c.locator('.item-status').innerText()).startsWith(text), `${name}: ${text}`);
    }
    // Countdown: Tage bis zum Ablauf, abgelaufen = 0, ohne Datum keine Anzeige
    for (const [name, left] of [['Thunfisch', '0'], ['H-Milch', '0'], ['Zwieback', '1'], ['Mineralwasser', '30'], ['Reis', '31']]) {
      assert.equal(await cardFor(page, name).locator('.days-left').innerText(), `Days left: ${left}`);
    }
    assert.equal(await cardFor(page, 'Kerzen').locator('.days-left').count(), 0);
    const summary = await page.locator('.summary').innerText();
    assert.match(summary, /1 Artikel ist abgelaufen/);
    assert.match(summary, /3 Artikel laufen bald ab/);
  });

  await step('Sortierung nach Ablaufdatum (ohne Datum zuletzt)', async () => {
    const names = await page.locator('.item-name').allInnerTexts();
    assert.deepEqual(names, ['Thunfisch', 'H-Milch', 'Zwieback', 'Mineralwasser', 'Reis', 'Kerzen']);
    await page.getByLabel('Sortieren nach').selectOption('name');
    assert.equal((await page.locator('.item-name').allInnerTexts())[0], 'H-Milch');
    await page.getByLabel('Sortieren nach').selectOption('expiry');
    await shot(page, '02-liste.png');
  });

  await step('Wischen nach links und rechts wechselt den Bereich', async () => {
    const cdp = await ctx.newCDPSession(page);
    const swipe = async (x1, y1, x2, y2) => {
      const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
      await send('touchStart', x1, y1);
      for (let i = 1; i <= 5; i++) await send('touchMove', x1 + ((x2 - x1) * i) / 5, y1 + ((y2 - y1) * i) / 5);
      await send('touchEnd');
    };
    const view = () => page.locator('.tabbar [aria-current="page"]').getAttribute('data-view');
    const left = () => swipe(300, 400, 120, 410); const right = () => swipe(120, 400, 300, 410);
    await right();
    assert.equal(await view(), 'vorrat', 'vor dem ersten Bereich kommt nichts');
    for (const v of ['checkliste', 'kalender', 'einstellungen', 'einstellungen']) { await left(); assert.equal(await view(), v); }
    for (const v of ['kalender', 'checkliste', 'vorrat']) { await right(); assert.equal(await view(), v); }
    await swipe(200, 500, 130, 250); // Scrollen, leicht schräg
    assert.equal(await view(), 'vorrat', 'Scrollen wechselt nicht');
    await swipe(5, 400, 200, 400); // Zurück-Geste am Rand
    await swipe(385, 400, 200, 400);
    assert.equal(await view(), 'vorrat', 'Bildschirmrand bleibt frei');
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
    await left();
    assert.equal(await view(), 'vorrat', 'im Dialog wird nicht gewechselt');
    assert.equal(await page.locator('#sheet').isVisible(), true);
    await formButton(page, 'Abbrechen').click();
    await cdp.detach();
  });

  await step('Suche und Kategorie-Filter', async () => {
    await page.getByLabel('Suchen').fill('wasser');
    assert.deepEqual(await page.locator('.item-name').allInnerTexts(), ['Mineralwasser']);
    await page.getByLabel('Suchen').fill('keller'); // findet auch Lagerort
    assert.equal(await page.locator('li.item').count(), 2);
    await page.getByLabel('Suchen').fill('');
    await page.getByLabel('Kategorie', { exact: true }).selectOption('Getränke');
    assert.deepEqual(await page.locator('.item-name').allInnerTexts(), ['H-Milch', 'Mineralwasser']);
    await page.getByLabel('Kategorie', { exact: true }).selectOption('');
    await page.getByRole('button', { name: 'Diese Artikel anzeigen' }).click();
    assert.equal(await page.locator('li.item').count(), 4);
    await page.getByRole('button', { name: 'Alle zeigen' }).click();
    assert.equal(await page.locator('li.item').count(), 6);
  });

  await step('Menge verringern („Verbraucht“)', async () => {
    await cardFor(page, 'Mineralwasser').getByRole('button', { name: 'Verbraucht' }).click();
    await page.getByRole('button', { name: 'Weniger' }).click();
    await page.getByRole('button', { name: 'Weniger' }).click();
    assert.equal(await page.locator('#consume-value').innerText(), '11 Liter');
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForSelector('#sheet', { state: 'hidden' });
    assert.match(await cardFor(page, 'Mineralwasser').locator('.item-meta').innerText(), /^11 Liter/);
    await shot(page, '03-nach-verbrauch.png');
  });

  await step('Bearbeiten und Löschen mit Rückfrage', async () => {
    await cardFor(page, 'Kerzen').getByRole('button', { name: 'Bearbeiten' }).click();
    await page.locator('#item-form input[name="name"]').fill('Teelichter');
    await page.locator('#item-form').getByRole('button', { name: 'Speichern' }).click();
    await page.waitForSelector('#sheet', { state: 'hidden' });
    await cardFor(page, 'Teelichter').waitFor();
    // Löschen – erst abbrechen, dann bestätigen
    await cardFor(page, 'Teelichter').getByRole('button', { name: 'Bearbeiten' }).click();
    await page.getByRole('button', { name: 'Artikel löschen' }).click();
    await page.getByText('Artikel löschen?').waitFor();
    await page.getByRole('button', { name: 'Nein, behalten' }).click();
    assert.equal(await cardFor(page, 'Teelichter').count(), 1);
    await cardFor(page, 'Teelichter').getByRole('button', { name: 'Bearbeiten' }).click();
    await page.getByRole('button', { name: 'Artikel löschen' }).click();
    await page.getByRole('button', { name: 'Ja, löschen' }).click();
    await page.waitForSelector('#sheet', { state: 'hidden' });
    await cardFor(page, 'Teelichter').waitFor({ state: 'detached' });
    assert.equal(await page.locator('li.item').count(), 5);
  });

  await step('Persistenz: Browser komplett schließen und neu starten', async () => {
    await ctx.close();
    ({ ctx, page } = await launch('light'));
    await openApp(page);
    assert.equal(await page.locator('li.item').count(), 5);
    assert.match(await cardFor(page, 'Mineralwasser').locator('.item-meta').innerText(), /^11 Liter/);
  });

  await step('Offline-Start (kein Netz, Server sogar gestoppt)', async () => {
    await ctx.setOffline(true);
    await page.reload();
    await page.waitForSelector('html[data-ready="1"]');
    assert.equal(await page.locator('li.item').count(), 5);
    // Auch Anleitung und Checkliste offline
    await page.locator('.tabbar').getByRole('button', { name: 'Checkliste' }).click();
    await page.getByText('Getränke – 20 Liter pro Person').waitFor();
    await page.goto(`${URL_APP}anleitung.html`);
    await page.getByRole('heading', { level: 1 }).waitFor();
    // Unbekannte Adresse ohne Netz führt zur App
    await page.goto(`${URL_APP}js/gibt-es-nicht.html`);
    await page.waitForSelector('html[data-ready="1"]');
    assert.equal(page.url(), URL_APP);
    // Neustart des Browsers im Offline-Zustand
    await ctx.close();
    await new Promise((r) => server.close(r));
    ({ ctx, page } = await launch('light'));
    await ctx.setOffline(true);
    await openApp(page);
    assert.equal(await page.locator('li.item').count(), 5);
    await addItem(page, { name: 'Offline-Test', category: 'Sonstiges', quantity: 1, unit: 'Stück', expiry: addDays(T, 100) });
    assert.equal(await page.locator('li.item').count(), 6);
    await ctx.setOffline(false);
    await new Promise((r) => server.listen(PORT, r));
  });

  let icsText;
  await step('Kalender: neue Erinnerungen exportieren (.ics über Service-Worker-Adresse)', async () => {
    await page.locator('.tabbar').getByRole('button', { name: 'Kalender' }).click();
    await page.getByText('5 Artikel sind neu oder geändert').waitFor();
    await shot(page, '04-kalender.png');
    await page.getByRole('button', { name: 'Neue Erinnerungen zum Kalender hinzufügen' }).click();
    const link = page.getByRole('link', { name: 'Zum Kalender' });
    await link.waitFor();
    const href = await link.getAttribute('href');
    assert.match(href, /\/notvorrat\/kalender\.ics\?t=[0-9a-f]{16}$/);
    // Antwort des Service Workers prüfen: Dateityp text/calendar
    const head = await page.evaluate(async (u) => {
      const r = await fetch(u);
      return { status: r.status, type: r.headers.get('content-type'), body: await r.text() };
    }, href);
    assert.equal(head.status, 200);
    assert.match(head.type, /^text\/calendar/);
    await shot(page, '05-kalender-uebergabe.png');
    const [dl] = await Promise.all([page.waitForEvent('download'), link.click()]);
    const file = join(OUT, 'export.ics');
    await dl.saveAs(file);
    icsText = readFileSync(file, 'utf8');
    assert.equal(icsText, head.body);
  });

  await step('Kalender: .ics-Inhalt korrekt (nur künftige Artikel, Alarme, UIDs)', async () => {
    const comp = new ICAL.Component(ICAL.parse(icsText));
    const evs = comp.getAllSubcomponents('vevent').map((v) => new ICAL.Event(v));
    const summaries = evs.map((e) => e.summary).sort();
    assert.deepEqual(summaries, [
      'Notvorrat: H-Milch läuft ab', 'Notvorrat: Mineralwasser läuft ab', 'Notvorrat: Offline-Test läuft ab',
      'Notvorrat: Reis läuft ab', 'Notvorrat: Zwieback läuft ab',
    ]);
    for (const e of evs) {
      assert.ok(e.startDate.isDate);
      assert.match(e.uid, /^[0-9a-f-]{36}@notvorrat\.app$/);
      const triggers = e.component.getAllSubcomponents('valarm').map((a) => a.getFirstPropertyValue('trigger').toString());
      assert.deepEqual(triggers, ['-P13DT15H', 'PT9H']);
    }
    const milk = evs.find((e) => e.summary.includes('H-Milch'));
    assert.equal(milk.startDate.toString(), T);
  });

  await step('Kalender: nach „Ja, hat geklappt“ keine Dubletten mehr – nur Geändertes', async () => {
    await page.getByRole('button', { name: 'Ja, hat geklappt' }).click();
    await page.getByText('Alle Erinnerungen sind im Kalender').waitFor();
    assert.ok(await page.getByRole('button', { name: 'Neue Erinnerungen zum Kalender hinzufügen' }).isDisabled());
    // Mengenänderung -> kein neuer Export
    await page.locator('.tabbar').getByRole('button', { name: 'Vorrat' }).click();
    await cardFor(page, 'Reis').getByRole('button', { name: 'Verbraucht' }).click();
    await page.getByRole('button', { name: 'Weniger' }).click();
    await page.getByRole('button', { name: 'Speichern' }).click();
    await page.waitForSelector('#sheet', { state: 'hidden' });
    await page.locator('.tabbar').getByRole('button', { name: 'Kalender' }).click();
    await page.getByText('Alle Erinnerungen sind im Kalender').waitFor();
    await page.locator('.tabbar').getByRole('button', { name: 'Vorrat' }).click();
    // Datum ändern -> genau 1 Artikel offen, gleiche UID, SEQUENCE:1
    await cardFor(page, 'Reis').getByRole('button', { name: 'Bearbeiten' }).click();
    await setDate(page, addDays(T, 200));
    await page.locator('#item-form').getByRole('button', { name: 'Speichern' }).click();
    await page.waitForSelector('#sheet', { state: 'hidden' });
    await page.locator('.tabbar').getByRole('button', { name: 'Kalender' }).click();
    await page.getByText('1 Artikel ist neu oder geändert').waitFor();
    await page.getByRole('button', { name: 'Neue Erinnerungen zum Kalender hinzufügen' }).click();
    const href = await page.getByRole('link', { name: 'Zum Kalender' }).getAttribute('href');
    const body = await page.evaluate(async (u) => (await fetch(u)).text(), href);
    assert.equal((body.match(/BEGIN:VEVENT/g) || []).length, 1);
    assert.match(body, /SUMMARY:Notvorrat: Reis läuft ab/);
    assert.match(body, /SEQUENCE:1/);
    const oldUid = /UID:(.*)\r\n/.exec(icsText.split('BEGIN:VEVENT').find((p) => p.includes('Reis')))[1];
    assert.ok(body.includes(`UID:${oldUid}`), 'gleiche UID wie beim ersten Export');
    writeFileSync(join(OUT, 'export-update.ics'), body);
    // „Nein“ zeigt Alternativen (Teilen / Download)
    await page.getByRole('button', { name: 'Nein, hat nicht geklappt' }).click();
    await page.getByRole('button', { name: 'Datei teilen …' }).waitFor();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Datei herunterladen' }).click()]);
    assert.equal(dl.suggestedFilename(), 'notvorrat-erinnerungen.ics');
    await page.getByRole('button', { name: 'Abbrechen' }).click();
  });

  await step('Standalone-Weg: Übergabeseite kalender.html (wie in Safari geöffnet)', async () => {
    const items = [{ id: '11111111-2222-4333-8444-555555555555', name: 'Test, Ä', expiry: addDays(T, 10), category: 'Konserven' }];
    const p2 = await ctx.newPage();
    await p2.goto(`${URL_APP}kalender.html#d=${encodePayload(items, 14)}`);
    await p2.waitForSelector('html[data-ready="1"]');
    await p2.getByText('Test, Ä').waitFor();
    await shot(p2, '06-safari-uebergabe.png');
    const go = p2.getByRole('link', { name: 'Termine zum Kalender hinzufügen' });
    assert.match(await go.getAttribute('href'), /kalender\.ics\?t=/);
    const [dl] = await Promise.all([p2.waitForEvent('download'), go.click()]);
    const txt = readFileSync(await dl.path(), 'utf8');
    assert.match(txt, /SUMMARY:Notvorrat: Test\\, Ä läuft ab/);
    // Ohne Daten: freundlicher Hinweis
    await p2.goto(`${URL_APP}kalender.html`);
    await p2.getByText('Keine Termine gefunden').waitFor();
    await p2.close();
  });

  await step('Im Standalone-Modus öffnet der Knopf Safari (target=_blank) mit den Daten im Fragment', async () => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
    await page.reload();
    await page.waitForSelector('html[data-ready="1"]');
    await page.locator('.tabbar').getByRole('button', { name: 'Kalender' }).click();
    await page.getByRole('button', { name: 'Neue Erinnerungen zum Kalender hinzufügen' }).click();
    const link = page.getByRole('link', { name: 'Zum Kalender' });
    assert.equal(await link.getAttribute('target'), '_blank');
    assert.match(await link.getAttribute('href'), /\/notvorrat\/kalender\.html#d=[A-Za-z0-9_-]+$/);
    await page.getByRole('button', { name: 'Abbrechen' }).click();
  });

  let backupFile;
  await step('Sicherung erstellen (JSON)', async () => {
    await page.locator('.tabbar').getByRole('button', { name: 'Einstellungen' }).click();
    await page.getByText('Sie haben noch keine Sicherung gemacht.', { exact: true }).waitFor();
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Sicherung erstellen' }).click()]);
    assert.match(dl.suggestedFilename(), /^notvorrat-sicherung-\d{4}-\d{2}-\d{2}\.json$/);
    backupFile = join(OUT, 'sicherung.json');
    await dl.saveAs(backupFile);
    const data = JSON.parse(readFileSync(backupFile, 'utf8'));
    assert.equal(data.app, 'notvorrat');
    assert.equal(data.items.length, 6);
    await page.getByText('Letzte Sicherung:').waitFor();
  });

  await step('Sicherung wiederherstellen (ersetzt die Liste nach Rückfrage)', async () => {
    await page.locator('.tabbar').getByRole('button', { name: 'Vorrat' }).click();
    for (const n of ['Thunfisch', 'H-Milch']) {
      await cardFor(page, n).getByRole('button', { name: 'Verbraucht' }).click();
      await page.getByRole('button', { name: 'Alles verbraucht – Artikel entfernen' }).click();
      await page.getByRole('button', { name: 'Ja, entfernen' }).click();
      await cardFor(page, n).waitFor({ state: 'detached' });
      if (n === 'H-Milch') { // steht noch im Kalender (heute) -> beim Löschen des Termins helfen
        await page.getByRole('heading', { name: 'Auch den Termin löschen?' }).waitFor();
        await page.getByText('„Notvorrat: H-Milch läuft ab“').waitFor();
        const seconds = Number((await page.getByRole('link', { name: 'Kalender öffnen' }).getAttribute('href')).replace('calshow:', ''));
        assert.equal(new Date(Date.UTC(2001, 0, 1) + seconds * 1000).toISOString(), `${T}T12:00:00.000Z`);
        await page.screenshot({ path: join(OUT, 'termin-loeschen.png') });
        await page.getByRole('button', { name: 'Fertig' }).click();
      } // Thunfisch war schon abgelaufen und nie im Kalender -> keine Frage
      await page.waitForSelector('#sheet', { state: 'hidden' });
    }
    assert.equal(await page.locator('li.item').count(), 4);
    await page.locator('.tabbar').getByRole('button', { name: 'Einstellungen' }).click();
    // ungültige Datei
    await page.locator('#restore-input').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"foo":1}') });
    await page.getByText('Diese Datei ist keine Notvorrat-Sicherung.').waitFor();
    await page.getByRole('button', { name: 'OK' }).click();
    await page.locator('#restore-input').setInputFiles(backupFile);
    await page.getByText('enthält 6 Artikel').waitFor();
    await page.getByRole('button', { name: 'Ja, wiederherstellen' }).click();
    await page.locator('li.item').first().waitFor();
    assert.equal(await page.locator('li.item').count(), 6);
  });

  await step('Vorrat ohne Hinweisfeld, Alter der Sicherung steht in den Einstellungen', async () => {
    await page.evaluate(async () => {
      const db = await import('./js/db.js');
      await db.setMeta('lastBackupAt', new Date(Date.now() - 61 * 86400000).toISOString());
    });
    await page.reload();
    await page.waitForSelector('html[data-ready="1"]');
    assert.equal(await page.getByText('Zu erledigen').count(), 0);
    assert.equal(await page.locator('#view-vorrat').getByText('Sicherung').count(), 0);
    await page.locator('.tabbar').getByRole('button', { name: 'Einstellungen' }).click();
    await page.getByText('vor 61 Tagen').waitFor();
    assert.deepEqual(await page.locator('#view-einstellungen h2').allInnerTexts(),
      ['Checkliste', 'Darstellung', 'Farben in der Liste', 'Erinnern und markieren', 'Barcode-Scanner', 'Datensicherung', 'Hilfe']);
  });

  await step('Einstellung Warnschwelle (7 Tage) ändert die Farben', async () => {
    await page.locator('.tabbar').getByRole('button', { name: 'Einstellungen' }).click();
    await page.getByLabel('Gelb markieren, wenn ein Artikel abläuft innerhalb von').selectOption('7');
    await page.locator('.tabbar').getByRole('button', { name: 'Vorrat' }).click();
    assert.ok((await cardFor(page, 'Mineralwasser').getAttribute('class')).includes('status-ok'));
    assert.ok((await cardFor(page, 'Zwieback').getAttribute('class')).includes('status-soon'));
    await page.locator('.tabbar').getByRole('button', { name: 'Einstellungen' }).click();
    await page.getByLabel('Gelb markieren, wenn ein Artikel abläuft innerhalb von').selectOption('30');
  });

  await step('Checkliste: abhaken, bleibt nach Neustart, „Eintragen“ hakt automatisch ab', async () => {
    await page.locator('.tabbar').getByRole('button', { name: 'Checkliste' }).click();
    const total = await page.locator('#view-checkliste .check-box').count();
    await page.getByText(`0 von ${total} abgehakt`).waitFor();
    // Abhaken durch Tippen auf die ganze Zeile (nicht nur das kleine Kästchen)
    const wasser = page.locator('li.check-item', { hasText: 'Mineralwasser' });
    await wasser.locator('.check-name').click();
    assert.equal(await wasser.locator('.check-box').isChecked(), true);
    await page.getByText(`1 von ${total} abgehakt`).waitFor();
    // Haken bleibt nach Neuladen erhalten
    await page.reload();
    await page.waitForSelector('html[data-ready="1"]');
    await page.locator('.tabbar').getByRole('button', { name: 'Checkliste' }).click();
    assert.equal(await page.locator('li.check-item', { hasText: 'Mineralwasser' }).locator('.check-box').isChecked(), true);
    // Eintragen in den Vorrat -> automatisch abgehakt
    const row = page.locator('li.check-item', { hasText: 'Nudeln' });
    await row.getByRole('button', { name: 'Nudeln in den Vorrat eintragen' }).click();
    assert.equal(await page.locator('#item-form input[name="name"]').inputValue(), 'Nudeln');
    assert.equal(await page.locator('#item-form select[name="unit"]').inputValue(), 'kg');
    for (let i = 0; i < 2; i++) await formButton(page, 'Weiter').click();
    await setDate(page, addDays(T, 365));
    for (let i = 0; i < 2; i++) await formButton(page, 'Weiter').click();
    await formButton(page, 'Speichern').click();
    await page.waitForSelector('#sheet', { state: 'hidden' });
    await row.getByText('im Vorrat eingetragen').waitFor();
    assert.equal(await row.locator('.check-box').isChecked(), true);
    await page.getByText(`2 von ${total} abgehakt`).waitFor();
    // Haken wieder entfernen
    await page.locator('li.check-item', { hasText: 'Mineralwasser' }).locator('.check-name').click();
    await page.getByText(`1 von ${total} abgehakt`).waitFor();
    await shot(page, '07-checkliste.png');
    // Haken stecken in der Sicherung
    const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => {
      document.querySelector('.tabbar [data-view="einstellungen"]').click();
      document.querySelector('[data-action="backup"]').click();
    })]);
    const data = JSON.parse(readFileSync(await dl.path(), 'utf8'));
    assert.deepEqual(data.checklist, ['nudeln']);
    // Alle Haken entfernen (mit Rückfrage)
    await page.locator('.tabbar').getByRole('button', { name: 'Checkliste' }).click();
    await page.getByRole('button', { name: 'Alle Haken entfernen' }).click();
    await page.getByRole('button', { name: 'Ja, Haken entfernen' }).click();
    await page.getByText(`0 von ${total} abgehakt`).waitFor();
  });

  await step('Layout: keine horizontale Scrollleiste, Touch-Flächen ≥ 44 px, Fließtext ≥ 17 px', async () => {
    for (const view of ['Vorrat', 'Checkliste', 'Kalender', 'Einstellungen']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      const r = await page.evaluate(() => {
        // Kästchen der Checkliste: Tippfläche ist die ganze Zeile (.check-label)
        const small = [...document.querySelectorAll('button, a.btn, select, input:not([type=file]):not(.check-box), .check-label')]
          .filter((el) => el.offsetParent !== null)
          .map((el) => ({ el: (el.innerText || el.name || el.id || el.tagName).trim().slice(0, 30), h: el.getBoundingClientRect().height }))
          .filter((x) => x.h < 44);
        const tiny = [...document.querySelectorAll('main p, main li, main label')]
          // Fließtext 17 px (iOS-Standard), Hinweise und Nebentexte mindestens 15 px
          .filter((el) => el.offsetParent !== null
            && parseFloat(getComputedStyle(el).fontSize) < (el.matches('.hint, .source, .check-qty, .item-meta, .item-note, .section-note') ? 15 : 17))
          .map((el) => el.innerText.slice(0, 30));
        const cut = [...document.querySelectorAll('.tabbar span')]
          .filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.innerText);
        const visibleErrors = [...document.querySelectorAll('.error, [hidden]')]
          .filter((el) => el.offsetParent !== null).map((el) => el.innerText);
        return { overflow: document.documentElement.scrollWidth > window.innerWidth, small, tiny, cut, visibleErrors };
      });
      assert.equal(r.overflow, false, `${view}: horizontaler Überlauf`);
      assert.deepEqual(r.small, [], `${view}: zu kleine Touch-Flächen`);
      assert.deepEqual(r.tiny, [], `${view}: zu kleine Schrift`);
      assert.deepEqual(r.cut, [], `${view}: abgeschnittene Tab-Beschriftung`);
      assert.deepEqual(r.visibleErrors, [], `${view}: versteckte Elemente sichtbar`);
    }
  });

  // ---------- Optionaler Barcode-Scanner ----------
  const BARCODE_PNG = join(HERE, 'fixtures', 'ean13-4008452011007.png');
  const offProduct = { status: 1, product: { product_name_de: 'Naturell', brands: 'Gerolsteiner', quantity: '1,5 l', categories_tags: ['en:beverages', 'en:waters'] } };
  const offRequests = [];
  async function routeOff(c, answer) {
    await c.unroute('https://world.openfoodfacts.org/**').catch(() => {});
    await c.unroute('https://world.openbeautyfacts.org/**').catch(() => {});
    for (const host of ['world.openfoodfacts.org', 'world.openbeautyfacts.org']) {
      await c.route(`https://${host}/**`, (route) => {
        offRequests.push(route.request().url());
        return route.fulfill({ status: answer.status === 1 ? 200 : 404, json: answer, headers: { 'Access-Control-Allow-Origin': '*' } });
      });
    }
  }

  await step('Barcode-Scanner: Foto → Produkt gefunden → Formular ausgefüllt', async () => {
    await routeOff(ctx, offProduct);
    await page.locator('.tabbar').getByRole('button', { name: 'Vorrat' }).click();
    await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
    await page.getByRole('button', { name: 'Barcode scannen' }).click();
    await page.locator('.scanner').waitFor();
    // Ohne Kamera (headless): freundlicher Hinweis, Foto und Eintippen bleiben möglich
    await page.locator('.scanner-msg', { hasText: 'Foto' }).waitFor();
    await shot(page, '10-scanner.png');
    await page.locator('.scanner-photo').setInputFiles(BARCODE_PNG);
    await page.locator('.scanner').waitFor({ state: 'detached' });
    assert.equal(await page.locator('#item-form input[name="name"]').inputValue(), 'Gerolsteiner Naturell (1,5 l)');
    assert.equal(await page.locator('#item-form input[name="category"]:checked').inputValue(), 'Getränke');
    await page.locator('#scan-result', { hasText: 'Gefunden' }).waitFor();
    // Nur die Barcode-Nummer geht ins Netz
    assert.match(offRequests.at(-1), /^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/4008452011007\.json\?fields=[a-z_,]+$/);
    await shot(page, '11-scanner-ergebnis.png');
    await formButton(page, 'Weiter').click();
    await page.locator('#item-form input[name="quantity"]').fill('6');
    await formButton(page, 'Weiter').click();
    await setDate(page, addDays(T, 200));
    for (let i = 0; i < 2; i++) await formButton(page, 'Weiter').click();
    await formButton(page, 'Speichern').click();
    await page.waitForSelector('#sheet', { state: 'hidden' });
    await cardFor(page, 'Gerolsteiner Naturell (1,5 l)').waitFor();
    const saved = await page.evaluate(async () => (await (await import('./js/db.js')).getAllItems()).find((i) => i.name.startsWith('Gerolsteiner')));
    assert.equal(saved.barcode, '4008452011007');
  });

  await step('Barcode-Scanner: Nummer eintippen, schon im Vorrat, unbekanntes Produkt', async () => {
    const before = offRequests.length;
    await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
    await page.getByRole('button', { name: 'Barcode scannen' }).click();
    await page.getByRole('button', { name: 'Nummer eintippen' }).click();
    await page.locator('#scan-manual').fill('4008452011008'); // falsche Prüfziffer
    await page.getByRole('button', { name: 'Produkt suchen' }).click();
    await page.getByText('Diese Nummer stimmt nicht.').waitFor();
    await page.locator('#scan-manual').fill('4008452011007');
    await page.getByRole('button', { name: 'Produkt suchen' }).click();
    await page.locator('#scan-result', { hasText: 'schon im Vorrat' }).waitFor();
    assert.equal(offRequests.length, before, 'bekannter Barcode: keine Anfrage ins Netz');
    assert.equal(await page.locator('#item-form input[name="name"]').inputValue(), 'Gerolsteiner Naturell (1,5 l)');
    await page.locator('#item-form').getByRole('button', { name: 'Abbrechen' }).click();
    // Unbekanntes Produkt
    await routeOff(ctx, { status: 0 });
    await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
    await page.getByRole('button', { name: 'Barcode scannen' }).click();
    await page.getByRole('button', { name: 'Nummer eintippen' }).click();
    await page.locator('#scan-manual').fill('96385074');
    await page.getByRole('button', { name: 'Produkt suchen' }).click();
    await page.locator('#scan-result', { hasText: 'Produkt nicht gefunden' }).waitFor();
    assert.equal(await page.locator('#item-form input[name="name"]').inputValue(), '');
    // Abbrechen im Scanner lässt das Formular unverändert
    await page.getByRole('button', { name: 'Barcode scannen' }).click();
    await page.locator('.scanner').getByRole('button', { name: 'Abbrechen' }).click();
    await page.locator('.scanner').waitFor({ state: 'detached' });
    await page.locator('#item-form').getByRole('button', { name: 'Abbrechen' }).click();
  });

  await step('Barcode-Scanner: in den Einstellungen abschaltbar', async () => {
    await page.locator('.tabbar').getByRole('button', { name: 'Einstellungen' }).click();
    await page.getByText('„Barcode scannen“ beim Hinzufügen anzeigen').click();
    await page.locator('.tabbar').getByRole('button', { name: 'Vorrat' }).click();
    await page.getByRole('button', { name: 'Artikel hinzufügen' }).click();
    assert.equal(await page.getByRole('button', { name: 'Barcode scannen' }).count(), 0);
    await page.locator('#item-form').getByRole('button', { name: 'Abbrechen' }).click();
    await page.locator('.tabbar').getByRole('button', { name: 'Einstellungen' }).click();
    await page.getByText('„Barcode scannen“ beim Hinzufügen anzeigen').click();
    assert.equal(await page.locator('#set-scanner').isChecked(), true);
  });

  await step('Barcode-Scanner: live mit (simulierter) Kamera', async () => {
    let hasFfmpeg = true;
    try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { hasFfmpeg = false; }
    if (!hasFfmpeg) { process.stdout.write('(übersprungen: ffmpeg fehlt) '); return; }
    const y4m = join(OUT, 'kamera.y4m');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-i', BARCODE_PNG, '-vf',
      'scale=900:-2,pad=1280:720:(ow-iw)/2:(oh-ih)/2:white,format=yuv420p', '-t', '3', '-r', '10', y4m]);
    const b = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`] });
    try {
      const c = await b.newContext({ ...devices['iPhone 13'], locale: 'de-DE', timezoneId: 'Europe/Berlin', permissions: ['camera'] });
      await routeOff(c, offProduct);
      const p = await c.newPage();
      await p.goto(URL_APP);
      await p.waitForSelector('html[data-ready="1"]');
      await p.getByRole('button', { name: 'Artikel hinzufügen' }).click();
      await p.getByRole('button', { name: 'Barcode scannen' }).click();
      await p.locator('.scanner').waitFor();
      await p.locator('.scanner-msg', { hasText: 'in den Rahmen' }).waitFor({ timeout: 10000 });
      await shot(p, '12-scanner-kamera.png');
      await p.locator('.scanner').waitFor({ state: 'detached', timeout: 20000 });
      assert.equal(await p.locator('#item-form input[name="name"]').inputValue(), 'Gerolsteiner Naturell (1,5 l)');
      // Kamera ist danach wieder aus
      assert.equal(await p.evaluate(() => document.querySelectorAll('video').length), 0);
    } finally {
      await b.close();
    }
  });

  await step('Darstellung: standardmäßig hell, Dunkel wählbar und dauerhaft', async () => {
    await ctx.close();
    ({ ctx, page } = await launch('dark'));
    await openApp(page);
    // Trotz dunkel eingestelltem iPhone startet die App hell; Dunkel ist wählbar und bleibt gespeichert.
    const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
    assert.equal(await theme(), 'light');
    await page.locator('.tabbar').getByRole('button', { name: 'Einstellungen' }).click();
    await page.getByLabel('Hell oder dunkel').selectOption('auto');
    assert.equal(await theme(), 'dark');
    await page.getByLabel('Hell oder dunkel').selectOption('light');
    assert.equal(await theme(), 'light');
    await page.evaluate(() => { document.querySelector('#toast').hidden = true; });
    await page.getByLabel('Hell oder dunkel').selectOption('dark');
    assert.equal(await theme(), 'dark');
    await page.getByText('Gespeichert.').waitFor();
    await page.reload();
    await page.waitForSelector('html[data-ready="1"]');
    assert.equal(await theme(), 'dark');
    await shot(page, '08-dark-liste.png');
    await cardFor(page, 'Mineralwasser').getByRole('button', { name: 'Bearbeiten' }).click();
    await shot(page, '09-dark-bearbeiten.png');
  });

  console.log(`\nAlle ${passed} E2E-Schritte bestanden.`);
} catch (e) {
  console.log('FEHLER');
  console.error(e);
  try { await page.screenshot({ path: join(OUT, 'fehler.png') }); } catch { /* egal */ }
  process.exitCode = 1;
} finally {
  await ctx.close().catch(() => {});
  server.close();
  rmSync(userDataDir, { recursive: true, force: true });
}
