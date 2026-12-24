# Notvorrat

Eine kleine Web-App fürs iPhone, mit der man den Notvorrat an Lebensmitteln und Getränken
für Stromausfälle im Blick behält: was da ist, wie viel und wann es abläuft. Rechtzeitig vor dem Ablauf
kommt eine Erinnerung über den iPhone-Kalender.

- **Kein App Store, kein Konto, kein Server.** Alle Daten bleiben auf dem iPhone (IndexedDB).
- **Funktioniert komplett offline.** Ein Service Worker hält alle Dateien vor, die App startet also auch beim Blackout.
- **Für ältere Nutzerinnen gemacht:** normale iOS-Schriftgröße (Fließtext 17 px), Touch-Flächen ab 44 px, klare Beschriftungen,
  hoher Kontrast, standardmäßig hell (Dunkelmodus in den Einstellungen wählbar), Safe Areas (Notch und Home-Indikator).
- **Reines HTML, CSS und JavaScript (ES-Module) ohne Build-Schritt** und ohne externe CDNs.

| Liste | Kalender-Übergabe | Checkliste | Dark Mode |
|---|---|---|---|
| ![Liste](docs/screenshots/02-liste.png) | ![Kalender](docs/screenshots/05-kalender-uebergabe.png) | ![Checkliste](docs/screenshots/07-checkliste.png) | ![Dark](docs/screenshots/08-dark-liste.png) |

---

## Anleitung für die Nutzerin (Kurzfassung)

> Eine größere, druckbare Fassung gibt es in der App unter **Einstellungen → Anleitung anzeigen**
> (Datei `anleitung.html`, Knopf „Anleitung drucken“). Wird sie von der veröffentlichten Adresse geöffnet,
> trägt sie die richtige Adresse automatisch ein.

1. **Link in Safari öffnen:** In Safari die Adresse `https://<github-name>.github.io/notvorrat/` eingeben.
2. **Zum Home-Bildschirm:** Auf den Teilen-Knopf tippen (Quadrat mit Pfeil nach oben; unter iOS 26 erst auf **•••**,
   dann **Teilen**). Dann **„Zum Home-Bildschirm“** und **„Hinzufügen“**. Die App ab jetzt immer über das dunkelgrüne Symbol öffnen.
3. **Erster Artikel:** **„＋ Artikel hinzufügen“**, Name, Menge und Datum eintragen, dann **„Speichern“**.
   Rosa mit Ausrufezeichen heißt abgelaufen, Gelb mit Uhr läuft bald ab, Grün mit Häkchen ist in Ordnung.
4. **Erinnerungen in den Kalender:** Unten auf **„Kalender“** tippen, dann **„Neue Erinnerungen zum Kalender hinzufügen“** und
   **„Zum Kalender“**. Safari öffnet sich: dort auf **„Termine zum Kalender hinzufügen“**, dann oben rechts auf
   **„Alle hinzufügen“**. Zurück in der App **„Ja, hat geklappt“** antippen.
5. **Sicherung:** **„Einstellungen“**, dann **„Sicherung erstellen“**, **„In Dateien sichern“**, **iCloud Drive** und **„Sichern“**.

Für Bilder in einer gedruckten Fassung eignen sich die Screenshots in `docs/screenshots/` und eigene
Bildschirmfotos vom iPhone (Seitentaste und Lauter-Taste gleichzeitig drücken).

---

## Funktionen

| # | Funktion | Umsetzung |
|---|---|---|
| 1 | Artikel: Name, Kategorie, Menge und Einheit, Ablaufdatum, Lagerort, Notiz; Anlegen in fünf Schritten (Name/Barcode, Menge, Haltbarkeit, Kategorie, Lagerort/Notiz) mit Weiter und Zurück | `js/app.js` (`openItemForm()`), Lagerort-Vorschläge per `datalist` |
| 2 | Hinzufügen, Bearbeiten, Löschen (mit Rückfrage), „Verbraucht“ (Menge per −/+ verringern oder „Alles verbraucht“) | eigene große Dialoge statt `confirm()` |
| 3 | Sortierung (Standard: Ablaufdatum, sonst Name oder Kategorie), Farben Rosa/Gelb/Grün mit Symbol, Warnschwelle einstellbar | `js/dates.js` → `expiryStatus()` |
| 4 | Große Hinweiskarte „X abgelaufen, Y laufen bald ab“ mit Knopf „Diese Artikel anzeigen“ | `summaryCard()` |
| 5 | Suche (Name, Lagerort, Notiz) und Filter nach Kategorie | nur die Liste wird neu gezeichnet, die Tastatur bleibt offen |
| 6 | Kalender-Erinnerungen als `.ics` mit stabiler UID; nur neue oder geänderte Artikel | `js/ics.js`, `js/calendar-delivery.js`, `kalender.html` |
| 7 | Sicherung und Wiederherstellung als JSON | `makeBackup()`, `parseBackup()` |
| 8 | BBK-Checkliste für 10 Tage zum Abhaken (mit Fortschritt), nach Personenzahl skaliert; „Eintragen“ übernimmt einen Eintrag in den Vorrat und hakt ihn ab | `js/bbk.js`, `renderCheckliste()` |
| 9 | Optional: Barcode scannen (Kamera, Foto oder Nummer) → Name und Kategorie aus Open Food Facts; in den Einstellungen abschaltbar | `js/scanner.js`, `js/product-lookup.js` |

### Farblogik

Die Logik ist bewusst einfach und steht in `tests/unit.test.mjs` als Test:

| Ablaufdatum | Farbe | Text |
|---|---|---|
| gestern oder früher | Rosa | „Seit gestern abgelaufen“ |
| **heute** | Gelb | „Läuft heute ab“ (das Mindesthaltbarkeitsdatum gilt bis einschließlich heute) |
| morgen | Gelb | „Läuft morgen ab“ |
| in genau 30 Tagen (Standard-Schwelle) | Gelb | „Läuft in 30 Tagen ab“ |
| in 31 Tagen | Grün | „Haltbar bis …“ |
| kein Datum | Grau | „Ohne Ablaufdatum“ (in der Liste ganz unten) |

„Heute“ wird immer in **Europe/Berlin** bestimmt (`Intl.DateTimeFormat` mit `timeZone`). Ablaufdaten sind reine
Datums-Strings (`YYYY-MM-DD`) ohne Uhrzeit. Differenzen werden über UTC-Tageszahlen gerechnet, die Zeitumstellung
spielt also keine Rolle. Kommt die App aus dem Hintergrund zurück, etwa nach Mitternacht, zeichnet sie die Farben neu.

### Kalender-Erinnerungen

- Für jeden Artikel mit künftigem Ablaufdatum gibt es einen **ganztägigen Termin** „Notvorrat: [Name] läuft ab“
  (`DTSTART;VALUE=DATE`) mit zwei **VALARM**: X Tage vorher um 9:00 Uhr (`TRIGGER:-P13DT15H` bei 14 Tagen) und am Tag
  selbst um 9:00 Uhr (`TRIGGER:PT9H`). So macht es auch Apple bei Ganztagsterminen. Ohne die 9-Uhr-Verschiebung käme
  die Erinnerung um Mitternacht.
- **Stabile UID** je Artikel (`<uuid>@notvorrat.app`) und eine **SEQUENCE**, die bei jeder Änderung hochzählt.
- **Keine Dubletten:** Die App merkt sich je Artikel einen „Fingerabdruck“ (Name, Datum, Lagerort, Kategorie,
  Vorlaufzeit) des letzten Exports. „Neue Erinnerungen zum Kalender hinzufügen“ exportiert nur Artikel, deren
  Fingerabdruck fehlt oder sich geändert hat. Mengenänderungen lösen absichtlich **keinen** neuen Export aus.
- Als exportiert gilt ein Artikel erst, wenn die Nutzerin **„Ja, hat geklappt“** antippt. Bricht sie ab, wird nichts
  übersprungen.
- Format nach RFC 5545: CRLF, Zeilen auf 75 Oktette gefaltet (UTF-8-sicher, Umlaute und Emoji werden nicht
  zerschnitten), Text-Escaping für `, ; \` und Zeilenumbrüche.

#### Wie kommt die Datei auf dem iPhone in den Kalender?

Gewünscht war Web Share API, Download als Fallback und Safari, falls Standalone nicht klappt.
Umgesetzt ist es so, und zwar aus einem bestimmten Grund:

Das iOS-Teilen-Menü bietet für `.ics`-Dateien in der Regel **keinen** Eintrag „Kalender“ an. Die Nutzerin müsste
also über „In Dateien sichern“ und die Dateien-App gehen, was für sie zu viele Schritte sind. Zuverlässig ist dagegen der
Weg, den jede Website mit „Zum Kalender hinzufügen“ nutzt: Safari öffnet eine **Adresse mit dem Dateityp
`text/calendar`** und zeigt die Vorschau mit **„Alle hinzufügen“**. Deshalb:

1. **Hauptweg in einem Safari-Tab:** Die App legt die Datei in den Cache. Der Service Worker liefert sie unter
   `…/kalender.ics?t=<zufall>` mit `Content-Type: text/calendar` aus, also wie ein echter Server, nur ohne Server.
2. **Hauptweg vom Home-Bildschirm (Standalone):** Dass Dateien in iOS-Standalone-Web-Apps an die Kalendervorschau
   übergeben werden, ist nicht verlässlich. Darum öffnet „Zum Kalender“ die Seite `kalender.html` per
   `target="_blank"` **in Safari**. Die Artikeldaten reisen kompakt im **URL-Fragment** (`#d=…`). Das Fragment wird
   nie an einen Server geschickt, die Daten verlassen das Gerät also nicht. `kalender.html` baut die `.ics` neu,
   registriert in Safari den Service Worker und bietet den großen Knopf „Termine zum Kalender hinzufügen“ an
   (Weg 1, notfalls als Blob-URL). Dafür braucht es **einmal Internet**, weil Safari und die Home-Bildschirm-App
   getrennten Speicher haben.
3. **„Nein, hat nicht geklappt“** zeigt die Alternativen: **Teilen-Menü** (`navigator.share({ files })` mit
   `.ics`-Datei), in der Standalone-App zusätzlich „Kalenderdatei hier öffnen“, und als letzten Fallback einen
   **Download-Link**.

> ⚠️ **Auf einem echten iPhone noch zu prüfen:** Getestet ist alles in Chromium mit iPhone-Emulation (siehe unten),
> nicht auf einem physischen iPhone. Ob iOS die vom Service Worker gelieferte Datei direkt als Kalendervorschau
> anzeigt und ob `target="_blank"` aus der Standalone-App in Safari öffnet, hängt von der iOS-Version ab. Bitte
> einmal mit dieser Liste prüfen:
>
> 1. Safari-Tab: Kalender → „Neue Erinnerungen …“ → „Zum Kalender“. Erscheint „Alle hinzufügen“?
> 2. Vom Home-Bildschirm: dasselbe. Öffnet sich Safari mit „Termine übernehmen“? Und erscheint nach dem Knopf „Termine zum Kalender hinzufügen“
>    „Alle hinzufügen“?
> 3. Falls nicht: „Andere Methode versuchen“ (Blob) bzw. in der App „Nein“ → „Datei teilen …“ testen.
> 4. Die Termine im Kalender prüfen: ganztägig, mit zwei Hinweisen (14 Tage vorher, am Tag)?
> 5. Denselben Export noch einmal ausführen: Sind Termine doppelt? (Gleiche UID; iOS aktualisiert normalerweise.)
>
> Je nach Ergebnis lässt sich die Reihenfolge der Wege in `startExport()` (`js/app.js`) leicht tauschen.

Verbrauchte oder gelöschte Artikel werden **nicht automatisch** aus dem Kalender entfernt. Eine Web-App darf keine
Termine löschen. Steht noch ein künftiger Termin im Kalender, fragt die App nach dem Entfernen „Auch den Termin
löschen?“ und öffnet mit `calshow:<Sekunden seit 1.1.2001>` den Kalender an diesem Tag (`afterRemove()` in `js/app.js`,
`calendarDayUrl()` in `js/ics.js`). Der Link ist von Apple nicht dokumentiert, funktionierte im Test aber in Safari. Die Terminbeschreibung sagt deshalb: „Schon verbraucht? Dann können Sie diesen
Termin einfach löschen.“

### Datensicherung

- „Sicherung erstellen“ teilt `notvorrat-sicherung-JJJJ-MM-TT.json` über das Teilen-Menü (`navigator.share`), zum
  Beispiel „In Dateien sichern“ → iCloud Drive. Ohne Web Share API wird die Datei heruntergeladen.
- „Sicherung wiederherstellen“ prüft die Datei (`app: "notvorrat"`), bereinigt jeden Artikel, zeigt Datum und Anzahl
  und **ersetzt** nach Rückfrage die Liste (in einer einzigen IndexedDB-Transaktion).
- Wann die letzte Sicherung gemacht wurde, steht in den Einstellungen. Eine Erinnerung daran gibt es nicht.
- Format:
  ```json
  { "app": "notvorrat", "format": 1, "exportedAt": "2026-12-13T10:00:00.000Z",
    "settings": { "warnDays": 30, "alarmDays": 14, "persons": 1 }, "checklist": ["nudeln", "wasser"],
    "items": [ { "id": "uuid", "name": "Mineralwasser", "category": "Getränke", "quantity": 12, "unit": "Liter",
                 "expiry": "2027-01-12", "location": "Keller", "note": "", "calExport": { "fp": "…", "seq": 0, "at": "…" } } ] }
  ```

### BBK-Checkliste

Die Mengen stammen aus der Checkliste des Bundesamts für Bevölkerungsschutz und Katastrophenhilfe für 10 Tage pro
Person: 20 l Getränke, 3,5 kg Getreideprodukte, 4,0 kg Gemüse und Hülsenfrüchte, 2,5 kg Obst und Nüsse, 2,6 kg Milchprodukte,
1,5 kg Fisch, Fleisch und Eier, 0,357 kg Fette. Dazu kommen Hygiene, Hausapotheke und Dinge für den Stromausfall. Die Haken werden auf dem Gerät gespeichert und sind in der Sicherung enthalten. Die
Aufteilung auf einzelne Beispielartikel ist ein Vorschlag. Bitte gelegentlich mit
[bbk.bund.de](https://www.bbk.bund.de) abgleichen.

### Barcode-Scanner (optional, abschaltbar, ausbaubar)

Im Formular „Neuer Artikel“ gibt es den Knopf **„Barcode scannen“**:

1. Die Kamera startet und erkennt den Strichcode (EAN-13, EAN-8, UPC-A/E) automatisch.
   Ausweichwege sind **„Stattdessen ein Foto machen“** und **„Nummer eintippen“** (mit Prüfziffernkontrolle).
2. Zur Nummer wird der Name gesucht: zuerst **im eigenen Vorrat** (das klappt auch offline),
   dann bei **Open Food Facts**, für Drogerieartikel bei **Open Beauty Facts**.
3. Name („Marke Produkt (Packungsgröße)“) und Kategorie werden eingetragen. **Menge und Ablaufdatum trägt sie
   selbst ein.** Das Datum steht nicht im Barcode, und Texterkennung ist bei Stempeldruck zu unzuverlässig.

- **Datenschutz:** Ins Internet geht nur die Barcode-Nummer (`…/api/v2/product/<nummer>.json`), sonst nichts.
  Der Hinweis dazu steht in den Einstellungen.
- **Technik:** [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) 3.1.8 (MIT), lokal in `js/vendor/`, rund 1 MB.
  Es wird erst geladen, wenn jemand auf „Barcode scannen“ tippt, und ist für den Offline-Betrieb vorab im Cache.
- **Auf dem iPhone prüfen:** Kamera-Freigabe in der Home-Bildschirm-App (iOS fragt beim ersten Scan nach)
  und Erkennung bei schlechtem Licht.

#### Abschalten (ohne Code)

In der App: **Einstellungen → Barcode-Scanner** → Haken entfernen. Der Knopf verschwindet, und der Scanner wird
nie geladen. Es gibt dann weder eine Kamera-Abfrage noch Anfragen ins Internet. Der Haken ist Teil der Sicherung.

#### Barcode-Scanner entfernen (Code)

Der Scanner steckt in **einem einzigen Commit** („Optionaler Barcode-Scanner“). Zusätzlich liegt der Stand davor
im Branch `vor-barcode-scanner`.

- **Am einfachsten:** den Commit rückgängig machen. Die anderen Änderungen bleiben erhalten:
  ```bash
  git revert <commit-des-scanners>
  ```
  ```bash
  git push
  ```
- **Von Hand:** die Dateien `js/scanner.js`, `js/product-lookup.js`, `css/scanner.css`, `js/vendor/` und
  `tests/fixtures/` löschen. Dann alle Stellen entfernen, die mit „optionaler Barcode-Scanner“ bzw. `scanner`
  markiert sind: in `js/app.js` (Knopf im Formular, Einstellung, `DEFAULT_SETTINGS.scanner`), `sw.js` (5 Zeilen in
  `ASSETS`), am Ende von `css/app.css` und die vier „Barcode-Scanner“-Schritte in `tests/e2e.mjs` sowie die drei
  Unit-Tests am Ende von `tests/unit.test.mjs`.

Gespeicherte Artikel behalten nach dem Ausbau einfach ihr unbenutztes Feld `barcode`. Das schadet nicht.

Hinweis zu den Kategorien: Statt „Babynahrung/Sonstiges“ heißt die Kategorie in der App **„Babynahrung“**, weil es
„Sonstiges“ schon als eigene Kategorie gibt und zwei ähnliche Einträge verwirren würden.

---

## Veröffentlichung auf GitHub Pages

1. Ein (gern privates¹) Repository `notvorrat` anlegen und diesen Ordner hineinpushen:
   ```bash
   git remote add origin git@github.com:<github-name>/notvorrat.git
   ```
   ```bash
   git push -u origin main
   ```
2. Auf GitHub: **Settings → Pages → Build and deployment → Source: „GitHub Actions“**.
3. Der Workflow `.github/workflows/pages.yml` läuft bei jedem Push auf `main`:
   - Unit-Tests, E2E-Tests (Playwright/Chromium) und `.ics`-Validierung mit Python `icalendar`
   - stellt nur die App-Dateien in `_site/` zusammen
   - setzt `VERSION` in `sw.js` auf den Commit-Hash. So lädt das iPhone nach einer Veröffentlichung beim nächsten
     Start automatisch die neue Fassung.
   - veröffentlicht unter `https://<github-name>.github.io/notvorrat/`

Alle Pfade sind relativ. Die App läuft daher unter jedem Unterpfad und auch mit eigener Domain.

¹ GitHub Pages aus privaten Repositories setzt ein kostenpflichtiges GitHub-Konto voraus. Die *veröffentlichte Seite*
ist immer öffentlich erreichbar, enthält aber keine persönlichen Daten: Die liegen nur auf dem iPhone.

**Updates:** Ohne den Workflow muss man bei jeder Änderung `VERSION` in `sw.js` selbst erhöhen. Sonst liefert der
Service Worker die alte Fassung aus dem Cache.

---

## Lokal entwickeln und testen

```bash
npm install
```
```bash
npm start
```
Die App läuft dann unter <http://localhost:8080/notvorrat/>, wie bei GitHub Pages unter einem Unterpfad.

```bash
npm run test:unit
```
```bash
npm run test:e2e
```
```bash
python3 tests/validate_ics.py tests/out/export.ics tests/out/export-update.ics
```

Die E2E-Tests brauchen Playwright mit Chromium (`npm install --no-save playwright && npx playwright install chromium`).
Die Python-Prüfung braucht `pip install icalendar`.

**Was getestet wird:**

- *Unit (22 Tests):* Berlin-„heute“ um Mitternacht in Winter- und Sommerzeit und an Silvester; Tagesdifferenzen über die
  Zeitumstellung und das Schaltjahr; Farblogik gestern/heute/morgen/30/31 Tage und eine geänderte Schwelle; RFC-5545-Escaping
  und -Zeilenfaltung mit Umlauten und Emoji; vollständige `.ics` mit **ical.js** (Mozilla) geparst und Alarmzeit
  nachgerechnet; Export-Merker (neu/geändert/Mengenänderung/abgelaufen/ohne Datum); Hin- und Rückweg der Safari-Übergabe.
- *E2E (26 Schritte, Chromium mit iPhone-13-Emulation, Zeitzone Europe/Berlin):* Anlegen mit Pflichtfeldprüfung,
  Farben und Sortierung, Suche und Filter, Menge verringern, Bearbeiten und Löschen mit Rückfrage, **Persistenz nach
  vollständigem Browser-Neustart**, **Offline-Start bei gestopptem Server** (inklusive Neustart im Offline-Zustand und
  Anlegen eines Artikels), **`.ics`-Export über die Service-Worker-Adresse** (Dateityp `text/calendar` und Inhalt geprüft),
  keine Dubletten nach „Ja, hat geklappt“, gleiche UID mit SEQUENCE 1 bei Änderung, Übergabeseite `kalender.html`,
  Standalone-Verhalten (`target=_blank`), Sicherung und Wiederherstellung (auch mit ungültiger Datei),
  Alter der Sicherung, Warnschwelle, Checkliste (Abhaken, Neuladen, automatisches Abhaken, Sicherung, Zurücksetzen), Layoutregeln (kein horizontales Scrollen,
  Barcode-Scanner (Foto, Eintippen mit Prüfziffer, „schon im Vorrat“ ohne Netzanfrage, unbekanntes Produkt, Abschalten, Live-Kamera mit simuliertem Kamerabild; Open Food Facts wird dabei simuliert), Touch-Flächen ≥ 44 px, Fließtext ≥ 17 px und Nebentexte ≥ 15 px, keine abgeschnittenen Tab-Beschriftungen), Screenshots hell und dunkel.
- *Python `icalendar`:* zweite, unabhängige Prüfung der exportierten Dateien (CRLF, ≤ 75 Oktette, Pflichtfelder,
  ganztägig, eindeutige UIDs, zwei Alarme).

**Nicht automatisch testbar** ist das Verhalten auf einem echten iPhone (Safari/WebKit, Standalone, Kalender-Import).
Dafür gibt es die Prüfliste im Abschnitt „Kalender-Erinnerungen“.

---

## Aufbau

```
index.html              App-Gerüst (Kopfzeile, 4 Bereiche, Tab-Leiste, Dialog, Hinweis)
kalender.html           Übergabeseite für Safari (Termine → Kalender)
anleitung.html          Anleitung für die Nutzerin, druckbar (A4)
manifest.webmanifest    Name, Icons, display: standalone
sw.js                   Service Worker: Offline-Cache + Auslieferung der .ics-Datei
js/theme.js             Hell (Standard), Dunkel oder wie iPhone
css/app.css             Gestaltung inkl. Dark Mode und Safe Areas
js/app.js               Oberfläche und Abläufe
js/db.js                IndexedDB-Wrapper (items, meta)
js/dates.js             Datumslogik Europe/Berlin, Farblogik
js/ics.js               iCalendar-Erzeugung (RFC 5545), Export-Merker
js/calendar-delivery.js Übergabe an den Kalender (Service-Worker-URL / Blob / Safari)
js/share.js             Web Share API, Download, Base64url
js/bbk.js               BBK-Checkliste
js/kalender.js          Logik der Übergabeseite
js/scanner.js           optional: Kamera-Ansicht des Barcode-Scanners
js/product-lookup.js    optional: Prüfziffer, Produktsuche (Open Food Facts)
js/vendor/              optional: zxing-wasm (Barcode-Erkennung), MIT-Lizenz
css/scanner.css         optional: Gestaltung der Kamera-Ansicht
icons/                  apple-touch-icon (180), 192, 512, maskable 512 (aus tools/make-icons.mjs)
tests/                  Unit-, E2E- und Python-Validierung
tools/serve.mjs         lokaler Server unter /notvorrat/
.github/workflows/      Tests + Veröffentlichung auf GitHub Pages
```

## Datenschutz

Keine Analyse, keine Cookies, keine externen Anfragen. Die App lädt nur ihre eigenen Dateien. Die Daten liegen in
IndexedDB auf dem Gerät. Beim Start bittet die App per `navigator.storage.persist()` darum, dass sie nicht automatisch
gelöscht werden. Apps auf dem Home-Bildschirm sind unter iOS ohnehin von Safaris 7-Tage-Löschregel ausgenommen.
