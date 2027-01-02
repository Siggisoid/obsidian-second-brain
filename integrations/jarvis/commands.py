# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Everyday spoken commands, understood without the language model: instant, and the
same words always do the same thing. understand() returns None for everything else."""

import random
import re
from datetime import date, datetime, timedelta
from urllib.parse import quote_plus

JOKES = [  # small models cannot invent any
    "Was macht ein Pirat am Computer? Er drückt die Enter-Taste.",
    "Es gibt zehn Arten von Menschen: die, die Binär verstehen, und die anderen.",
    "Treffen sich zwei Magnete. Sagt der eine: Was soll ich heute nur anziehen?",
    "Was ist orange und geht über die Berge? Eine Wanderine.",
    "Warum können Geister so schlecht lügen? Man sieht sofort durch sie hindurch.",
    "Wie nennt man einen Bumerang, der nicht zurückkommt? Stock.",
    "Was sagt der große Stift zum kleinen Stift? Wachsmalstift.",
    "Kommt ein Pferd in die Bar. Fragt der Barkeeper: Warum so ein langes Gesicht?",
    "Was ist braun, klebrig und läuft durch die Wüste? Ein Karamel.",
    "Warum hat der Informatiker Halloween und Weihnachten verwechselt? Weil okt 31 gleich dez 25 ist.",
    "Treffen sich zwei Kerzen. Sagt die eine: Was machst du heute Abend? Ich glaube, ich gehe aus.",
    "Was ist die Lieblingsspeise von Computern? Chips.",
    "Der Staubsauger hat gekündigt. Es hing ihm alles zum Schlauch heraus.",
    "Wie viele Programmierer braucht man, um eine Glühbirne zu wechseln? Keinen, das ist ein Hardwareproblem.",
]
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
    r"^(?:(?:hey|hm|äh|ähm|ach|eigentlich|nebenbei|währenddessen|gleichzeitig|ok|okay|also|so|und|dann|jetzt|bitte|mal|kannst du|du sollst|du kannst|könntest du|würdest du|ich möchte dass du"
    r"|ich will dass du) )+|(?: (?:bitte|mal|jetzt|für mich|danke|digga|alter|bro|ey|sir))+$")
THING = r"(?:mir )?(?:mal )?(?:bitte )?(?:mal )?(?:den |die |das |dem |mein |meine |meinen )?(?:app |programm |spiel )?(?P<x>.+?)"
MEDIA = [
    (r"(?:mach |stell )?(?:es |das |den ton |die musik |musik )?(?:ein bisschen |etwas |viel |noch )?lauter(?: machen| stellen)?", "volume_up", "Lauter."),
    (r"(?:mach |stell )?(?:es |das |den ton |die musik |musik )?(?:ein bisschen |etwas |viel |noch )?leiser(?: machen| stellen)?", "volume_down", "Leiser."),
    (r"(?:mach |schalt |schalte |stell )?(?:den |die )?(?:ton|sound) (?:aus|ab|stumm|an|ein)|stumm(?:schalten)?", "mute", "Umgeschaltet."),
    (r"(?:nächstes|nächster|nächsten) (?:lied|song|titel|track)|(?:lied|song) überspringen|überspring(?:e)? (?:das|den) (?:lied|song)", "next", "Nächstes Lied."),
    (r"(?:vorheriges|voriges|letztes) (?:lied|song|titel)", "previous", "Das vorige."),
    (r"(?:mach |stopp |stoppe |pausier |pausiere |halt )?(?:die |das )?(?:musik|lied|video|wiedergabe)(?: (?:aus|an|weiter|pause|pausieren|stoppen|anhalten|abspielen))|(?:pausiere?|stoppe?|spiele?) (?:die |das )?(?:musik|lied|video|wiedergabe)(?: weiter| ab)?", "play_pause", "Okay."),
]
RIDES = r"bus|busse|bahn|zug|züge|tram|strassenbahn|u-?bahn|s-?bahn"
TRANSIT = r"mit (?:dem bus|der bahn|dem zug|der tram|der strassenbahn|der [us]-?bahn|bus und bahn|(?:den )?(?:öffis|öffentlichen)(?: verkehrsmitteln)?)"
KARTE = r"(?:die karte|auf der karte|es|das)"
VIEWS = [(rf"(?:zoom\w* )?(?:{KARTE} )?(?:mal |bitte |noch |etwas |ein bisschen )*(?:näher(?: ran| heran| rein| dran)?|ran|rein|größer)(?: zoomen| gehen)?|geh (?:mal |bitte |noch )*näher (?:ran|heran|rein|dran)", "closer"),
         (rf"(?:zoom\w* )?(?:{KARTE} )?(?:mal |bitte |noch |etwas |ein bisschen )*(?:weiter )?(?:raus|weg|heraus)(?: zoomen| gehen)?|geh (?:mal |bitte |noch )*weiter (?:raus|weg)", "farther"),
         (r"(?:zeig\w* |mach\w* )?(?:mir )?(?:die karte |das |es )?(?:als |auf |im |von |die |das )?(?:satellit(?:enbild|enansicht|en)?|luftbild|satellitenkarte)(?: an| zeigen)?", "satellite"),
         (r"(?:zeig\w* |mach\w* )?(?:mir )?(?:wieder )?(?:die |als )?normale karte(?: an| zeigen)?", "map"),
         (r"(?:zeig\w* |mach\w* )?(?:mir )?(?:die karte |das |es )?in (?:3d|3 d|drei d)(?: an| zeigen)?", "3d"), (r"(?:zeig\w* |mach\w* )?(?:mir )?(?:die karte |das |es )?(?:von oben|flach|in 2d)(?: an| zeigen)?", "flat"),
         (r"dreh\w* (?:mal |bitte )*(?:die karte|sie)(?: um| mal)?", "turn"), (r"(?:zeig\w* )?(?:mir )?(?:wieder )?den ganzen weg(?: an| zeigen)?", "whole"),
         (r"folge? mir|(?:starte?|beginne?) (?:die )?navigation|navigation (?:starten|an)|los geht s|bleib\w* bei mir", "follow"),
         (r"(?:mach\w* |schließ\w* |nimm )(?:mal |bitte )*(?:die )?karte(?: wieder)?(?: zu| weg| aus)?|karte (?:zu|weg|aus|schließen)|(?:beende|stopp\w*) (?:die )?navigation|navigation (?:beenden|aus|stopp)|weg beenden", "close")]
OPEN = [rf"(?:öffne|öffnen|starte|start|öffner) {THING}", rf"(?:mach|mache) {THING} (?:auf|an)",
        rf"(?:geh|gehe) (?:auf|zu) {THING}", rf"{THING} (?:öffnen|starten|aufmachen|anmachen)"]
BROWSERS = r"firefox|(?:google )?chrome|(?:microsoft )?edge|opera(?: gx)?|brave|vivaldi"
IN_BROWSER = re.compile(rf"(?P<x>.+?) (?:in|im|mit|über|auf) (?:dem |meinem )?(?P<browser>{BROWSERS})(?: browser)?")
MAKE = re.compile(r"(?:baue?|erstelle?|modelliere?|konstruiere?|erschaffe?|entwirf|designe?|programmiere?|generiere?) (?!.*\b(?:ordner|datei|notiz|termin"
                  r"|erinnerung|liste|playlist|aufgabe|wecker|timer|konto|verbindung|passwort|kalender|gruppe|chat)\b).+|(?:mache?|schreibe?) (?:(?:mir|uns|bitte|mal) )*eine?n? .*\b(?:3d|modell|webseite|website|programm|spiel|skript)\b.*")
BETTER = re.compile(r"(?:mache?|überarbeite|verbessere?) .*\b(?:besser|genauer|realistischer|schöner|detaillierter|echter)|(?:überarbeite|verbessere?) .+")
PROGRESS = re.compile(r"(?:wie weit bist du|bist du (?:schon |bald )?fertig|was machst du(?: gerade)?|woran arbeitest du|wie lange (?:brauchst du|dauert (?:es|das)))"
                      r"(?: noch| damit| schon| gerade)*")
HALT = re.compile(r"(?:brich|breche) (?:die arbeit|den auftrag|das|alles|das mit de[rmn] [\w ]+) ab|(?:stoppe?|beende) (?:die arbeit|den auftrag)|hör auf (?:zu arbeiten|damit)")
PC, DOWN = r"(?:(?:den |meinen )?(?:pc|rechner|computer))", r"(?:herunter|runter)fahren"
NUMBERS = {"einer": 1, "ner": 1, "ne": 1, "zwei": 2, "drei": 3, "fünf": 5, "zehn": 10, "fünfzehn": 15, "zwanzig": 20, "dreissig": 30, "vierzig": 40, "fünfzig": 50, "sechzig": 60, "siebzig": 70, "achtzig": 80,
           "neunzig": 90, "hundert": 100}
CLOSE = [rf"(?:schließ|schließe|schliess|schliesse|beende) {THING}", rf"(?:mach|mache) {THING} zu",
         rf"{THING} (?:schließen|beenden|zumachen)"]
# What only the language model can sort out.
VAGUE = re.compile(r"\b(?:und|oder|tab|tabs|ordner|datei|link|seite|notiz|licht|neue[nrs]?|alle|alles|ausser|dich|selbst|fenster|ding|das|dem|mit|beide[ns]?|andere[nrs]?)\b")


UNITS = "null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn sechzehn siebzehn achtzehn neunzehn zwanzig".split()
NUMBER = rf"\d{{1,9}}(?:[.,]\d+)?|{'|'.join(UNITS)}"
ORDINALS = {("erst" if n == 1 else "dritt" if n == 3 else "siebt" if n == 7 else "acht" if n == 8 else f"{word}t"): n for n, word in enumerate(UNITS[:20]) if n}
SPOKEN_DATE = re.compile(rf"\b(?:(?P<day>\d{{1,2}})\.|(?P<word>{'|'.join(ORDINALS)})e[nrs]?) (?P<month>{'|'.join(MONTHS)}|\d{{1,2}}\.)(?: ?(?P<year>20\d\d))?", re.I)
SIGNS = {"mal": "*", "x": "*", "*": "*", "plus": "+", "+": "+", "minus": "-", "-": "-", "geteilt durch": "/", "durch": "/"}


def told(when: datetime) -> str:
    """A date in words that leave nothing to work out."""
    days = (when.date() - date.today()).days
    far = {0: "today", 1: "tomorrow", -1: "yesterday"}.get(days, f"in {days} days" if days > 0 else f"{-days} days ago")
    return f"{DAYS[when.weekday()]}, {when:%d.%m.%Y}, {far}"


def spoken_day(hit: re.Match, today: datetime) -> datetime | None:
    """The day of a SPOKEN_DATE. Without a year the next one is meant."""
    day = int(hit["day"] or ORDINALS[hit["word"].casefold()])
    month = int(hit["month"][:-1]) if hit["month"][0].isdecimal() else [m.casefold() for m in MONTHS].index(hit["month"].casefold()) + 1
    try:
        when = datetime(int(hit["year"] or today.year), month, day)
        return when.replace(year=when.year + 1) if not hit["year"] and when < today else when
    except ValueError:  # the 31st of February
        return None


def dates_in(text: str) -> list[str]:
    """Every spoken date in a text, worked out: small models cannot count days."""
    found = {}
    for hit in SPOKEN_DATE.finditer(text):
        when = spoken_day(hit, datetime.combine(date.today(), datetime.min.time()))
        if not when:
            continue
        days = (when.date() - date.today()).days
        weekends = sum((date.today() + timedelta(days=i)).weekday() == 5 for i in range(1, days + 1))
        found[f"{when.day}. {MONTHS[when.month - 1]}"] = f"{told(when)}, that is {days // 7} weeks and {days % 7} days, {weekends} weekends; one week before is {told(when - timedelta(days=7))}"
    if not found and (hit := re.search(rf"\b({'|'.join(MONTHS)}) (20\d\d)", text, re.I)):
        found[f"beginning of {hit[0]}"] = told(datetime(int(hit[2]), [m.casefold() for m in MONTHS].index(hit[1].casefold()) + 1, 1))
    if not found and (hit := re.search(rf"\b(?:im|anfang|ende|mitte) ({'|'.join(MONTHS)})\b", text, re.I)):
        month = [m.casefold() for m in MONTHS].index(hit[1].casefold()) + 1
        found[hit[1]] = f"the next one is {MONTHS[month - 1]} {date.today().year + (month < date.today().month)}"
    if not found and (hit := re.search("|".join(DAYS), text, re.I)):
        name = hit[0].capitalize()
        found[f"next {name}"] = told(datetime.now() + timedelta(days=days_until(name, datetime.now(), text)))
    return [f"{name}: {what}" for name, what in found.items()]


def minutes_from_now(text: str) -> list[tuple[str, int]]:
    """"In zwanzig Minuten", "in ner Stunde", "in anderthalb Stunden": small models mix them up when there are two."""
    count = {**{word: i for i, word in enumerate(UNITS)}, **NUMBERS, "eine": 1, "anderthalb": 1.5, "eineinhalb": 1.5, "zweieinhalb": 2.5, "einer halben": 0.5, "ner halben": 0.5, "dreißig": 30, "fünfundvierzig": 45}
    found = re.finditer(rf"\bin ({'|'.join(sorted(count, key=len, reverse=True))}|\d{{1,3}}) (minuten?|stunden?)\b", text, re.I)
    return [(hit[0], round(float(count.get(hit[1].casefold(), hit[1])) * (60 if hit[2].casefold().startswith("stunde") else 1))) for hit in found]


def days_until(name: str, today: datetime, text: str) -> int:
    """On Wednesday "Freitag" is in two days, "nächste Woche Freitag" in nine."""
    days = DAYS.index(name) - today.weekday()
    return days + 7 if re.search(r"\bnächste[rn]? woche\b", text, re.I) else days % 7


CLOCK = re.compile(rf"\b(?:um (?:(?P<part>halb|viertel vor|viertel nach|dreiviertel) )?|(?P<part2>halb|viertel vor|viertel nach|dreiviertel) )(?P<hour>\d{{1,2}}|{'|'.join(UNITS)})\b"
                   r"(?! ?(?:minuten?|stunden?|prozent|grad|euro|uhr \d|[:%]))", re.I)
PARTS = {"halb": -30, "viertel vor": -15, "viertel nach": 15, "dreiviertel": -15}
DAYTIMES = {"früh": 8, "vormittag": 10, "mittag": 12, "nachmittag": 15, "abend": 19}


def clock_time(text: str, now: datetime | None = None, before: str = "") -> str | None:
    """"Erinner mich morgen um fünf": the moment, for jarvis_remind. Without morning or evening the hour people are awake.
    before: what was said just before, "Weck mich morgen ..." makes the next hour a morning too."""
    hits, now = [*CLOCK.finditer(text)], now or datetime.now()
    daytime = re.search(rf"\b(?:über)?morgen ({'|'.join(DAYTIMES)})|(?:{'|'.join(DAYS)}) ?(abend|mittag|nachmittag)", text, re.I)
    if not hits and not daytime:
        return None
    if hits:  # the last one counts: "um fünf, nein, um sechs"
        hour = int(hits[-1]["hour"]) if hits[-1]["hour"].isdecimal() else UNITS.index(hits[-1]["hour"].casefold())
        shift = PARTS.get((hits[-1]["part"] or hits[-1]["part2"] or "").casefold(), 0)
    else:
        hour, shift = DAYTIMES[(daytime[1] or daytime[2]).casefold()], 0
    if hour > 24:
        return None
    today = datetime(now.year, now.month, now.day)
    named = re.findall(rf"\b({'|'.join(DAYS)})", text if re.search(r"morgen\b|\bheute\b", text, re.I) else f"{before} {text}", re.I)
    day = next((spoken_day(hit, today) for hit in SPOKEN_DATE.finditer(text)), None) or today
    if day == today and named:
        day += timedelta(days=days_until(named[-1].capitalize(), today, text))
    elif day == today:
        said = text if re.search(r"morgen\b|\bheute\b", text, re.I) else before
        day += timedelta(days=2 if re.search(r"\bübermorgen\b", said, re.I) else 1 if re.search(r"\bmorgen\b", said, re.I) else 0)
    due = day + timedelta(hours=hour, minutes=shift)
    if hour <= 12 and not re.search(r"\bweck|\bfrüh|\bmorgens\b|vormittag", f"{before} {text}", re.I) and (
            due.hour < 7 or due <= now or re.search(r"abend|nachmittag", text, re.I)) and hits:
        due += timedelta(hours=12)
    return f"{due if due > now else due + timedelta(days=7 if named else 1):%Y-%m-%dT%H:%M}"


def calculated(left: str, sign: str, right: str) -> str:
    """Small models get even seven times eight wrong."""
    a, b = (float(UNITS.index(n)) if n in UNITS else float(n.replace(",", ".")) for n in (left, right))
    sign = SIGNS[sign]
    if sign == "/" and not b:
        return "Durch null teilt nicht einmal Stark Industries, Sir."
    result = {"*": a * b, "+": a + b, "-": a - b, "/": a / b if b else 0}[sign]
    return f"{round(result, 4):.10g}".replace(".", ",").replace("-", "minus ") + ", Sir."


POLITE_WORDS = ["", "", "Sehr wohl, Sir.", "Gern, Sir.", "Natürlich, Sir.", "Schon dabei."]


def politely(answer: str) -> str:
    """Not the same words every time."""
    return f"{random.choice(POLITE_WORDS)} {answer}".strip()


PHONE = re.compile(r"\s*\b(?:(?:auf|an|am|bei|mit|von|vom|aufs) )?(?:dem |meinem |mein |meine |meines |das |der )?(?:handys?|smartphones?|telefons?|android)\b")
SPANS = {"sekunde": 1, "minute": 60, "stunde": 3600}


def alarm_time(text: str, now: datetime | None = None) -> str | None:
    """"Stell den Wecker auf halb sieben": 06:30. None where the clock app of a phone cannot do it or it is not sure."""
    now = now or datetime.now()
    if re.search(rf"übermorgen|{'|'.join(DAYS)}|jeden|täglich|\buhr (?:{'|'.join([*UNITS, *NUMBERS])})\b", text, re.I):
        return None
    if hit := re.search(r"\b(\d{1,2})(?:[:.](\d\d)\b| uhr(?: (\d{1,2})\b)?)", text, re.I):
        hour, minute = int(hit[1]), int(hit[2] or hit[3] or 0)
        hour += 12 if hour < 12 and re.search(r"abend|nachmittag", text, re.I) else 0
        if hour > 23 or minute > 59:
            return None
        at = f"{hour:02}:{minute:02}"
    elif due := clock_time(re.sub(r"\b(?:auf|für)\b", "um", re.sub(r"\bum\b", "", text) if re.search(r"\b(?:auf|für)\b", text) else text), now):
        at = due[-5:]
    else:
        return None
    return None if re.search(r"\bmorgen\b", text, re.I) and at > f"{now:%H:%M}" else at  # it would ring today


def phone_order(said: str, text: str) -> tuple[str, dict, str] | None:
    """What an Android phone does at once: "Stell den Wecker auf dem Handy auf 7 Uhr"."""
    light = re.fullmatch(r"(?:mache?|schalte?)? ?(?:die |meine )?(?:handy)?taschenlampe(?: (?:auf|an|am|von) (?:dem |meinem )?handy)? (an|ein|aus)(?:machen|schalten)?", said)
    if light:
        return "device", {"action": "torch", "what": "off" if light[1] == "aus" else "on", "on": "android"}, ""
    if not PHONE.search(said):
        return None
    rest = PHONE.sub("", said).strip()

    def does(action: str, what: str = "", answer: str = ""):
        return "device", {"action": action, "what": what, "on": "android"}, answer

    if re.fullmatch(r"(?:stelle?|mache?|setze?|setz) (?:mir )?(?:einen |den |meinen )?wecker .+|wecke? mich .+", rest):
        at = alarm_time(PHONE.sub("", text.casefold()))
        return does("alarm", at) if at else None
    if hit := re.fullmatch(rf"(?:stelle?|mache?|starte?|setze?) (?:mir )?(?:einen |den )?timer (?:auf |für |von )?(\d{{1,4}}|{'|'.join([*UNITS, *NUMBERS])}) (sekunde|minute|stunde)n?(?: an)?", rest):
        count = int(hit[1]) if hit[1].isdecimal() else UNITS.index(hit[1]) if hit[1] in UNITS else NUMBERS[hit[1]]
        return does("timer", str(count * SPANS[hit[2]]))
    if hit := re.fullmatch(rf"(?:mach |stell |stelle )?(?:die |den )?(?:lautstärke |ton |musik )?(?:auf )?(\d{{1,3}}|{'|'.join(NUMBERS)}) ?(?:%|prozent)?(?: lautstärke)?", rest):
        return does("volume", str(min(100, int(NUMBERS.get(hit[1], hit[1])))))
    if re.fullmatch(r"(?:wie ?viel (?:akku|prozent|batterie|strom)|wie voll ist|wie ist der akku(?:stand)?|akku(?:stand)?)(?: (?:hat|ist|noch|der|akku|denn|gerade|von))*", rest):
        return does("battery")
    if hit := re.fullmatch(r"(?:lies|lese|sag|zeige?)(?: mir)?(?: mal| bitte)*(?: meine| die| alle| neuen| neue)* (?:benachrichtigungen|nachrichten|mitteilungen)(?: von (.+?))?(?: vor| an)?"
                           r"|(?:habe ich|gibt es|sind|was für)?(?: neue| irgendwelche)* ?(?:benachrichtigungen|nachrichten|mitteilungen)(?: von (.+?))?(?: da| bekommen)?|was gibt es neues", rest):
        return does("notifications", hit[1] or hit[2] or "")
    if (hit := re.fullmatch(r"(?:rufe?|ruf) (?:mal |bitte )?(?!mich\b)(.+?) an|wähle? (?:die )?(?:nummer )?(.+)", rest)) and not re.search(r"\b(?:und|sag\w*)\b", rest):
        return does("call", (hit[1] or hit[2]).strip())
    for pattern, action, answer in MEDIA:
        if re.fullmatch(pattern, rest):
            return does(action, "", answer)
    if hit := re.fullmatch(r"(?:spiele?) (?:mir )?(?:mal )?(?:was |etwas |musik |ein lied )?(?:von )?((?!.*\b(?:und|spiel|schach|solitär)\b).+?)(?: ab)?", rest):
        return does("music", hit[1])
    return does("lock", "", "Gesperrt, Sir.") if re.fullmatch(r"sperre?", rest) else None


HELD = re.compile(r"(?:jarvis,? )?(?:bitte )?(?:halte?|drücke?) (?P<keys>.+?) (?:gedrückt|fest)\b(?P<rest>.*)")
SPOKEN_KEYS = [(r"pfeil(?:taste)?(?: nach)? (?:hoch|oben)|nach oben", "up"), (r"pfeil(?:taste)?(?: nach)? (?:runter|unten)|nach unten", "down"), (r"(?:pfeil(?:taste)?|nach)(?: nach)? links", "left"),
               (r"(?:pfeil(?:taste)?|nach)(?: nach)? rechts", "right"), (r"linke maus(?:taste)?", "mouseleft"), (r"rechte maus(?:taste)?", "mouseright"), (r"leer(?:taste)?|space(?:taste)?", "space"),
               (r"umschalt(?:taste)?|shift(?:taste)?", "shift"), (r"steuerung|strg|ctrl", "ctrl"), (r"eingabe(?:taste)?|enter(?:taste)?", "enter")]
TAPPED = re.compile(r"(?:(?:jarvis|bitte|kannst du|könntest du|du sollst|ich will dass du|ich möchte dass du|dann|und|jetzt) )*(?:drücke?|tippe?|betätige?) (?P<keys>.+)|(?:(?:jarvis|bitte|kannst du|könntest du|du sollst|ich will dass du|ich möchte dass du|dann|und|jetzt) )*(?P<last>.+?) (?:drücken|drückst|tippen|betätigen)|(?P<bare>leertaste|linke maustaste|rechte maustaste|entertaste)")
COUNTS = {"einmal": 1, "zweimal": 2, "doppelt": 2, "dreimal": 3, "viermal": 4, "fünfmal": 5, "sechsmal": 6, "siebenmal": 7, "achtmal": 8, "neunmal": 9, "zehnmal": 10}
KEY = re.compile(r"[a-z0-9]|esc|up|down|left|right|mouseleft|mouseright|space|shift|ctrl|alt|tab|enter|f\d{1,2}")


def held_keys(text: str) -> tuple[str, int] | None:
    """"Halt W und Shift fünf Sekunden gedrückt": the keys and how many seconds. Without a time until he hears stop, ten minutes at most."""
    hit = HELD.fullmatch(re.sub(r"[,.!?]+(?=\s|$)", "", text.casefold()).strip())
    if not hit:
        return None
    keys, seconds = hit["keys"], 600
    for part in (keys, hit["rest"]):
        if time := re.search(r"(?:für )?(\w+) (sekunde|minute)n?(?: lang)?", part):
            count = int(time[1]) if time[1].isdecimal() else {**{word: i for i, word in enumerate(UNITS)}, **NUMBERS, "eine": 1}.get(time[1])
            if not count:
                return None
            seconds, keys = min(600, count * (60 if time[2] == "minute" else 1)), keys.replace(time[0], " ")
    for spoken, key in SPOKEN_KEYS:
        keys = re.sub(rf"\b(?:{spoken})\b", key, keys)
    names = re.sub(r"\b(?:mal|bitte|jetzt|die|den|das|tasten?|lange?|dauerhaft|und|plus)\b|[-+]", " ", keys).split()
    return ("+".join(names), seconds) if names and all(KEY.fullmatch(name) for name in names) else None


def tapped(text: str) -> tuple[str, int] | None:
    """"Drück zweimal die Leertaste": the key, and how often. None: it is about something else, or about several keys at once."""
    hit = TAPPED.fullmatch(" ".join(re.sub(r"[,.!?]+(?=\s|$)", " ", text.casefold()).split()))
    if not hit or re.search(r"\b(?:gedrückt|fest|alt|strg|steuerung|windows)\b", text.casefold()):
        return None
    keys, count = hit["keys"] or hit["last"] or hit["bare"], 1
    if often := re.search(rf"\b(?:({'|'.join(COUNTS)})|(\d+) ?mal)\b", keys):
        count, keys = COUNTS.get(often[1]) or min(50, max(1, int(often[2]))), keys.replace(often[0], " ")
    for spoken, key in [*SPOKEN_KEYS, (r"esc(?:ape)?(?:taste)?", "esc")]:
        keys = re.sub(rf"\b(?:{spoken})\b", key, keys)
    names = re.sub(r"\b(?:im spiel|noch|ein(?:fach|e|en)?|nur|kurz|mal|bitte|jetzt|dort|hier|auf|die|den|das|tasten?|immer|wieder|einfach)\b", " ", keys).split()
    return (names[0], count) if len(names) == 1 and KEY.fullmatch(names[0]) else None


PLACE = (r"ganz|so|richtig|ein(?:fach|e|en|em|er)?|bisschen|etwas|dann|hin|rüber|dort|da|immer|im vordergrund|in|die|der|dem|den|das|auf|an|am|nach|zur|von|vom|des|meine[nmrs]?|und|bitte|mal|"
         r"klein\w*|winzig\w*|mini|gro(?:ss|ß)\w*|mittelgro(?:ss|ß)\w*|halb\w*|oben|unten|links|rechts|ober\w*|unter\w*|link\w*|recht\w*|mitte|ecken?|seite|hälfte|rand|bildschirm\w*|monitor\w*|viertel|drittel|\d+ ?(?:%|prozent)|ander\w*|zweite\w*")
PLACING = re.compile(rf"(?P<verb>mache?|schiebe?|verschiebe?|packe?|lege?|setze?|stelle?|ziehe?|tue?|bringe?|hänge?|platziere?|verkleinere?|spiele?|öffne|starte|zeige?) (?:mir |uns )?(?P<name>.+?) (?P<where>(?:(?:{PLACE})(?: |$))+)")
PLACING_LAST = re.compile(rf"(?P<name>.+?) (?P<where>(?:(?:{PLACE}) )+)(?P<verb>machen|machst|schieben|packen|legen|setzen|stellen|ziehen|tun|bringen|platzieren|haben|verschieben|spielen|öffnen|abspielen|anzeigen)")
SPOTS = [("top", r"oben|ober\w*"), ("bottom", r"unten|unter\w*"), ("left", r"links|link\w*"), ("right", r"rechts|recht\w*"), ("middle", r"mitte")]


def placing(text: str) -> tuple[str, str, str] | None:
    """"Mach das YouTube-Video klein oben rechts in die Ecke": what (german), where (as pc_windows.spot knows it), and the order without the place if something is to be opened first."""
    said = " ".join(re.sub(r"[^\w%+.& ]", " ", text.casefold()).split()).strip(" .")
    before = None
    while said != before:
        before, said = said, POLITE.sub("", said).strip()
    said = re.sub(r"^ich (?:will|möchte|hätte gern\w*) ", "", said)
    hit = PLACING.fullmatch(said) or PLACING_LAST.fullmatch(said)
    if not hit:
        return None
    where = hit["where"]
    spots = [word for word, stem in SPOTS if re.search(rf"\b(?:{stem})\b", where)]
    screen = re.search(r"\b(?:ander\w*|zweite\w*) (?:bildschirm|monitor)", where)
    if not spots and not screen:
        return None
    if number := re.search(r"(\d+) ?(?:%|prozent)", where):
        size = number[1]
    else:
        size = next((size for size, stem in (("tiny", r"winzig\w*|mini|ganz klein\w*"), ("medium", r"mittelgro\w*"), ("small", r"klein\w*|ecke"), ("large", r"gro(?:ss|ß)\w*"), ("third", "drittel")) if re.search(rf"\b(?:{stem})\b", where)), "")
    if hit["verb"].startswith("verkleiner") and not size:
        size = "small"
    opens = re.match(r"spiel|öffn|start|zeig|abspiel|anzeig", hit["verb"])
    verb = {"spielen": "spiele", "abspielen": "spiele", "öffnen": "öffne", "anzeigen": "zeige"}.get(hit["verb"], hit["verb"])
    return hit["name"], " ".join(filter(None, (size, *spots, "other screen" if screen else ""))), f"{verb} {hit['name']}" if opens else ""


def understand(text: str) -> tuple[str, dict, str] | None:
    """(tool, arguments, spoken answer); tool "say" only answers."""
    said = re.sub(r"[^\w%+.& -]", " ", re.sub(r"(?<=\d),(?=\d)", ".", text).casefold().replace("ß", "ss").replace("schliess", "schließ"))
    said = re.sub(r"\s+", " ", said).strip(" .")
    before = None
    while said != before:
        before, said = said, POLITE.sub("", said).strip()

    said = re.sub(r"^(schließ|öffne|starte|mach|beende)t (?!es\b)", lambda verb: {"schließ": "schließe", "mach": "mach"}.get(verb[1], verb[1]) + " ", said)  # often heard for "schließ"
    if order := phone_order(said, text):
        return order
    now = datetime.now()
    if re.fullmatch(r"(?:wie spät (?:ist es|ist das|haben wir)|wie viel uhr (?:ist es|haben wir)|wieviel uhr ist es|uhrzeit)(?: gerade| eigentlich| jetzt| denn)*", said):
        return "say", {}, f"Es ist {now.hour} Uhr {now.minute or ''}".strip() + "."
    if re.fullmatch(r"(?:welche[rsn]? (?:tag|datum) (?:ist|haben wir)|der wievielte ist)(?: heute| es)*", said):
        return "say", {}, f"Heute ist {DAYS[now.weekday()]}, der {now.day}. {MONTHS[now.month - 1]}."
    if level := re.fullmatch(rf"(?:mach |stell |stelle )?(?:die |den )?(?:lautstärke|ton|musik|volume)(?: auf)? (\d{{1,3}}|{'|'.join(NUMBERS)}) ?(?:%|prozent)?", said):
        share = min(100, int(NUMBERS.get(level[1], level[1])))
        return "pc_media", {"action": f"volume {share}"}, f"Lautstärke {share} Prozent."
    if re.fullmatch(r"(?:kannst(?: du)? |du sollst |du kannst )?(?:rufe? mich(?: bitte| mal| doch| jetzt| kurz| gleich)* an|mich(?: bitte| mal| doch| jetzt| kurz| gleich)* anrufen)", said):
        return "call", {}, "Ihr Telefon klingelt gleich, Sir."
    for pattern, action, answer in MEDIA:
        if re.fullmatch(pattern, said):
            return "pc_media", {"action": action}, answer
    for pattern in (r"(?:such|suche) (?:auf |bei |in )(youtube|google) nach (.+)", r"(?:such|suche) nach (.+) (?:auf|bei) (youtube|google)",
                    r"(google) (?:bitte )?(?:mal )?(?:nach )?(.+)"):
        if (hit := re.fullmatch(pattern, said)) and not re.search(r" und (?:klick|öffne|mach|nimm|schreib|zeig|spiel|lies|schick|speicher|sag)", said):
            site, words = hit.groups() if hit[1] in SEARCH else hit.groups()[::-1]
            return "pc_open", {"target": SEARCH[site] + quote_plus(words)}, f"Ich suche {words}."
    if hit := re.fullmatch(r"frage?(?: mal)? chat ?gpt (.+)", said):
        return "pc_open", {"target": "https://chatgpt.com/?q=" + quote_plus(hit[1])}, "Ich reiche es weiter, Sir."
    if re.fullmatch(rf"(?:doch )?nicht {DOWN}|{DOWN} abbrechen|(?:lass )?{PC} an(?:lassen)?", said):
        return "pc_run", {"command": "shutdown /a"}, "Gut, der Rechner bleibt an."
    said = re.sub(r"^fahre? (?:runter|herunter)(?: (in \w+ \w+))?$", lambda hit: f"fahr pc {hit[1] + ' ' if hit[1] else ''}runter", said)
    if re.fullmatch(r"(?:leere?|mache?) (?:den |meinen )?papierkorb(?: leer| aus)?|(?:den |meinen )?papierkorb (?:leeren|leer machen)", said):
        return "pc_run", {"command": "Clear-RecycleBin -Force"}, "Was im Papierkorb liegt, ist danach endgültig weg, Sir."
    if off := re.fullmatch(rf"(?:fahre?|schalte?|mache?) {PC} (?:in (?P<n>\w+) (?P<unit>minuten?|stunden?) )?(?:runter|herunter|aus)|{PC} (?:ausschalten|{DOWN})", said):
        wait = NUMBERS.get(off["n"] or "", off["n"] or "1")
        if str(wait).isdecimal():
            minutes = int(wait) * (60 if (off["unit"] or "").startswith("stunde") else 1)
            return "pc_run", {"command": f"shutdown /s /t {minutes * 60}"}, (
                f"In {minutes} Minuten" if minutes > 1 else "In einer Minute") + " geht der Rechner dann aus, Sir."
    if sum_ := re.fullmatch(rf"(?:(?:was|wie ?viel) (?:ist|sind|macht|ergibt) |rechne )?({NUMBER}) ({'|'.join(map(re.escape, SIGNS))}) ({NUMBER})", said):
        return "say", {}, calculated(*sum_.groups())
    if re.fullmatch(r"(?:zeige? (?:mir )?|geh zum )?(?:den |zum )?desktop(?: zeigen| anzeigen)?|(?:minimiere?|mache?) alles(?: klein)?", said):
        return "pc_window", {"action": "minimize", "name": "all"}, "Freie Sicht."
    if rest := re.fullmatch(r"(?:mache?|schließe?) (?:alles|alle fenster|alle programme) (?:zu )?(?:ausser|bis auf) (.+?)(?: zu)?", said):
        return "pc_window", {"action": "close", "name": "all", "but": rest[1]}, f"Nur {rest[1]} bleibt."
    if song := re.fullmatch(r"(?:spiele?|mache?) (?:mir )?(?:mal )?(.+?)(?: an| ab)? (?:auf|bei|in) (youtube|spotify)(?: ab| an)?", said):
        return "pc_play", {"what": song[1], "app": song[2]}, f"Ich spiele {song[1]}."
    if artist := re.fullmatch(r"(?:spiele?|mache?) (?:mir )?(?:mal )?(?:was|etwas|musik|ein lied|einen song|irgendwas) von ((?!.*\b(?:und|oder|aber)\b).+?)(?: an| ab)?", said):
        return "pc_play", {"what": artist[1]}, f"Musik von {artist[1].title()}, Sir."
    if re.fullmatch(rf"(?:sperre?|sperr) {PC}|{PC} sperren", said):
        return "pc_run", {"command": "rundll32.exe user32.dll,LockWorkStation"}, "Gesperrt, Sir."
    if PROGRESS.fullmatch(said):
        return "progress", {}, ""
    if re.fullmatch(r"(?:und )?zeige?(?: mir)?(?: es| das| ihn| sie)?(?: mal)?(?: her| an)?(?: mal)?", said):
        return "show", {}, ""
    if HALT.fullmatch(said):
        return "halt", {}, ""
    if BETTER.fullmatch(said):
        return "improve", {"task": text}, ""
    if MAKE.fullmatch(said):
        return "make", {"task": text}, ""
    if hit := re.fullmatch(r"(?:zeige? mir |zeig |such mir |ich will |ich möchte )(?:mal |bitte )*(?:ein |ein paar |das |die )?(?:bild(?:er)?|fotos?) (?:von |vom |über |zu |zum )(?:der |dem |den |einem |einer |einen )?(.+?)(?: sehen| an)?"
                           r"|wie sieht (?:eigentlich )?(?:ein |eine |der |die |das )?(.+?) (?:eigentlich |denn )?aus", said):
        if not re.search(r"\b(?:mein\w*|dein\w*|es|sie|er|du|wetter|plan|woche|tag|morgen|pc|bildschirm|desktop|ordner)\b", hit[1] or hit[2]):
            return "show_pictures", {"what": (hit[1] or hit[2]).title()}, ""
    if re.fullmatch(r"wo (?:bin ich|sind wir)(?: hier| gerade| eigentlich| jetzt| denn)*", said):
        return "show_place", {}, ""
    for pattern, view in VIEWS:
        if re.fullmatch(pattern, said):
            return "change_view", {"view": view}, ""
    if hit := re.fullmatch(r"(?:zeige?|such|finde?) (?:mir )?(?:mal |bitte )*(.+?) auf (?:der|einer) karte(?: an)?|wo (?:ist|liegt) (?:gerade )?(?:mein |das |der |die )?(ipad|iphone|handy|smartphone|android)(?: gerade| jetzt)?"
                           r"|(?:zeige?|such|finde?) (?:mir )?(?:mal |bitte )*(?:alle |die )?(.+? (?:hier )?in (?:der|meiner) (?:nähe|umgebung))|(?:welche|was für) (\w+ )(?:gibt es|sind) (?:hier|in der nähe)(?: in der nähe)?", said):
        what = next(filter(None, hit.groups())).strip()
        return "show_place", {"what": re.sub(r"^(?:den|die|das|der) ", "", what), "many": bool(hit[3] or hit[4])}, ""
    if hit := re.fullmatch(rf"wann (?:fährt|geht|kommt) (?:der |die |das )?(?:nächste )?(?:{RIDES}) (?P<to>(?:zu[mr]? |nach ).+)", said):
        return "show_way", {"to": hit["to"], "how": "transit"}, ""
    if hit := re.fullmatch(rf"(?:wann|wo) (?:fährt|geht|kommt|fahren|gehen|kommen) (?:hier )?(?:der |die |das )?(?:nächste[nr]? )?(?P<kind>{RIDES})(?: hier)?(?: ab)?(?: (?:ab|von|am|an der|vom) (?P<stop>.+?))?(?: ab)?"
                           rf"|(?:zeige? mir |welche )?(?:die )?(?:nächsten )?(?:abfahrten|(?P<kind2>{RIDES}) (?:fahren|gehen))(?: (?:ab|von|am|an der|vom) (?P<stop2>.+?)| hier)?", said):
        kind = (hit["kind"] or hit["kind2"] or "").replace("ubahn", "u-bahn").replace("sbahn", "s-bahn").replace("busse", "bus")
        return "show_departures", {"stop": hit["stop"] or hit["stop2"] or "", "kind": kind}, ""
    if hit := re.fullmatch(r"(?:(?:wie|wo) (?:komme|komm|gehe|geh|fahre|fahr|laufe|lauf) ich (?:am (?:besten|schnellsten) |von hier (?:aus )?|jetzt |hier )*|(?:zeige?|beschreibe?|sag|erkläre?) mir (?:bitte |mal )?den weg |führe? mich |navigiere? (?:mich )?|bring mich |route )"
                           rf"(?P<how1>zu fuss |mit dem (?:rad|fahrrad|auto) |{TRANSIT} )?(?P<to>(?:zu[mr]? |nach )(?!mehr |ruhe|geld|den einstellungen).+?)(?P<how2> zu fuss| mit dem (?:rad|fahrrad|auto)| {TRANSIT})?(?: hin)?", said):
        by = f"{hit['how1']}{hit['how2']}"
        return "show_way", {"to": hit["to"], "how": "car" if "auto" in by else "bike" if "rad" in by else "transit" if "mit" in by else "foot"}, ""
    if hit := re.fullmatch(r"(?:öffne|starte?|mache?|zeige?) (?:mir )?(?:mal |bitte )?(.+?)(?: auf| an)? auf (?:dem |meinem |mein |das )?(ipad|iphone|tablet|android|handy|smartphone)(?: auf| an)?", said):
        return "device", {"action": "open", "what": hit[1], "on": {"ipad": "ipad", "iphone": "ipad", "android": "android"}.get(hit[2], "any")}, f"{hit[1].title()} kommt auf Ihr Gerät, Sir."
    if hit := re.fullmatch(r"(?:starte?|führe?|öffne) (?:den |meinen )?kurzbefehl (.+?)(?: aus)?", said):
        return "device", {"action": "open", "what": hit[1], "on": "ipad"}, "Der Kurzbefehl läuft, Sir."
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
