// Erzeugt die PNG-Icons aus einer SVG-Vorlage (einmalig ausführen: node tools/make-icons.mjs)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { readFileSync, writeFileSync } from 'node:fs';

// Volle Fläche ohne Transparenz (iOS rundet die Ecken selbst ab).
// Motiv: Vorratsregal mit Flasche, Dose und Glas – liegt mittig im "Safe zone"-Bereich für maskable Icons.
const svg = (size) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#124933"/><stop offset="1" stop-color="#0a3323"/></linearGradient></defs>
  <rect width="512" height="512" fill="url(#g)"/>
  <!-- Regalbrett -->
  <rect x="96" y="338" width="320" height="22" rx="8" fill="#f7f4d5"/>
  <!-- Flasche -->
  <path d="M150 170 h32 v26 c18 10 26 26 26 46 v96 h-84 v-96 c0-20 8-36 26-46z" fill="#839958"/>
  <rect x="146" y="152" width="40" height="22" rx="6" fill="#f7f4d5"/>
  <!-- Dose -->
  <rect x="224" y="240" width="72" height="98" rx="10" fill="#f7f4d5"/>
  <rect x="224" y="268" width="72" height="40" fill="#d3968c"/>
  <!-- Glas -->
  <rect x="312" y="214" width="78" height="124" rx="14" fill="#e0b04c"/>
  <rect x="306" y="196" width="90" height="26" rx="8" fill="#f7f4d5"/>
  <!-- Häkchen -->
  <circle cx="380" cy="148" r="46" fill="#839958" stroke="#f7f4d5" stroke-width="8"/>
  <path d="M358 148 l15 15 l28 -30" fill="none" stroke="#0a3323" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const out = [
  ['icons/apple-touch-icon.png', 180],
  ['icons/icon-192.png', 192],
  ['icons/icon-512.png', 512],
  ['icons/icon-maskable-512.png', 512],
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const [file, size] of out) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0">${svg(size)}</body></html>`);
  writeFileSync(file, await page.locator('svg').screenshot({ omitBackground: false }));
  console.log('geschrieben:', file);
}
await browser.close();

// iPhone-Logo zusätzlich direkt in index.html einbetten
const touch = readFileSync('icons/apple-touch-icon.png').toString('base64');
const html = readFileSync('index.html', 'utf8');
writeFileSync('index.html', html.replace(/(<link rel="apple-touch-icon"[^>]*href=")[^"]*"/, `$1data:image/png;base64,${touch}"`));
console.log('eingebettet: index.html');
