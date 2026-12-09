# INFINITI: zentrale Aufgabenliste

Stand: 9. Dezember 2026, Version 0.9.0.

Diese Liste ist die eine Stelle, an der steht, was gebaut ist, was geprüft ist
und was fehlt. Sie wird bei jeder Änderung mitgepflegt.

## Status

| Status | Bedeutung |
|---|---|
| geplant | Noch nicht umgesetzt. |
| in Arbeit | Teilweise umgesetzt, noch nicht vollständig nutzbar. |
| fertig | Umgesetzt und im Browser von Hand geprüft, aber ohne eigenen automatischen Test. |
| getestet | Umgesetzt und durch automatische Tests abgedeckt (`npm test` oder `npm run e2e`). |

Automatische Tests heute: 110 Unit-Tests in 9 Dateien (Vitest) und 40 Browser-Prüfungen
(Playwright, `e2e/run.mjs`) gegen den Produktions-Build mit strenger CSP, auch in einer
simulierten Claude-Umgebung. Die
Browser-Prüfungen öffnen alle 14 Apps und brechen bei jedem Konsolenfehler ab. Ein
eigener Durchlauf bedient INFINITI nur mit simulierten Handdaten (ohne Maus und
Tastatur).
Für eine App heißt "getestet" deshalb mindestens: startet fehlerfrei. Welche
Funktionen darüber hinaus Unit-Tests haben, steht in der Spalte Nachweis.

## Kern

| Aufgabe | Status | Nachweis |
|---|---|---|
| Virtuelles Dateisystem in IndexedDB (Ordner, Papierkorb, Suche, Tags) | getestet | `tests/core.test.ts` |
| Automatische lokale Backups, ZIP-Download, Wiederherstellung mit CRC-32-Prüfung | getestet | `tests/core.test.ts` (zip, virtual file system) |
| Aktionssystem mit Herkunft (Nutzer, Stimme, KI, Hand) und Aktionsprotokoll | getestet | `tests/core.test.ts` (actions) |
| Dateiprüfung: ausführbare Dateien und Skripte werden abgelehnt | getestet | `tests/core.test.ts` (file safety) |
| Not-Aus (dreimal Esc): stoppt Kamera, Mikrofon, Audio, KI | getestet | `e2e/run.mjs` |
| Strenge Content Security Policy ohne Verstöße | getestet | `e2e/run.mjs` |
| Berechtigungen mit Zustimmung, Widerruf, sichtbare Sensoren in der Menüleiste | fertig | |
| Einstellungen, helles und dunkles Design, Akzentfarben, Hintergründe | fertig | |
| Hardware-Analyse und Leistungsstufen (Sparsam, Ausgewogen, Hoch) | fertig | |
| Installierbare Web-App mit Offline-Cache (Service Worker, `precache.json`) | fertig | |
| Lokaler Webserver `scripts/serve.mjs` (nur localhost, CSP, Pfadprüfung) | fertig | |
| Cloud-Sync | geplant | Bewusst nicht gebaut, siehe [LIMITS.md](LIMITS.md) |

## Oberfläche

| Aufgabe | Status | Nachweis |
|---|---|---|
| Launcher mit Suche (Strg+K) | getestet | `e2e/run.mjs` |
| Desktop, Dock, Menüleiste, Widgets | fertig | |
| Fensterverwaltung: verschieben, Größe, maximieren, nebeneinander | fertig | |
| Kontrollzentrum | fertig | |
| Ersteinrichtung (Name, Design, Berechtigungen) | fertig | |
| Weg zurück zum normalen System (Logo-Menü, "INFINITI verlassen") | fertig | |

## Assistent und KI

| Aufgabe | Status | Nachweis |
|---|---|---|
| Offline-Befehle (Apps öffnen, Timer, Rechnen, Notizen, Fenster) | getestet | `tests/intents.test.ts`, `e2e/run.mjs` |
| Schutz vor Prompt Injection (Taint, Bestätigung nach fremden Inhalten) | getestet | `tests/guard.test.ts` |
| Anbieterwahl: Claude (in der Claude-App), Browser-KI, OpenAI-kompatibel | getestet | `tests/guard.test.ts` (provider helpers) |
| Lokaler KI-Proxy `server/ai-proxy.mjs` (Token, CORS, Tageslimit) | fertig | Von Hand mit Testskript geprüft, nicht in CI |
| Recherche mit Quellen (Wikipedia) | fertig | |
| Pixel-Orb mit allen Zuständen | fertig | |

## Eingabe

| Aufgabe | Status | Nachweis |
|---|---|---|
| Kalibrierung der Handsteuerung | getestet | `tests/calib.test.ts` |
| Doppelklatschen erkennen | getestet | `tests/calib.test.ts` (double clap detector) |
| Handtracking mit MediaPipe (Zeiger, Pinch, Faust zum Scrollen) | fertig | Erkennung braucht eine echte Hand vor der Kamera; Start mit Testkamera in `e2e/run.mjs` |
| Bedienung nur mit der Hand: Durchlauf Suche, Tippen, App starten, Kontextmenü, Auswahlliste, Regler, Doppelklick | getestet | `e2e/run.mjs` (Nur-Hand-Durchlauf mit simulierten Handdaten) |
| Bildschirmtastatur (QWERTZ mit Umlauten und ß, Umschalten und Feststellen, Zeichen, Löschen mit Wiederholung, Eingabe, Pfeile, Esc), öffnet sich bei Textfeldern | getestet | `tests/hands.test.ts`, `e2e/run.mjs` |
| Haltegesten: Victory halten = Suche, Daumen hoch halten = Tastatur, mit Fortschrittsring | getestet | `tests/hands.test.ts` (held gestures), `e2e/run.mjs` |
| Rechtsklick (Daumen an Mittelfinger) und Doppelklick (zweimal Pinch) | getestet | `e2e/run.mjs` |
| Zielhilfe: Pinch knapp neben einem Knopf trifft ihn, Hervorhebung des Ziels | getestet | `tests/hands.test.ts` (target assist) |
| Schieberegler, Auswahllisten, Farb- und Datumsfelder per Hand | getestet | Regler und Auswahlliste in `e2e/run.mjs`; Farb- und Datumsauswahl nur als Logik in `tests/hands.test.ts` |
| Handsteuerung beim Start automatisch einschalten (nur auf Wunsch und bei dauerhafter Kameraerlaubnis) | getestet | `e2e/run.mjs` (mit und ohne Erlaubnis) |
| Hinweis statt stillem Fehler, wenn der Browser einen echten Klick verlangt (Ton, Vollbild, Dateidialog) | fertig | |
| Wake Word "INFINITI" und Sprachbefehle | fertig | Hängt von der Spracherkennung des Browsers ab |
| Sprachausgabe | fertig | |

## Apps

| App | Status | Nachweis und Umfang |
|---|---|---|
| Assistent | getestet | Chat, Befehle, Timer, Recherche |
| Handsteuerung | getestet | Kalibrierung, Gestentest, Zielübungen |
| Dateien | getestet | Liste und Raster, Vorschau, Tags, Suche, Papierkorb, Import und Export |
| Notizen | getestet | Markdown mit Vorschau, Skizzen, Tags, Favoriten, Suche |
| Projekte | getestet | Board, Liste, Aufgaben mit Status und Priorität, verknüpfte Dateien |
| Galerie | getestet | Bilder, Videos, 3D-Modelle, Diashow, Drehen, Helligkeit, Kontrast, Filter |
| 3D Studio | getestet | `tests/studio3d.test.ts`, Umfang im Abschnitt unten |
| AIR Music Studio | getestet | `tests/music.test.ts` (eigene Instrumente, Arrangement) |
| Musikbibliothek | getestet | Sounds, Aufnahmen, Instrumente, Presets |
| AIR Draw | getestet | `tests/air.test.ts` (Striche 2D und 3D) |
| AIR 3D | getestet | Objekte greifen, drehen, skalieren, Leuchten |
| AIR DJ | getestet | `tests/airdj.test.ts` (Beat-Erkennung, Raster, Hilfsfunktionen) |
| AIR Control | getestet | `tests/air.test.ts` (Layouts) |
| Einstellungen | getestet | Design, Sensoren, KI, Speicher, Datenschutz, Leistung, Updates |

## 3D Studio

3D Studio ist an professionellen 3D-Programmen orientiert, aber bewusst kleiner.
Es ist kein Ersatz für Blender, und diese Liste zeigt, warum.

### Vorhanden

| Bereich | Status | Umfang |
|---|---|---|
| Grundkörper | getestet | Würfel, UV-Kugel, Ikosphäre, Zylinder, Kegel, Torus, Ebene, Text, Kurve, leeres Objekt |
| Bearbeitungsmodus | getestet | Extrudieren, Einfügen, Unterteilen, Zusammenführen, Messer, Fläche erzeugen, Löschen, Normalen umdrehen |
| Modifikatoren | getestet | Spiegeln, Array, Verdicken, Subdivision Surface (Catmull-Clark) |
| Szenendatei `.i3d` | getestet | Speichern, Laden, Prüfung beim Öffnen |
| Sculpten | fertig | Pinsel Zeichnen, Glätten, Greifen, Aufblasen, Kneifen, Abflachen |
| Materialien | fertig | PBR (Farbe, Metall, Rauheit, Emission, Alpha), Shader-Knoten: Schachbrett, Rauschen, Verlauf, Ziegel, Bildtextur, Farbe mischen |
| Geometrie-Knoten | fertig | Grundkörper, Transformieren, Glätten, Zusammenführen, Punkte erzeugen, auf Punkten instanzieren |
| Licht und Kamera | fertig | Punkt, Spot, Sonne, Himmel, Fläche; mehrere Kameras, aktive Kamera |
| Animation | fertig | Schlüsselbilder für Position, Drehung, Skalierung, Farbe und Knochen, Zeitleiste, weiche oder lineare Übergänge |
| Skelett | fertig | Knochen, automatische Gewichte, Posen |
| Physik | fertig | Starrkörper, Kollisionsobjekte, Stoff (cannon-es) |
| Partikel | fertig | Partikelsystem mit Emitter |
| Rendern | fertig | Bild als PNG nach /Bilder, Animation als PNG-Sequenz (ZIP) oder WebM |
| Compositing | fertig | Bloom, Vignette, Körnung, Schärfen, chromatische Aberration |
| Import | fertig | OBJ, STL, PLY, glTF, GLB, FBX |
| Export | fertig | OBJ, STL, PLY, glTF, GLB |
| Rückgängig und Wiederholen | fertig | |

### Fehlt gegenüber Blender

| Aufgabe | Status | Hinweis |
|---|---|---|
| Abschrägen (Bevel) und Kantenschleifen (Loop Cut) | geplant | Wichtigste Lücke beim Modellieren |
| Boolesche Operationen | geplant | |
| UV-Abwicklung und UV-Editor | geplant | UVs kommen nur von Grundkörpern und Importen |
| Physikalisch genauer Renderer (Pfadverfolgung) | geplant | Heute Rasterisierung mit Schatten und Umgebungslicht |
| Kurven-Editor für Animationen | geplant | Übergänge nur weich oder linear |
| Formschlüssel (Shape Keys) | geplant | |
| Texturmalen | geplant | |
| Flüssigkeit, Rauch, Haare | geplant | |
| Video-Sequenzer | geplant | Datenmodell vorhanden, keine Oberfläche |
| Skripte und Add-ons | geplant | Nicht vorgesehen, Sicherheitsgründe |

## Website und Veröffentlichung

| Aufgabe | Status | Nachweis |
|---|---|---|
| Produktwebsite `website/` mit echten Screenshots | fertig | `node website/build.mjs` |
| Screenshots aus der laufenden App | getestet | `node e2e/run.mjs --shots-only` |
| Veröffentlichung als Claude-Artefakt (App und Website) | fertig | Ohne Kamera, Handmodell und Service Worker, siehe [LIMITS.md](LIMITS.md) |
| Native Installer (.exe, .dmg, .deb) | geplant | Braucht kostenpflichtige Signaturzertifikate, siehe [LIMITS.md](LIMITS.md) |
