// Dateien übergeben: Web Share API (Teilen-Menü) mit Download-Fallback.

/** Läuft die App vom Home-Bildschirm (Standalone) statt in einem Safari-Tab? */
export function isStandalone() {
  return window.navigator.standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches;
}

export function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/** Kann dieses Gerät Dateien über das Teilen-Menü weitergeben? */
export function canShareFile(file) {
  try {
    return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [file] }));
  } catch {
    return false;
  }
}

/** Startet einen klassischen Download (Fallback). */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 60_000);
}

/**
 * Teilt eine Datei über das iOS-Teilen-Menü; ohne Unterstützung wird sie heruntergeladen.
 * @returns 'shared' | 'downloaded' | 'cancelled'
 */
export async function shareOrDownload(file, { title } = {}) {
  if (canShareFile(file)) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (err) {
      if (err && err.name === 'AbortError') return 'cancelled';
      // z. B. NotAllowedError -> auf Download ausweichen
    }
  }
  downloadBlob(file, file.name);
  return 'downloaded';
}

// --- Base64url für UTF-8-Text (für die Übergabe an Safari per URL-Fragment) ---

export function toBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(b64) {
  const s = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
