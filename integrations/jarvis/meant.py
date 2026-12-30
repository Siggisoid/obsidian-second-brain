"""Was a sentence said to Jarvis? After an answer he goes on listening without his name, so he has to
tell his user's next order from talk with somebody else, a dictation for another program and a video.

The plain cases are decided here, the rest by the small model on this computer, in about 0.1 s.
"""

import re

MODEL_RULES = """Ein Mikrofon hört in einem Zimmer alles mit. Jarvis ist der Sprachassistent auf dem PC. Der Nutzer hat gerade mit Jarvis gesprochen. Entscheide, ob der nächste Satz auch an Jarvis geht.
Der Nutzer redet auch mit Familie und Freunden, telefoniert, spielt mit anderen online, diktiert Texte für andere Programme, und Videos laufen.

ja = ein Auftrag oder eine Frage, die ein Assistent erledigen kann. Oder eine Reaktion auf das, was Jarvis zuletzt gesagt hat: zustimmen, ablehnen, verbessern, auswählen, loben, meckern, nachfragen.
nein = Es wird ÜBER Jarvis oder andere geredet ("er soll", "die meinte"). Etwas nur für Menschen (Essen reichen, runterkommen, Hausaufgaben, Spielzüge). Bruchstücke ohne Sinn. Sätze aus Videos. Erzählungen, die nichts mit Jarvis' letztem Satz zu tun haben. Aufträge für eine andere KI oder einen Programmierer.

Antworte nur mit ja oder nein."""
EXAMPLES = [
    ("Ich habe Chrome geöffnet, Sir.", "Nein, Firefox meinte ich.", "ja"), ("Ich habe Chrome geöffnet, Sir.", "Kommst du heute noch vorbei?", "nein"),
    ("Das war der Witz, Sir.", "Haha, der war gut.", "ja"), ("Es ist zehn Uhr, Sir.", "und dann halt so rüber, weißte", "nein"),
    ("Soll ich es löschen?", "Nee, doch nicht.", "ja"), ("Der Timer läuft.", "Dreh mal die Lautstärke runter.", "ja"),
    ("Der Timer läuft.", "Der versteht mich einfach nie.", "nein"), ("Guten Abend, Sir.", "Ich hab Hunger.", "ja"),
    ("Musik läuft.", "Die Webseite soll oben ein Menü haben und unten die Kontaktdaten.", "nein"),
]
ABOUT_HIM = re.compile(r"(?:(?:und|also|aber|ja|nein|weil|dass|ob) )*(?:er|der jarvis|jarvis|die ki|der) (?:soll|hat|ist|kann|macht|redet|war|hört|versteht|antwortet|checkt|spinnt|nervt)\b", re.I)
PEOPLE = r"(?:mama|mami|mutti|papa|papi|vati|oma|opa|schatz|digger|digga|bruder|bro|alter|leute|jungs|mädels|alexa|siri|hey google|claude)"
TO_OTHERS = re.compile(rf"(?:(?:ja|nein|hey|ey|okay|du|warte)[ ,]+)*{PEOPLE}\s*[,!?.]|.*,\s*{PEOPLE}\s*[!?.]*$", re.I)
CHOICE = re.compile(r"(?:(?:ja|nein|nee|nö|jo|okay|ok|gerne|genau|klar|bitte|doch|lieber|das|die|der|den|dem|erste[nrs]?|zweite[nrs]?|dritte[nrs]?|letzte[nrs]?|beide[ns]?|andere[nrs]?|an|um|morgen|heute|keine?[nrs]?)\b[ ,.!]*)+"
                    r"(?:[\w:]+[ .!]*){0,3}", re.I)
FIX = re.compile(r"(?:nein|nee|nö|falsch|das ist falsch|stimmt nicht)[ ,]+(?:.*\b(?:meinte?|wieder|andere[nrs]?|nicht das|sondern|lieber|mach|nimm|öffne)\b)", re.I)


def plain(text: str, last: str) -> bool | None:
    """True or False where no model is needed, None where it has to judge."""
    said = text.strip()
    if ABOUT_HIM.match(said) and not said.endswith("?") or TO_OTHERS.match(said):
        return False
    if last.rstrip().endswith("?") and CHOICE.fullmatch(said) or FIX.match(said):
        return True
    return None


def question(text: str, last: str) -> list[dict]:
    def one(before: str, heard: str) -> str:
        return f"Jarvis sagte: {before}\nMikrofon: {heard}"

    talk = [{"role": "system", "content": MODEL_RULES}]
    for before, heard, verdict in EXAMPLES:
        talk += [{"role": "user", "content": one(before, heard)}, {"role": "assistant", "content": verdict}]
    return [*talk, {"role": "user", "content": one(" ".join(last.split())[-300:] or "(nichts)", " ".join(text.split())[:600])}]
