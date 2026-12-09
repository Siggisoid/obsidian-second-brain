# INFINITI

Eine futuristische Computer-Umgebung im Browser: eigener Schreibtisch mit Fenstern, Dock,
Menüleiste und Kontrollzentrum, ein KI-Assistent als leuchtender Pixel-Orb, Steuerung mit
Händen und Stimme, ein 3D Studio, ein AIR Music Studio und eigene Apps. INFINITI fühlt
sich an wie ein eigenes System, ist aber eine Web-Anwendung: Der Weg zurück zum normalen
Betriebssystem ist immer offen.

## Schnellstart

Voraussetzung: Node.js 22 oder neuer. Unter Windows installieren zwei Befehle in PowerShell
alles Nötige, danach PowerShell neu öffnen:

```powershell
winget install -e --id OpenJS.NodeJS.LTS
winget install -e --id Git.Git
git clone -b claude/zealous-allen-jjaq4p https://github.com/Siggisoid/obsidian-second-brain.git
```

```bash
cd infiniti
npm install
npm run dev
```

Dann http://localhost:5173 öffnen. Beim ersten `npm run dev` oder `npm run build` lädt
`scripts/setup-assets.mjs` einmalig das Handtracking-Modell und kopiert die
MediaPipe-Laufzeit nach `public/`, damit Handtracking danach offline läuft.

Produktions-Build und lokaler Server (nur auf diesem Rechner erreichbar, strenge CSP):

```bash
npm run build
npm run serve
```

Dann http://localhost:4173 öffnen und über das Installieren-Symbol der Adressleiste als App
installieren.

## Was drin ist

| Bereich | Inhalt |
|---|---|
| Shell | Schreibtisch, Fenster (verschieben, Größe, minimieren, maximieren, andocken, anordnen), Dock, Menüleiste, App-Starter mit Suche (Strg+K), Kontrollzentrum, Widgets, Hintergründe, dunkles und helles Design, eigene Farben |
| Assistent | Pixel-Orb mit Zuständen, Offline-Befehle, KI-Anbieter nach Wahl, Recherche mit Quellen, Timer, Notizen, Steuerung von Apps und Fenstern |
| Eingabe | Handtracking (MediaPipe, lokal) mit Kalibrierung, Bedienung nur mit der Hand (Bildschirmtastatur, Rechts- und Doppelklick, Haltegesten, Zielhilfe, automatischer Start), Wake Word "INFINITI", Doppelklatschen, Sprachbefehle, Maus, Tastatur, Touch |
| Kreativ | 3D Studio, AIR Music Studio, AIR Draw (2D und 3D), AIR DJ, AIR 3D, AIR Control |
| Alltag | Notizen, Dateien, Galerie, Projekte, Musikbibliothek, Handsteuerung, Einstellungen |
| System | lokales Dateisystem, Autosave, Backups, Berechtigungen, Aktionsprotokoll, Not-Aus (dreimal Esc), Hardware-Analyse und Leistungsstufen, Offline-Betrieb |

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver |
| `npm run build` | Typprüfung und Produktions-Build nach `dist/` |
| `npm run serve` | Build lokal ausliefern (Port 4173) |
| `npm test` | Unit-Tests |
| `npm run e2e` | Browser-Test: Produktions-Build und jede App, Screenshots nach `e2e/out/` |
| `npm run website` | Produkt-Website nach `website/dist/` bauen |
| `npm run proxy -- --provider groq --model <id>` | lokaler KI-Proxy, siehe [docs/AI-PROVIDERS.md](docs/AI-PROVIDERS.md) |

## Tastenkürzel

| Kürzel | Aktion |
|---|---|
| Strg+K oder Alt+Leertaste | App-Starter und Suche |
| Alt+A | Assistent |
| Alt+T | Fenster anordnen |
| Alt+D | Schreibtisch zeigen |
| Alt+H / Alt+V | Handsteuerung / Sprache ein oder aus |
| Alt+W / Alt+M / Alt+Enter | Fenster schließen / minimieren / maximieren |
| Alt+, | Einstellungen |
| dreimal Esc | Not-Aus |

## Handgesten

| Geste | Aktion |
|---|---|
| Zeigefinger bewegen | Zeiger |
| Daumen an Zeigefinger (Pinch) | Klicken, gehalten ziehen; zweimal schnell = Doppelklick |
| Daumen an Mittelfinger | Rechtsklick (Kontextmenü) |
| Faust und auf oder ab bewegen | Scrollen |
| Victory-Zeichen kurz halten | Suche öffnen oder schließen |
| Daumen hoch kurz halten | Bildschirmtastatur ein oder aus (öffnet sich auch beim Antippen eines Textfelds) |
| Beide Hände offen, 2 Sekunden | Handsteuerung pausieren oder fortsetzen |
| Esc auf der Bildschirmtastatur, dreimal | Not-Aus |

Einmal einrichten braucht Maus, Touch oder Tastatur (Kamera-Abfrage des Browsers). Danach
startet INFINITI auf Wunsch direkt mit Handsteuerung. Was der Browser trotzdem nur mit
echter Eingabe erlaubt, steht in [docs/LIMITS.md](docs/LIMITS.md).

## Dokumentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): Aufbau, Module, Formate
- [docs/SECURITY.md](docs/SECURITY.md): Berechtigungen, Not-Aus, Prompt Injection, Dateien
- [docs/AI-PROVIDERS.md](docs/AI-PROVIDERS.md): KI-Anbieter, Gratis-Kontingente, Proxy
- [docs/LIMITS.md](docs/LIMITS.md): Grenzen und ehrliche Hinweise
- [docs/TASKS.md](docs/TASKS.md): zentrale Aufgabenliste mit Status

## Lizenz

MIT
