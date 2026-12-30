# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Everyday spoken commands, understood without the language model: instant, and the
same words always do the same thing. understand() returns None for everything else."""

import random
import re
from datetime import datetime
from urllib.parse import quote_plus

SITES = {
    "youtube": "https://www.youtube.com", "google": "https://www.google.com", "netflix": "https://www.netflix.com",
    "twitch": "https://www.twitch.tv", "gmail": "https://mail.google.com", "chatgpt": "https://chatgpt.com",
    "claude": "https://claude.ai", "amazon": "https://www.amazon.de", "wikipedia": "https://de.wikipedia.org",
    "github": "https://github.com", "instagram": "https://www.instagram.com", "tiktok": "https://www.tiktok.com",
    "whatsapp": "https://web.whatsapp.com", "prime video": "https://www.primevideo.com",
    "disney plus": "https://www.disneyplus.com", "google maps": "https://www.google.com/maps",
}
SEARCH = {"youtube": "https://www.youtube.com/results?search_query=", "google": "https://www.google.com/search?q="}
DAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"]
MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober",
          "November", "Dezember"]

POLITE = re.compile(
    r"^(?:(?:hey|ok|okay|also|so|und|dann|jetzt|bitte|mal|kannst du|könntest du|würdest du|ich möchte dass du"
    r"|ich will dass du) )+|(?: (?:bitte|mal|jetzt|für mich|danke))+$")
THING = r"(?:mir )?(?:mal )?(?:bitte )?(?:mal )?(?:den |die |das |dem |mein |meine |meinen )?(?:app |programm |spiel )?(?P<x>.+?)"
MEDIA = [
    (r"(?:mach |stell )?(?:es |das |den ton |die musik |musik )?(?:ein bisschen |etwas |viel |noch )?lauter(?: machen| stellen)?", "volume_up", "Lauter."),
    (r"(?:mach |stell )?(?:es |das |den ton |die musik |musik )?(?:ein bisschen |etwas |viel |noch )?leiser(?: machen| stellen)?", "volume_down", "Leiser."),
    (r"(?:mach |schalt |schalte |stell )?(?:den |die )?(?:ton|sound) (?:aus|ab|stumm|an|ein)|stumm(?:schalten)?", "mute", "Umgeschaltet."),
    (r"(?:nächstes|nächster|nächsten) (?:lied|song|titel|track)|(?:lied|song) überspringen|überspring(?:e)? (?:das|den) (?:lied|song)", "next", "Nächstes Lied."),
    (r"(?:vorheriges|voriges|letztes) (?:lied|song|titel)", "previous", "Das vorige."),
    (r"(?:mach |stopp |stoppe |pausier |pausiere |halt )?(?:die |das )?(?:musik|lied|video|wiedergabe)(?: (?:aus|an|weiter|pause|pausieren|stoppen|anhalten|abspielen))|(?:pausiere?|stoppe?|spiele?) (?:die |das )?(?:musik|lied|video|wiedergabe)(?: weiter| ab)?", "play_pause", "Okay."),
]
OPEN = [rf"(?:öffne|öffnen|starte|start|öffner) {THING}", rf"(?:mach|mache) {THING} (?:auf|an)",
        rf"(?:geh|gehe) (?:auf|zu) {THING}", rf"{THING} (?:öffnen|starten|aufmachen|anmachen)"]
BROWSERS = r"firefox|(?:google )?chrome|(?:microsoft )?edge|opera(?: gx)?|brave|vivaldi"
IN_BROWSER = re.compile(rf"(?P<x>.+?) (?:in|im|mit|über|auf) (?:dem |meinem )?(?P<browser>{BROWSERS})(?: browser)?")
MAKE = re.compile(r"(?:baue?|erstelle?|modelliere?|konstruiere?|erschaffe?|entwirf|designe?|programmiere?|generiere?) (?!.*\b(?:ordner|datei|notiz|termin"
                  r"|erinnerung|liste|playlist|aufgabe|wecker|timer|konto|verbindung|passwort|kalender|gruppe|chat)\b).+|(?:mache?|schreibe?) (?:(?:mir|uns|bitte|mal) )*eine?n? .*\b(?:3d|modell|webseite|website|programm|spiel|skript)\b.*")
BETTER = re.compile(r"(?:mache?|überarbeite|verbessere?) .*\b(?:besser|genauer|realistischer|schöner|detaillierter|echter)|(?:überarbeite|verbessere?) .+")
PROGRESS = re.compile(r"(?:wie weit bist du|bist du (?:schon |bald )?fertig|was machst du(?: gerade)?|woran arbeitest du|wie lange (?:brauchst du|dauert (?:es|das)))"
                      r"(?: noch| damit| schon| gerade)*")
HALT = re.compile(r"(?:brich|breche) (?:die arbeit|den auftrag|das|alles) ab|(?:stoppe?|beende) (?:die arbeit|den auftrag)|hör auf (?:zu arbeiten|damit)")
PC, DOWN = r"(?:(?:den |meinen )?(?:pc|rechner|computer))", r"(?:herunter|runter)fahren"
NUMBERS = {"einer": 1, "zwei": 2, "drei": 3, "fünf": 5, "zehn": 10, "fünfzehn": 15, "zwanzig": 20, "dreissig": 30}
CLOSE = [rf"(?:schließ|schließe|schliess|schliesse|beende) {THING}", rf"(?:mach|mache) {THING} zu",
         rf"{THING} (?:schließen|beenden|zumachen)"]
# What only the language model can sort out.
VAGUE = re.compile(r"\b(?:und|oder|tab|tabs|ordner|datei|link|seite|notiz|licht|neue[nrs]?|alle|alles|ausser|dich|selbst|fenster|ding|das|dem|mit|beide[ns]?|andere[nrs]?)\b")


def politely(answer: str) -> str:
    """Not the same words every time."""
    return random.choice(["", "", "Sehr wohl, Sir. ", "Gern, Sir. ", "Natürlich, Sir. ", "Schon dabei. "]) + answer


def understand(text: str) -> tuple[str, dict, str] | None:
    """(tool, arguments, spoken answer); tool "say" only answers."""
    said = re.sub(r"[^\w%+.& -]", " ", text.casefold().replace("ß", "ss").replace("schliess", "schließ"))
    said = re.sub(r"\s+", " ", said).strip(" .")
    before = None
    while said != before:
        before, said = said, POLITE.sub("", said).strip()

    now = datetime.now()
    if re.fullmatch(r"(?:wie spät (?:ist es|ist das|haben wir)|wie viel uhr (?:ist es|haben wir)|wieviel uhr ist es|uhrzeit)(?: gerade)?", said):
        return "say", {}, f"Es ist {now.hour} Uhr {now.minute or ''}".strip() + "."
    if re.fullmatch(r"(?:welche[rsn]? (?:tag|datum) (?:ist|haben wir)|der wievielte ist)(?: heute| es)*", said):
        return "say", {}, f"Heute ist {DAYS[now.weekday()]}, der {now.day}. {MONTHS[now.month - 1]}."
    if level := re.fullmatch(r"(?:mach |stell |stelle )?(?:die |den )?(?:lautstärke|ton|musik|volume)(?: auf)? (\d{1,3}) ?(?:%|prozent)?", said):
        share = min(100, int(level[1]))
        return "pc_media", {"action": f"volume {share}"}, f"Lautstärke {share} Prozent."
    for pattern, action, answer in MEDIA:
        if re.fullmatch(pattern, said):
            return "pc_media", {"action": action}, answer
    for pattern in (r"(?:such|suche) (?:auf |bei |in )(youtube|google) nach (.+)", r"(?:such|suche) nach (.+) (?:auf|bei) (youtube|google)",
                    r"(?:spiel|spiele) (.+) (?:auf|bei) (youtube)", r"(google) (?:mal )?(?:nach )?(.+)"):
        if hit := re.fullmatch(pattern, said):
            site, words = hit.groups() if hit[1] in SEARCH else hit.groups()[::-1]
            return "pc_open", {"target": SEARCH[site] + quote_plus(words)}, f"Ich suche {words}."
    if re.fullmatch(rf"(?:doch )?nicht {DOWN}|{DOWN} abbrechen|(?:lass )?{PC} an(?:lassen)?", said):
        return "pc_run", {"command": "shutdown /a"}, "Gut, der Rechner bleibt an."
    if off := re.fullmatch(rf"(?:fahre?|schalte?|mache?) {PC} (?:in (?P<n>\w+) (?P<unit>minuten?|stunden?) )?(?:runter|herunter|aus)|{PC} (?:ausschalten|{DOWN})", said):
        wait = NUMBERS.get(off["n"] or "", off["n"] or "1")
        if str(wait).isdecimal():
            minutes = int(wait) * (60 if (off["unit"] or "").startswith("stunde") else 1)
            return "pc_run", {"command": f"shutdown /s /t {minutes * 60}"}, (
                f"In {minutes} Minuten" if minutes > 1 else "In einer Minute") + " geht der Rechner dann aus, Sir."
    if re.fullmatch(r"(?:zeige? (?:mir )?|geh zum )?(?:den |zum )?desktop(?: zeigen| anzeigen)?|(?:minimiere?|mache?) alles(?: klein)?", said):
        return "pc_window", {"action": "minimize", "name": "all"}, "Freie Sicht."
    if PROGRESS.fullmatch(said):
        return "progress", {}, ""
    if HALT.fullmatch(said):
        return "halt", {}, ""
    if BETTER.fullmatch(said):
        return "improve", {"task": text}, ""
    if MAKE.fullmatch(said):
        return "make", {"task": text}, ""
    for patterns, kind in ((OPEN, "open"), (CLOSE, "close")):
        for pattern in patterns:
            hit = re.fullmatch(pattern, said)
            if not hit:
                continue
            name, browser = hit["x"], ""
            if inside := kind == "open" and IN_BROWSER.fullmatch(name):
                name, browser = inside["x"], inside["browser"]
            if VAGUE.search(name) or len(name.split()) > 5:
                return None
            if kind == "close":
                return "pc_window", {"action": "close", "name": name}, f"Ich schließe {name}."
            return "pc_open", {"target": name, **({"browser": browser} if browser else {})}, f"Ich öffne {name}."
    return None
