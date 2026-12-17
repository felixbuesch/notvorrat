// OPTIONALER BARCODE-SCANNER – Produktsuche zur Barcode-Nummer.
// Fragt die freie Datenbank Open Food Facts (bzw. Open Beauty Facts für Drogerieartikel).
// Es wird ausschließlich die Barcode-Nummer gesendet – keine anderen Daten.
// Ausbauen: siehe README, Abschnitt „Barcode-Scanner entfernen“.

const SOURCES = [
  'https://world.openfoodfacts.org/api/v2/product/',
  'https://world.openbeautyfacts.org/api/v2/product/',
];
const FIELDS = 'product_name,product_name_de,generic_name_de,brands,quantity,categories_tags';

/** Prüft die Prüfziffer von EAN-8, UPC-A (12), EAN-13 und GTIN-14. */
export function isValidGtin(code) {
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(code)) return false;
  const digits = [...code].map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** Ordnet Open-Food-Facts-Kategorien den Kategorien der App zu. */
export function mapCategory(tags = [], beauty = false) {
  const t = tags.join(' ');
  if (/baby/.test(t)) return 'Babynahrung';
  if (beauty || /hygien|cosmetic|medic|pharma|soap|toothpaste/.test(t)) return 'Hygiene/Medizin';
  if (/meals|prepared|ready-|soups|ravioli|instant-noodle|fertig/.test(t)) return 'Fertiggerichte';
  if (/canned|conserve|in-jars|dosen/.test(t)) return 'Konserven';
  if (/beverage|water|juice|drinks|milks|teas|coffee|sodas/.test(t)) return 'Getränke';
  if (/pasta|rice|cereal|flour|crispbread|rusk|biscuit|cracker|grain|legume|lentil|oat|sugar|salt|nut|dried/.test(t)) return 'Trockenwaren';
  return 'Sonstiges';
}

/** Lesbarer Name: „Marke Produkt (1,5 l)“. */
export function buildName({ name = '', brand = '', size = '' }) {
  let n = String(name).trim();
  const b = String(brand).split(',')[0].trim();
  if (b && !n.toLocaleLowerCase('de').includes(b.toLocaleLowerCase('de'))) n = n ? `${b} ${n}` : b;
  const s = String(size).trim();
  if (n && s && !n.includes(s)) n = `${n} (${s})`;
  return n.slice(0, 120);
}

/** Wertet eine Antwort der Open-Food-Facts-API aus. */
export function parseOffResponse(json, beauty = false) {
  if (!json || json.status !== 1 || !json.product) return null;
  const p = json.product;
  const name = p.product_name_de || p.product_name || p.generic_name_de || '';
  if (!name && !p.brands) return null;
  return {
    name: buildName({ name, brand: p.brands, size: p.quantity }),
    category: mapCategory(p.categories_tags || [], beauty),
    size: p.quantity || '',
  };
}

/**
 * Sucht ein Produkt. Zuerst im eigenen Vorrat (klappt auch offline), dann online.
 * @returns {Promise<{status:'local'|'found'|'notfound'|'offline', name?, category?, item?}>}
 */
export async function lookupProduct(code, { items = [], fetchFn = fetch, timeoutMs = 8000 } = {}) {
  const known = items.find((it) => it.barcode === code);
  if (known) return { status: 'local', name: known.name, category: known.category, item: known };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { status: 'offline' };
  let anyAnswer = false;
  for (const [i, base] of SOURCES.entries()) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetchFn(`${base}${code}.json?fields=${FIELDS}`, { signal: ctrl.signal, credentials: 'omit' });
      anyAnswer = true;
      if (res.ok) {
        const hit = parseOffResponse(await res.json(), i === 1);
        if (hit) return { status: 'found', ...hit };
      }
    } catch { /* kein Netz oder Zeitüberschreitung */ } finally {
      clearTimeout(timer);
    }
  }
  return { status: anyAnswer ? 'notfound' : 'offline' };
}
