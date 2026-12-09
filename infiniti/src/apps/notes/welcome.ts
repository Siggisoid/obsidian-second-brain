// The welcome note seeded on first start. The app list is generated from the
// registry so it always matches what is actually installed.
import type { AppManifest } from '../types';

const CATEGORY_LABEL: Record<string, string> = {
  air: 'AIR-Modus (Steuerung mit den Händen)',
  kreativ: 'Kreativ',
  '3d': '3D',
  musik: 'Musik',
  produktiv: 'Produktivität',
  system: 'System',
};
const CATEGORY_ORDER = ['produktiv', 'kreativ', '3d', 'musik', 'air', 'system'];

export function welcomeNote(apps: AppManifest[]): string {
  const visible = apps.filter((a) => !a.hidden);
  const groups = CATEGORY_ORDER.map((c) => ({ c, list: visible.filter((a) => a.category === c) })).filter((g) => g.list.length);
  const appSection = groups
    .map((g) => `### ${CATEGORY_LABEL[g.c] ?? g.c}\n\n${g.list.map((a) => `- **${a.name}**: ${a.description}`).join('\n')}`)
    .join('\n\n');

  return `# Willkommen bei INFINITI

INFINITI ist eine eigene, futuristische Arbeitsumgebung, die in deinem Browser oder als installierte Web-App läuft. Sie fühlt sich an wie ein eigenes Betriebssystem, ersetzt dein System aber nicht: Über das Logo-Menü oben links und "INFINITI verlassen" kommst du jederzeit zurück.

Diese Notiz kannst du frei bearbeiten oder löschen. Sie liegt in **/Notizen/Willkommen.md**.

## Erste Schritte

- [ ] Öffne die Suche mit **Strg+K** (Mac: Cmd+K) und tippe den Namen einer App oder Datei.
- [ ] Ziehe Fenster an der Titelleiste, an den Rand geschoben rasten sie ein.
- [ ] Lege in **Notizen** deine erste eigene Notiz an.
- [ ] Probiere die Handsteuerung mit **Alt+H** aus (Kamera nur mit deiner Zustimmung).

## Installierte Apps

${appSection}

## Tastenkürzel

| Kürzel | Funktion |
|---|---|
| Strg+K | Suche und App-Starter öffnen |
| Alt+Leertaste | App-Starter öffnen |
| Alt+A | Assistent öffnen |
| Alt+H | Handsteuerung ein oder aus |
| Alt+V | Sprachbefehl starten oder beenden |
| Alt+T | Fenster nebeneinander anordnen |
| Alt+D | Alle Fenster minimieren (Schreibtisch) |
| Alt+W | Aktives Fenster schließen |
| Alt+M | Aktives Fenster minimieren |
| Alt+Enter | Aktives Fenster maximieren |
| Alt+, | Einstellungen öffnen |
| 3x Esc | **Not-Aus**: stoppt sofort Kamera, Mikrofon, KI-Anfragen und Ton |

## Handsteuerung

- **Daumen und Zeigefinger zusammen (Pinch)**: klicken, gedrückt halten zum Ziehen.
- **Faust und auf oder ab bewegen**: scrollen.
- **Beide Hände 2 Sekunden offen zeigen**: Steuerung pausieren oder fortsetzen.
- Kalibrierung und Kameraauswahl findest du in der App **Handsteuerung**.
- Maus, Tastatur und Touch funktionieren immer weiter.

## Sprache

- Mit **Alt+V** oder dem Mikrofon-Symbol gibst du einen einzelnen Sprachbefehl.
- Das Wake Word **"INFINITI"** und das **Doppelklatschen** schaltest du in den Einstellungen ein.
- Solange das Mikrofon offen ist, leuchtet die Anzeige in der Menüleiste.

## Notizen schreiben

Notizen verstehen Markdown:

- \`# Überschrift\`, \`**fett**\`, \`*kursiv*\`, \`~~durchgestrichen~~\`
- \`- [ ] Aufgabe\` wird zu einer abhakbaren Aufgabe
- \`> Zitat\`, Codeblöcke mit drei Backticks, Tabellen mit \`|\`
- Links funktionieren nur mit https, zum Beispiel https://example.com

Zeichnungen legst du über **Neue Skizze** an.

## Datenschutz und Sicherheit

- Deine Dateien bleiben lokal im Speicher dieses Browsers. Sicherungen erstellst du in den Einstellungen.
- Kamera und Mikrofon starten nur nach deiner Zustimmung und sind in der Menüleiste immer sichtbar.
- Die KI ist ein Online-Dienst und wird erst nach deiner Zustimmung genutzt. Alles andere funktioniert auch offline.
- Kritische Aktionen, die der Assistent, Sprachbefehle oder Gesten auslösen, musst du bestätigen.
- Jede wichtige Aktion steht im Aktionsprotokoll (Einstellungen).
`;
}
