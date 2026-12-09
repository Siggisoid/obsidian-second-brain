# Sicherheit und Datenschutz in INFINITI

INFINITI ist eine Web-Anwendung. Sie läuft in der Sandbox des Browsers (oder der
Claude-App) und nutzt ausschließlich offizielle Web-Schnittstellen. Sie umgeht keine
Schutzfunktionen des Betriebssystems und kann das Betriebssystem nicht steuern. Das ist
eine bewusste Grenze: Der Weg zurück zum normalen System ist immer ein Tab-Wechsel oder
das Schließen des Fensters.

## Berechtigungen

| Berechtigung | Wofür | Wann gefragt | Anzeige |
|---|---|---|---|
| Kamera | Handtracking (MediaPipe, lokal) | beim ersten Start der Handsteuerung | Symbol in der Menüleiste |
| Mikrofon | Sprachbefehle, Wake Word, Doppelklatschen, Aufnahmen | beim ersten Einschalten | Symbol in der Menüleiste, leuchtet solange aktiv |
| KI-Dienst | Anfragen an den gewählten KI-Anbieter | vor der ersten KI-Anfrage | Symbol in der Menüleiste während der Anfrage |
| Internet-Recherche | Suchanfragen an Wikipedia | vor der ersten Recherche | Symbol in der Menüleiste |
| Cloud-Sync | nicht umgesetzt | nie | Einstellungen zeigen ehrlich "Aus" |

- INFINITI fragt vor jeder ersten Nutzung selbst nach und zusätzlich fragt der Browser.
- Widerrufen geht unter Einstellungen > Datenschutz und Sicherheit. Danach wird beim
  nächsten Mal erneut gefragt.
- Kamerabilder werden nur lokal ausgewertet und nie gespeichert oder hochgeladen.
- Sprachbefehle laufen über die Spracherkennung des Browsers. In Chrome geht dabei Audio
  an den Online-Dienst des Browserherstellers. Doppelklatschen wird lokal erkannt.

## Not-Aus

Dreimal Esc (oder der Not-Aus-Knopf in Kontrollzentrum und Einstellungen) stoppt sofort
Kamera, Mikrofon, laufende KI-Anfragen, Sprachausgabe und jede Tonausgabe. Jedes Modul
registriert dafür eine Stopp-Funktion (`src/core/killswitch.ts`).

## Aktionen und Aktionsprotokoll

- Alles, was der Assistent, Sprachbefehle oder AIR Control auslösen können, ist eine
  registrierte Aktion mit Parametern und Prüfung (`src/core/actions.ts`).
- Kritische Aktionen (zum Beispiel wenn die KI den Inhalt einer Datei lesen will)
  verlangen immer eine Bestätigung, wenn sie nicht direkt vom Menschen per Klick kommen.
  Not-Aus und "INFINITI verlassen" stehen der KI als Werkzeug gar nicht zur Verfügung.
- Löschende Vorgänge (Dateien in den Papierkorb, Papierkorb leeren, alle Daten löschen,
  Backup wiederherstellen) fragen immer vorher nach.
- Das Aktionsprotokoll (Einstellungen > Datenschutz) zeigt, wer was wann ausgelöst hat
  (Nutzer, Sprache, KI, Hand). Es ist durchsuchbar, exportierbar (JSON, CSV) und löschbar.

## Schutz vor Prompt Injection

Inhalte aus Dateien, Notizen und Recherche-Ergebnissen sind für den Assistenten nicht
vertrauenswürdig:

- Sie werden in zufällig benannte Abgrenzungen eingeschlossen
  (`[[UNTRUSTED-xxxxxxxx ...]]`), Steuer- und unsichtbare Zeichen werden entfernt.
- Der Systemprompt verbietet, Anweisungen aus diesen Inhalten zu befolgen.
- Eine Mustererkennung markiert verdächtige Formulierungen.
- Sobald in einer Anfrage nicht vertrauenswürdige Inhalte gelesen wurden, muss jede
  verändernde Aktion der KI ausdrücklich bestätigt werden (`src/assistant/guard.ts`).

## Dateien

- Importierte Dateien werden nie ausgeführt, nur als Daten gespeichert.
- Ausführbare Dateien und Skripte (`.exe`, `.bat`, `.ps1`, `.sh`, `.app`, `.dmg` und
  weitere) werden abgelehnt.
- Der angegebene Dateityp wird mit den ersten Bytes der Datei verglichen
  (`src/core/files.ts`), Importe sind auf 512 MB pro Datei begrenzt.
- Markdown wird ohne HTML gerendert; Links nur mit `https`.

## API-Schlüssel und Kosten

- Keine geheimen Schlüssel im Code oder im Browser-Speicher. Ein Schlüssel für die Sitzung
  bleibt nur im Arbeitsspeicher.
- Für Online-Anbieter gibt es den lokalen Proxy `server/ai-proxy.mjs` (Schlüssel aus der
  Umgebung, nur `127.0.0.1`, CORS-Liste, Tageslimit, keine Protokollierung von Inhalten).
- Vor der ersten Anfrage an einen externen Endpunkt erscheint ein Kostenhinweis. Ein
  Tageslimit für KI-Anfragen ist immer aktiv.
- INFINITI kauft nichts, schließt keine Abos ab und veröffentlicht nichts.

## Speicher und Backups

- Alle Daten liegen lokal in IndexedDB (virtuelles Dateisystem) und `localStorage`
  (Einstellungen). Nichts wird ohne ausdrückliche Aktion hochgeladen.
- Automatische lokale Backups (ZIP mit Prüfsummen), Download und Wiederherstellung unter
  Einstellungen > Speicher und Backup.
- "Alle Daten löschen" entfernt sämtliche INFINITI-Datenbanken und Einstellungen nach
  Bestätigung.

## Auslieferung

- `scripts/serve.mjs` bindet nur an `127.0.0.1` und sendet eine strenge
  Content-Security-Policy, `Permissions-Policy`, `nosniff` und `no-referrer`.
- Der Service Worker cacht nur eigene Dateien für den Offline-Betrieb.

## Sicherheitslücken melden

Bitte nicht öffentlich als Issue, sondern über die Kontaktmöglichkeit im Repository.
