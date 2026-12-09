# Architektur von INFINITI

INFINITI ist eine einzelne Web-Anwendung (React 18, TypeScript, Vite). Sie läuft auf zwei
Wegen aus demselben Build:

- **Eigenständig** im Browser oder als installierte PWA (`npm run build`,
  `npm run serve`). Voller Zugriff auf Kamera, Mikrofon, lokale KI-Server und Recherche.
- **Als Artefakt in der Claude-App.** Die Sandbox sperrt das Netzwerk; Fähigkeiten wie
  KI (`sample`), Downloads, Sprachausgabe und Diktat kommen über `window.claude`.
  `src/core/platform.ts` erkennt den Host und meldet, was verfügbar ist.

## Schichten

```
src/
  core/        Grunddienste ohne UI-Abhängigkeit
  shell/       Desktop, Fenster, Dock, Menüleiste, Launcher, Kontrollzentrum, Widgets
  ui/          gemeinsame Bausteine (Buttons, Slider, Dialoge, Icons)
  input/       Handtracking (MediaPipe) und Sprache (Web Speech, Doppelklatschen)
  assistant/   Orb-Zustand, Befehlsparser, KI-Anbieter, Schutz vor Prompt Injection
  audio/       Audio-Engine für Music Studio und AIR DJ
  apps/<id>/   jede App mit manifest.tsx (wird automatisch gefunden) und App.tsx
```

### Core (`src/core`)

| Modul | Aufgabe |
|---|---|
| `store.ts` | kleiner Zustandsspeicher mit React-Hook (`createStore`, `useStore`) |
| `storage/vfs.ts` | virtuelles Dateisystem in IndexedDB: Ordner, Dateien, Metadaten, Tags, Papierkorb, Suche |
| `storage/backup.ts`, `storage/zip.ts` | Backups als ZIP mit CRC-Prüfung, automatische lokale Sicherungen, Wiederherstellung |
| `settings.ts` | versionierte Einstellungen in `localStorage` mit Migration |
| `permissions.ts` | Zustimmungen (Kamera, Mikrofon, KI, Netzwerk), aktive Sensoren für die Menüleiste |
| `actions.ts` | Aktions-Registry mit Parameterprüfung, kritische Aktionen mit Bestätigung |
| `actionlog.ts` | Aktionsprotokoll (wer, was, wann, Ergebnis) |
| `killswitch.ts` | Not-Aus: ruft alle registrierten Stopp-Funktionen auf |
| `hardware.ts` | Hardware-Analyse und Leistungsstufe (sparsam, ausgewogen, hoch) |
| `files.ts` | sicherer Import (Sperrliste, Magic-Bytes, Größenlimit) |
| `platform.ts` | Host-Erkennung, Claude-Fähigkeiten, Speichern von Dateien |
| `audio.ts` | gemeinsamer AudioContext und Master-Ausgang |
| `notifications.ts`, `dialogs.ts`, `bus.ts`, `sw.ts` | Hinweise, Dialoge, Ereignisbus, Service Worker |

### Apps

Jede App ist ein Ordner unter `src/apps` mit einem `manifest.tsx`:

```ts
{
  id, name, description, category, icon,
  load: () => import('./App'),     // UI wird erst beim Öffnen geladen
  fileTypes: ['.md'],              // Dateien, die die App öffnet
  actions: [...],                  // globale Aktionen für Assistent, Sprache und AIR Control
  handMode: 'pointer' | 'raw',     // Handcursor als Maus oder eigene Handauswertung
  onFirstRun: async () => {...},   // Beispielinhalte beim ersten Start
}
```

Die Registry (`src/apps/registry.ts`) findet alle Manifeste per `import.meta.glob`. Eine
neue App braucht keine Änderung an gemeinsamen Dateien. Schwere Bibliotheken (three.js,
MediaPipe) landen in eigenen Chunks und werden nur bei Bedarf geladen.

### Fensterverwaltung (`src/shell/wm.ts`)

Fenster mit Fokus, Stapelreihenfolge, Minimieren, Maximieren, Vollbild, Andocken an
Bildschirmränder, Rasteranordnung, Schließschutz für ungespeicherte Änderungen und
Fenstertitel aus der App. Einzelinstanz-Apps erhalten neue Startargumente über `argsRev`.

### Eingabe

- **Hände** (`src/input/hands`): MediaPipe Hand Landmarker läuft lokal (WASM und Modell
  liegen in `public/`). Filter gegen Zittern, Gesten mit Hysterese (Zeigen, Pinch, Faust,
  offene Hand, Victory, Daumen hoch), Kalibrierung des Arbeitsbereichs und der Pinch-Schwelle. Der
  Handcursor erzeugt normale Zeigerereignisse, daher funktionieren alle Apps auch mit
  Händen; AIR-Apps lesen Handdaten zusätzlich direkt.
- **Sprache** (`src/input/voice`): Web Speech API für Befehle und Wake Word "INFINITI",
  Doppelklatschen über eine lokale Energie- und Transientenerkennung.
- Maus, Tastatur und Touch bleiben immer vollständig nutzbar.

### Assistent (`src/assistant`)

```
Eingabe (Text, Sprache)
  -> intents.ts   Offline-Parser: Apps, Fenster, Timer, Rechnen, Notizen, Musik, 3D ...
  -> engine.ts    führt Absichten als Aktionen aus oder fragt die KI
  -> providers.ts Claude (Artefakt) | Browser-KI (on-device) | OpenAI-kompatibel (Ollama, LM Studio, Proxy)
  -> guard.ts     nicht vertrauenswürdige Inhalte abgrenzen, Taint pro Anfrage
  -> research.ts  Wikipedia-Recherche mit Quellenangaben
```

Die KI bekommt Werkzeuge, die automatisch aus der Aktions-Registry erzeugt werden. Der
Orb (`state.ts`) zeigt Schlafen, Warten, Zuhören, Denken, Sprechen, Arbeiten,
Recherchieren, Erfolg, Warnung und Fehler.

### Audio (`src/audio`)

Eigene Synthese ohne Samples aus dem Netz: Klavier, E-Piano, Orgel, Cembalo, Gitarre
(Karplus-Strong), Schlagzeug, Synthesizer mit Filter und Hüllkurven, Sampler für eigene
Aufnahmen, Effekte (EQ, Verzerrung, Chorus, Echo, Hall), Projektformat, Rendern
als WAV, MIDI-Import und -Export.

## Daten und Formate

| Endung | Inhalt |
|---|---|
| `.md`, `.txt` | Notizen |
| `.isketch` | Skizzen aus Notizen |
| `.i3d` | 3D-Studio-Szene (JSON) |
| `.imusic` | Music-Studio-Projekt (JSON) |
| `.iinst`, `.ipreset` | eigene Instrumente, Klang-Presets |
| `.idraw`, `.idraw3d` | AIR-Draw-Zeichnungen |
| `.icontrol` | AIR-Control-Layouts |

Alle eigenen Formate sind versioniertes JSON und werden beim Laden geprüft und
normalisiert, damit beschädigte oder fremde Dateien nichts kaputt machen.

## Leistung

`hardware.ts` misst beim Start Kerne, Speicher, GPU, Bildschirm und einen kurzen
Rechentest und wählt eine Leistungsstufe. Apps lesen daraus Renderauflösung, Schatten,
Partikelanzahl und Bildrate. Minimierte Fenster pausieren ihre Animationen.

## Tests

- `npm test`: Unit-Tests (Vitest, jsdom, fake-indexeddb) für Befehlsparser, Schutz vor
  Prompt Injection, Kalibrierung, Gesten, Klatsch-Erkennung, ZIP, Dateisystem, Backups,
  Aktionen und App-Logik.
- `npm run e2e`: Browser-Durchlauf mit Playwright (Start, jede App öffnen, Screenshots,
  Konsolenfehler).
- `npm run typecheck`: TypeScript ohne Ausgabe.
