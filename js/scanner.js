// OPTIONALER BARCODE-SCANNER – Kamera-Ansicht.
// Wird erst geladen, wenn jemand auf „Barcode scannen“ tippt (dynamischer Import in app.js).
// Abschalten: in der App unter Einstellungen → Barcode-Scanner.
// Ausbauen: siehe README, Abschnitt „Barcode-Scanner entfernen“.
import { isValidGtin, lookupProduct } from './product-lookup.js';

const FORMATS = ['EAN13', 'EAN8', 'UPCA', 'UPCE'];
let enginePromise = null;

function loadCss() {
  if (document.getElementById('scanner-css')) return;
  const l = document.createElement('link');
  l.id = 'scanner-css'; l.rel = 'stylesheet';
  l.href = new URL('../css/scanner.css', import.meta.url).href;
  document.head.appendChild(l);
}

/** Lädt die lokale Barcode-Bibliothek (zxing-wasm) – einmalig. */
export function loadEngine() {
  if (enginePromise) return enginePromise;
  enginePromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('./vendor/zxing-reader.js', import.meta.url).href;
    s.onload = async () => {
      try {
        const Z = window.ZXingWASM;
        const wasmUrl = new URL('./vendor/zxing_reader.wasm', import.meta.url).href;
        await Z.prepareZXingModule({
          overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) },
          fireImmediately: true,
        });
        resolve(Z);
      } catch (e) { reject(e); }
    };
    s.onerror = () => reject(new Error('Barcode-Bibliothek konnte nicht geladen werden'));
    document.head.appendChild(s);
  }).catch((e) => { enginePromise = null; throw e; });
  return enginePromise;
}

/** Liest einen Barcode aus ImageData oder einer Bilddatei. Gibt die Nummer oder null zurück. */
export async function decode(input) {
  const Z = await loadEngine();
  const results = await Z.readBarcodes(input, { formats: FORMATS, tryHarder: true, maxNumberOfSymbols: 1 });
  const hit = results.find((r) => r.isValid && isValidGtin(r.text));
  return hit ? hit.text : null;
}

/**
 * Öffnet die Scan-Ansicht über dem Formular.
 * @returns {Promise<null | {code: string, result: object}>}  null = abgebrochen
 */
export function openScanner({ items = [] } = {}) {
  loadCss();
  return new Promise((resolve) => {
    const root = document.createElement('div');
    root.className = 'scanner';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'Barcode scannen');
    root.innerHTML = `
      <div class="scanner-video">
        <video playsinline muted autoplay></video>
        <div class="scanner-frame" aria-hidden="true"></div>
        <p class="scanner-msg" aria-live="polite">Kamera wird gestartet …</p>
      </div>
      <div class="scanner-panel">
        <p class="scanner-tip">Halten Sie den <b>Strichcode</b> der Packung in den Rahmen. Er wird automatisch erkannt.</p>
        <div class="btn-col">
          <label class="btn btn-block btn-secondary file-btn">Stattdessen ein Foto machen
            <input type="file" accept="image/*" capture="environment" class="scanner-photo"></label>
          <button type="button" class="btn btn-block btn-secondary" data-scan="manual">Nummer eintippen</button>
          <button type="button" class="btn btn-block btn-link" data-scan="cancel">Abbrechen</button>
        </div>
      </div>`;
    document.body.appendChild(root);
    const video = root.querySelector('video');
    const msg = root.querySelector('.scanner-msg');
    const panel = root.querySelector('.scanner-panel');
    let stream = null; let timer = null; let done = false; let busy = false;

    function stopCamera() {
      clearInterval(timer); timer = null;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    function finish(value) {
      if (done) return;
      done = true;
      stopCamera();
      root.remove();
      resolve(value);
    }

    async function found(code) {
      if (done) return;
      stopCamera();
      busy = true;
      msg.textContent = `Erkannt: ${code}`;
      panel.innerHTML = `<p class="scanner-tip"><b>Barcode erkannt.</b> Produkt wird gesucht …</p>`;
      const result = await lookupProduct(code, { items });
      finish({ code, result });
    }

    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-scan]');
      if (!b) return;
      if (b.dataset.scan === 'cancel') finish(null);
      if (b.dataset.scan === 'manual') showManual();
      if (b.dataset.scan === 'manual-ok') {
        const v = root.querySelector('#scan-manual').value.replace(/\D/g, '');
        if (isValidGtin(v)) found(v);
        else root.querySelector('#scan-manual-err').hidden = false;
      }
    });

    root.querySelector('.scanner-photo').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      msg.textContent = 'Foto wird gelesen …';
      try {
        const code = await decode(f);
        if (code) { found(code); return; }
      } catch { /* weiter unten */ }
      msg.textContent = 'Auf dem Foto wurde kein Strichcode erkannt. Bitte näher heran und gerade halten.';
    });

    function showManual() {
      stopCamera();
      panel.innerHTML = `
        <label class="field"><span class="label">Nummer unter dem Strichcode</span>
          <input id="scan-manual" type="text" inputmode="numeric" autocomplete="off" placeholder="z. B. 4008452011008"></label>
        <span class="error" id="scan-manual-err" hidden>Diese Nummer stimmt nicht. Bitte alle Ziffern prüfen.</span>
        <div class="btn-col">
          <button type="button" class="btn btn-block btn-primary" data-scan="manual-ok">Produkt suchen</button>
          <button type="button" class="btn btn-block btn-link" data-scan="cancel">Abbrechen</button>
        </div>`;
      msg.textContent = 'Die Nummer steht unter den Strichen.';
      root.querySelector('#scan-manual').focus();
    }

    async function start() {
      try {
        const enginePromiseLocal = loadEngine();
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('keine Kamera'), { name: 'NotSupported' });
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        if (done) { stopCamera(); return; }
        video.srcObject = stream;
        await video.play().catch(() => {});
        await enginePromiseLocal;
        msg.textContent = 'Strichcode in den Rahmen halten …';
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        timer = setInterval(async () => {
          if (busy || done || !video.videoWidth) return;
          busy = true;
          try {
            // Mittleren Bereich auswerten (dort liegt der Rahmen), auf max. 960 px verkleinert
            const vw = video.videoWidth; const vh = video.videoHeight;
            const cw = Math.round(vw * 0.9); const ch = Math.round(vh * 0.6);
            const scale = Math.min(1, 960 / cw);
            canvas.width = Math.round(cw * scale); canvas.height = Math.round(ch * scale);
            ctx.drawImage(video, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, canvas.width, canvas.height);
            const code = await decode(ctx.getImageData(0, 0, canvas.width, canvas.height));
            if (code) { busy = false; found(code); return; }
          } catch { /* nächster Versuch */ }
          busy = false;
        }, 250);
      } catch (e) {
        stopCamera();
        msg.textContent = e && e.name === 'NotAllowedError'
          ? 'Die Kamera wurde nicht erlaubt. Sie können stattdessen ein Foto machen oder die Nummer eintippen.'
          : 'Die Kamera kann hier nicht gestartet werden. Machen Sie stattdessen ein Foto oder tippen Sie die Nummer ein.';
      }
    }
    start();
  });
}
