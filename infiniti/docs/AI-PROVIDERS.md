# KI-Anbieter für INFINITI

Stand der Recherche: Dezember 2026. Kostenlose Kontingente ändern sich oft und ohne
Vorankündigung. Die Zahlen unten sind Momentaufnahmen aus öffentlich zugänglichen
Quellen, keine Zusagen. Maßgeblich ist immer die Limit-Seite in deinem Konto beim
Anbieter. INFINITI verspricht keine unbegrenzte kostenlose Nutzung.

## Grundsätze

- Ohne KI-Dienst funktioniert INFINITI weiter: Apps öffnen, Fenster ordnen, Notizen,
  Timer, Rechnen, Uhrzeit, Hilfe und viele Sprachbefehle laufen über den eingebauten
  Offline-Befehlsparser.
- KI-Anfragen gehen nur nach Zustimmung raus (Berechtigung "KI-Dienst"), werden in der
  Menüleiste angezeigt und können jederzeit mit dem Not-Aus (dreimal Esc) gestoppt werden.
- Geheime API-Schlüssel gehören nie in den Browser. Für Online-Anbieter gibt es den
  lokalen Proxy `server/ai-proxy.mjs`, der den Schlüssel aus einer Umgebungsvariable liest.
- Ein Tageslimit in INFINITI (Einstellungen > KI-Assistent) und ein zweites im Proxy
  schützen dein Kontingent. Bei externen Endpunkten erscheint vor der ersten Anfrage ein
  Kostenhinweis, der bestätigt werden muss.

## Anbieter im Überblick

| Anbieter | Weg in INFINITI | Kosten | Datenschutz | Werkzeuge (Aktionen) |
|---|---|---|---|---|
| Claude | automatisch, wenn INFINITI in der Claude-App läuft | über dein Claude-Konto | Claude fragt beim ersten Mal nach Zustimmung | ja |
| Browser-KI (Chrome, eingebautes Modell) | Einstellungen > KI-Assistent > Browser-KI | kostenlos, offline nach einmaligem Download | bleibt auf dem Gerät | nein |
| Ollama oder LM Studio | Eigener Endpunkt, Preset "Ollama" oder "LM Studio" | kostenlos, nur deine Hardware | bleibt auf dem Gerät | je nach Modell |
| Groq, Google Gemini, OpenRouter, Mistral, OpenAI | Proxy `server/ai-proxy.mjs`, Preset "INFINITI-Proxy" | kleines Gratis-Kontingent oder kostenpflichtig | Anfragen gehen an den Anbieter | je nach Modell |

### Empfehlung

1. **Lokal und kostenlos:** Ollama mit einem kleinen Modell. Kein Konto, keine Limits außer
   der eigenen Hardware, nichts verlässt den Rechner.
2. **Ohne Installation:** Die eingebaute Browser-KI in aktuellen Chrome-Versionen
   (sofern dein Gerät die Hardware-Anforderungen erfüllt).
3. **Online mit Gratis-Kontingent:** Groq oder Gemini über den Proxy, für gelegentliche
   Fragen. Für Dauernutzung reichen die Gratis-Kontingente nicht.

## Gratis-Kontingente (Momentaufnahme, Dezember 2026)

Die Quellen widersprechen sich teilweise; das ist bei diesen Kontingenten normal.

- **Google Gemini API:** Limits gelten pro Projekt und sind in AI Studio sichtbar. Aktuelle
  Berichte nennen für Flash-Modelle nur noch rund 20 Anfragen pro Tag auf dem Gratis-Tarif,
  ältere Anleitungen nennen deutlich höhere Werte. Pro-Modelle sind laut diesen Berichten
  nicht kostenlos. Tageskontingent wird um Mitternacht pazifischer Zeit zurückgesetzt.
  (as of 2026-12, aifreeapi.com, memetik.ai, imisofts.com)
- **Groq:** Häufig genannt werden 30 Anfragen pro Minute und rund 1.000 Anfragen pro Tag
  für gängige offene Modelle. Ein Bericht vom 1. Dezember 2026 kündigt eine Verschärfung ab
  14. Dezember 2026 an (10 pro Minute, 100 pro Tag für einige Modelle). Limits gelten pro
  Organisation, nicht pro Schlüssel. (as of 2026-12, klymentiev.com, opengpuradar.com,
  aiforgeguide.com)
- **OpenRouter:** Modelle mit der Endung `:free` erlauben 20 Anfragen pro Minute und 50
  Anfragen pro Tag; nach einem einmaligen Guthabenkauf von 10 US-Dollar 1.000 pro Tag.
  Zurücksetzen um 00:00 UTC. (as of 2026-11, teamday.ai, klymentiev.com)
- **Mistral:** Ob der kostenlose "Experiment"-Tarif für neue Konten noch verfügbar ist, ist
  unklar; Berichte widersprechen sich. Im Zweifel in der Admin-Konsole unter Limits prüfen.
  (as of 2026-12, getaitools.dev, free-model.com)
- **OpenAI:** kein dauerhaftes Gratis-Kontingent für die API; nur mit Zahlungsmethode.

Quellen der Recherche:

- https://www.aifreeapi.com/en/posts/gemini-api-rate-limits-per-tier
- https://www.memetik.ai/guides/gemini-api-free-tier-limits
- https://imisofts.com/blog/gemini-api-free-tier-limits/
- https://klymentiev.com/blog/groq-api-free-tier
- https://opengpuradar.com/providers/groq
- https://aiforgeguide.com/groq-api-free-tier/
- https://www.teamday.ai/blog/openrouter-free-model-limits-2026
- https://klymentiev.com/blog/openrouter-free-tier
- https://getaitools.dev/service/mistral-api
- https://www.free-model.com/providers/mistral-ai/

## Einrichtung

### Ollama (lokal, empfohlen)

1. Ollama installieren und ein Modell laden, zum Beispiel `ollama pull <modellname>`.
2. Ollama muss Anfragen von der INFINITI-Adresse erlauben. Für den Entwicklungsserver:
   `OLLAMA_ORIGINS=http://localhost:5173,http://localhost:4173 ollama serve`
   Unter Windows (PowerShell) stattdessen
   `setx OLLAMA_ORIGINS "http://localhost:5173,http://localhost:4173"` ausführen und Ollama
   im Infobereich beenden und neu starten.
3. In INFINITI: Einstellungen > KI-Assistent > Anbieter "Eigener Endpunkt", Preset
   "Ollama" (`http://localhost:11434/v1`), Modellnamen eintragen, "Verbindung testen".

### Online-Anbieter über den Proxy

Der Proxy braucht nur Node.js 18 oder neuer, keine Pakete.

```bash
export GROQ_API_KEY="dein-schlüssel"
node server/ai-proxy.mjs --provider groq --list-models
node server/ai-proxy.mjs --provider groq --model <modell-id>
```

Unter Windows (PowerShell) wird der Schlüssel mit `$env:GROQ_API_KEY="dein-schlüssel"`
gesetzt, der Rest ist gleich.

Dann in INFINITI: Anbieter "Eigener Endpunkt", Preset "INFINITI-Proxy"
(`http://localhost:8787/v1`). Das Modell kann leer bleiben, wenn der Proxy mit `--model`
gestartet wurde. INFINITI erkennt den Proxy und behandelt ihn als Online-Anbieter:
Kostenhinweis, Zustimmung und Tageslimit gelten wie bei jedem externen Dienst.

Weitere Anbieter: `--provider gemini` (`GEMINI_API_KEY`), `openrouter`
(`OPENROUTER_API_KEY`), `mistral` (`MISTRAL_API_KEY`), `openai` (`OPENAI_API_KEY`),
`ollama` (ohne Schlüssel) oder `custom --base-url https://...` (`INFINITI_API_KEY`).

Schutzfunktionen des Proxys:

- lauscht standardmäßig nur auf `127.0.0.1`; eine Netzwerkadresse erfordert
  `INFINITI_PROXY_TOKEN` (mindestens 16 Zeichen), der in INFINITI als Schlüssel für die
  Sitzung eingetragen wird
- CORS nur für die INFINITI-Adressen in `ALLOWED_ORIGINS`
- Tageslimit (`--daily-limit`, Standard 200), Obergrenze für Antwortlänge
  (`--max-tokens`, Standard 2048), Größenlimit für Anfragen
- unverschlüsseltes http nur zu lokalen Zielen
- Inhalte von Anfragen werden nicht protokolliert; der Schlüssel des Browsers wird nie
  weitergegeben

### Schlüssel direkt im Browser (nicht empfohlen)

Für Tests kann ein Schlüssel unter Einstellungen > KI-Assistent für die laufende Sitzung
eingetragen werden. Er bleibt nur im Arbeitsspeicher, wird nie gespeichert und ist nach
dem Neuladen weg. Für Dauerbetrieb den Proxy verwenden.

## Anbieter austauschen (Architektur)

`src/assistant/providers.ts` kapselt alle Anbieter hinter einer Funktion
`chat(id, request)`. Neue Anbieter brauchen nur eine weitere `chat...`-Funktion und einen
Eintrag in `providerStatuses`. Werkzeuge (Aktionen) werden automatisch aus der
Aktions-Registry erzeugt; kritische Aktionen verlangen immer eine Bestätigung.
