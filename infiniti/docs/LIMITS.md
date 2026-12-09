# Grenzen und ehrliche Hinweise

INFINITI fühlt sich wie ein eigenes System an, ist aber eine Web-Anwendung. Diese Seite
listet, was bewusst nicht geht, was eingeschränkt ist und was noch geplant ist.

## Kein echtes Betriebssystem

- INFINITI läuft im Browser, als installierte Web-App (PWA) oder in der Claude-App. Der
  Weg zurück zum normalen Betriebssystem ist immer offen: Tab wechseln, Fenster schließen,
  Vollbild mit Esc verlassen oder "INFINITI verlassen" im Menü.
- INFINITI kann keine nativen Programme starten, keine Systemeinstellungen ändern und
  nicht auf beliebige Dateien des Rechners zugreifen. Dateien kommen nur per Import
  (Auswahl oder Drag and Drop) hinein und per Export oder Download wieder hinaus.
- "Dateien" zeigt das eigene, virtuelle Dateisystem von INFINITI im Browser-Speicher.

## Installation

- **Umgesetzt:** Installation als PWA aus Chrome, Edge oder Safari (Symbol "Installieren"
  in der Adressleiste beziehungsweise "Zum Home-Bildschirm"). Danach startet INFINITI wie
  eine App in einem eigenen Fenster und funktioniert offline.
- **Umgesetzt:** Als Artefakt in der Claude-App, die Artefakte als Mac-, Windows- oder
  Linux-App installieren kann.
- **Nicht umgesetzt:** Native Installationspakete (`.exe`, `.msi`, `.dmg`, `.deb`). Mit
  Electron oder Tauri wäre das möglich, setzt für eine vertrauenswürdige Installation aber
  kostenpflichtige Code-Signatur-Zertifikate voraus. Das passiert nicht ohne deine
  ausdrückliche Zustimmung. Bis dahin ist die PWA der empfohlene Weg.

## Speicher

- Alle Daten liegen im Speicher des Browsers für diese Adresse. "Websitedaten löschen"
  im Browser löscht auch INFINITI. Deshalb gibt es automatische lokale Backups und den
  Backup-Download (Einstellungen > Speicher und Backup).
- Der Browser kann Speicher bei Platzmangel freigeben. "Dauerhaften Speicher anfordern"
  in den Einstellungen verringert dieses Risiko.
- **Cloud-Sync ist nicht umgesetzt.** Die Einstellungen zeigen das ehrlich als "Aus".
  Geplant ist eine optionale, verschlüsselte Synchronisation nur nach Zustimmung.

## Handsteuerung

- Braucht eine Kamera, gutes Licht und einen Browser mit WebAssembly und WebGL.
- In der Claude-App gibt es keine Handsteuerung: Die Kamera ist dort gesperrt, und die
  Artefakt-Version enthält MediaPipe und das Handmodell nicht (Binärdateien, rund 22 MB).
  Dort gilt Maus, Tastatur und Touch.
- Genauigkeit hängt von Kamera und Licht ab. Die Kalibrierung (App "Handsteuerung")
  verbessert Arbeitsbereich und Pinch-Erkennung deutlich.

### Nur mit der Hand bedienen

INFINITI lässt sich vollständig mit der Hand bedienen: Pinch klickt und zieht, zweimal
Pinch ist ein Doppelklick, Daumen an Mittelfinger ein Rechtsklick, Faust scrollt,
Victory halten öffnet die Suche, Daumen hoch halten die Bildschirmtastatur. Regler,
Auswahllisten, Farb- und Datumsfelder haben eigene große Auswahlen. Grenzen, die vom
Browser kommen und sich nicht umgehen lassen:

- **Einmal einrichten braucht Maus, Touch oder Tastatur.** Die Kamera-Abfrage des
  Browsers ist ein Fenster des Browsers selbst, und solange die Kamera aus ist, gibt es
  noch keine Handsteuerung. Einmal im Browser erlauben, in INFINITI "Immer erlauben"
  wählen und "Beim Start automatisch einschalten" annehmen (oder in Einstellungen >
  Kamera und Hände einschalten). Ab dann startet INFINITI ohne Maus und Tastatur.
- **Manche Aktionen verlangt der Browser von einer echten Eingabe.** Handgesten sind für
  den Browser künstliche Ereignisse. Betroffen sind: Ton starten, solange auf der Seite
  noch nie echt geklickt wurde (bei installierter App entfällt das), Vollbild (Alternative
  F11 oder installierte App) und das Dateifenster des Systems (Alternative: Dateien, die
  schon in INFINITI liegen). INFINITI zeigt in diesen Fällen einen Hinweis, statt still
  zu scheitern.
- **Fenster und Dialoge des Betriebssystems oder Browsers** (Druckdialog, Download-Leiste,
  Erlaubnis-Abfragen) liegen außerhalb der Seite und sind per Hand nicht erreichbar.
- Ziehen per Drag-and-drop in der Objektliste des 3D Studios geht nicht per Hand; das
  Elternobjekt lässt sich stattdessen in den Eigenschaften wählen.
- Tippen auf der Bildschirmtastatur ist langsamer als mit einer echten Tastatur. Für
  längere Texte ist die Spracheingabe schneller.

## Sprache

- Spracherkennung nutzt die Web Speech API. Sie gibt es in Chrome, Edge und Safari, nicht
  in Firefox. In Chrome wird Audio dafür an den Online-Dienst des Browserherstellers
  gesendet; ohne Internet funktionieren dort nur Doppelklatschen und Tastatur.
- Das Wake Word "INFINITI" hört nur, solange INFINITI geöffnet ist, das Mikrofon erlaubt
  ist und das Wake Word eingeschaltet wurde. Die Menüleiste zeigt das jederzeit an.
- In der Claude-App kommt die Spracheingabe über die Diktierfunktion der App.

## KI

- Kostenlose Kontingente der Anbieter sind klein und ändern sich (siehe
  [AI-PROVIDERS.md](AI-PROVIDERS.md)). Unbegrenzte kostenlose Nutzung gibt es nicht,
  außer mit lokalen Modellen auf eigener Hardware.
- Ohne KI-Dienst laufen alle eingebauten Befehle weiter, freie Fragen nicht.
- Die Recherche nutzt Wikipedia. Sie ersetzt keine Websuche.
- In der Claude-App sperrt die Sandbox das Netzwerk: Dort gibt es keine Recherche und keine
  lokalen KI-Server. Als KI stehen dort Claude und die eingebaute Browser-KI zur Verfügung.

## 3D Studio

Das 3D Studio ist von professionellen 3D-Programmen inspiriert, aber bewusst einfacher.
Es ist **kein** Ersatz für Blender und erreicht dessen Umfang nicht. Was es kann und was
fehlt, steht in [TASKS.md](TASKS.md) im Abschnitt 3D Studio.

## Music Studio und AIR DJ

- Instrumente sind synthetisch erzeugt (keine aufgenommenen Samples aus dem Netz). Eigene
  Samples lassen sich importieren.
- Latenz hängt vom Gerät und Browser ab; die Einstellungen zeigen die gemessene Latenz.
- Kein VST- oder Plugin-Support, keine externe Audio-Hardware-Auswahl außer dem
  Standardausgang des Browsers.

## Hintergrund

Browser drosseln Tabs im Hintergrund. Timer und Wake Word können dann verzögert
reagieren. Für zuverlässige Erinnerungen INFINITI im Vordergrund oder als PWA geöffnet
lassen.
