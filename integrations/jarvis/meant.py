# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Was a sentence said to Jarvis? After an answer he goes on listening without his name, so he has to
tell his user's next order from talk with somebody else, a dictation for another program and a video.

The plain cases are decided here, the rest by the small model on this computer, in about 0.1 s.
"""

import difflib
import math
import re

MODEL_RULES = """You sort what a microphone in a room hears. Jarvis is a voice assistant on a PC. The user just talked with him, so the next sentence may be for him, or not: the user also talks to family and friends, plays online with others, is on the phone, dictates texts for other programs, and videos are running.
yes: an order or a question that an assistant on a PC can take, or a reaction to what Jarvis just said (agreeing, refusing, correcting, choosing, praising, complaining).
no: talk about Jarvis or somebody else ("er soll", "die meinte"), words for a human (come here, pass the salt, homework, moves in a game), a scrap without sense, a line from a video, a story that has nothing to do with what Jarvis said, work for a programmer.
Answer with yes or no."""
SURE = -0.5  # how far "yes" may lie behind "no" (logarithm of their odds); measured with practice_meant.py
EXAMPLES = [
    ("Ich habe Chrome geöffnet, Sir.", "Nein, Firefox meinte ich.", "yes"), ("Ich habe Chrome geöffnet, Sir.", "Kommst du heute noch vorbei?", "no"),
    ("Das war der Witz, Sir.", "Haha, der war gut.", "yes"), ("Es ist zehn Uhr, Sir.", "und dann halt so rüber, weißte", "no"),
    ("Soll ich es löschen?", "Nee, doch nicht.", "yes"), ("Der Timer läuft.", "Dreh mal die Lautstärke runter.", "yes"),
    ("Der Timer läuft.", "Der versteht mich einfach nie.", "no"), ("Guten Abend, Sir.", "Ich hab Hunger.", "yes"),
    ("Musik läuft.", "Die Webseite soll oben ein Menü haben und unten die Kontaktdaten.", "no"),
]
ABOUT_HIM = re.compile(r"(?:(?:und|also|aber|ja|nein|weil|dass|ob) )*(?:er|der jarvis|jarvis|die ki) (?:soll|hat|ist|kann|macht|redet|war|hört|versteht|antwortet|checkt|spinnt|nervt)\b", re.I)
PEOPLE = r"(?:mama|mami|mutti|papa|papi|vati|oma|opa|schatz|digger|digga|bruder|bro|alter|leute|jungs|mädels|alexa|siri|hey google|claude)"
TO_OTHERS = re.compile(rf"(?:(?:ja|nein|hey|ey|okay|du|warte)[ ,]+)*{PEOPLE}\s*[,!?.]|.*,\s*{PEOPLE}\s*[!?.]*$", re.I)
CHOICE = re.compile(r"(?:(?:ja|nein|nee|nö|jo|okay|ok|gerne|genau|klar|bitte|doch|lieber|das|die|der|den|dem|erste[nrs]?|zweite[nrs]?|dritte[nrs]?|letzte[nrs]?|beide[ns]?|andere[nrs]?|an|um|morgen|heute|keine?[nrs]?)\b[ ,.!]*)+"
                    r"(?:[\w:]+[ .!]*){0,3}", re.I)
FIX = re.compile(r"(?:nein|nee|nö|falsch|das ist falsch|stimmt nicht)[ ,]+(?:.*\b(?:meinte?|wieder|andere[nrs]?|nicht das|sondern|lieber|mach|nimm|öffne)\b)", re.I)
ORDER = re.compile(r"(?:(?:und|dann|okay|ok|bitte|jetzt|ach) )*(?:merk dir|erinner\w* mich|weck mich|öffne|google|lies mir|nächstes lied|wie spät ist|wie lange (?:noch )?bis)\b", re.I)


def plain(text: str, last: str) -> bool | None:
    """True or False where no model is needed, None where it has to judge."""
    said = text.strip()
    if ABOUT_HIM.match(said) and not said.endswith("?") or TO_OTHERS.match(said):
        return False
    if last.rstrip().endswith("?") and CHOICE.fullmatch(said) or FIX.match(said) or ORDER.match(said):
        return True
    return None


def question(text: str, last: str) -> list[dict]:
    def one(before: str, heard: str) -> str:
        return f'Jarvis said: "{before}"\nThe microphone heard: "{heard}"\nWas that for Jarvis?'

    talk = [{"role": "system", "content": MODEL_RULES}]
    for before, heard, verdict in EXAMPLES:
        talk += [{"role": "user", "content": one(before, heard)}, {"role": "assistant", "content": verdict}]
    return [*talk, {"role": "user", "content": one(" ".join(last.split())[-300:] or "(nothing)", " ".join(text.split())[:600])}]


def is_yes(answer: dict) -> bool:
    """The verdict in an answer of Ollama's /api/chat, asked with top_logprobs. An old Ollama gives none: then the word counts."""
    odds = {"yes": 1e-6, "no": 1e-6}
    if not (first := answer.get("logprobs")):
        return answer["message"]["content"].strip().lower().startswith("yes")
    for one in first[0]["top_logprobs"]:
        if (word := one["token"].strip().lower()) in odds:
            odds[word] += math.exp(one["logprob"])
    return math.log(odds["yes"] / odds["no"]) > SURE


def request(model: str, context: int, text: str, last: str) -> dict:
    # The same context as for his talk, or the model would be loaded again.
    return {"model": model, "messages": question(text, last), "stream": False, "think": False, "keep_alive": -1, "logprobs": True, "top_logprobs": 12,
            "options": {"num_ctx": context, "temperature": 0, "num_predict": 1}}


MEND_RULES = """You repair what a speech recognition wrote down. The user talks German to Jarvis, the voice assistant on their PC. The recognition mishears words: it writes others that sound alike, cuts words in the wrong place, and adds scraps of voices in the background.
Find out from the sentence and the talk before what the user really said, and write that sentence.
- A sentence that makes sense stays exactly as it is, word for word. That is most of them.
- Change only what makes no sense there, and only into words that sound alike.
- Leave out a scrap at the beginning or the end only if it clearly belongs to somebody else's talk.
- Never answer, never explain, never add a wish of your own. Write only the sentence."""
MENDED = [
    ("Guten Tag, Sir.", "Erinnere mich um Zehn Nahen Zahn Arzt.", "Erinnere mich um zehn an den Zahnarzt."),
    ("Der Timer läuft.", "Mach die Musik ein bisschen leiser.", "Mach die Musik ein bisschen leiser."),
    ("Ich habe Firefox geöffnet, Sir.", "Nein, ich meinte Gromm.", "Nein, ich meinte Chrome."),
    ("Es sind zwölf Grad in Köln, Sir.", "Und wie wird es Mohrchen?", "Und wie wird es morgen?"),
    ("Guten Tag, Sir.", "Wer war eigentlich Nikola Tesla?", "Wer war eigentlich Nikola Tesla?"),
    ("Das Haus ist fertig, Sir.", "Mach das Dachboot.", "Mach das Dach rot."),
    ("Die Musik läuft, Sir.", "Was gibt es Neues und herzlich willkommen zu", "Was gibt es Neues?"),
]


def mend_request(model: str, context: int, text: str, last: str) -> dict:
    """Asks for the sentence the user most likely said. The answer goes through mended()."""
    def one(before: str, heard: str) -> str:
        return f'Jarvis said: "{before}"\nThe recognition wrote: "{heard}"\nWhat did the user say?'

    talk = [{"role": "system", "content": MEND_RULES}]
    for before, heard, said in MENDED:
        talk += [{"role": "user", "content": one(before, heard)}, {"role": "assistant", "content": said}]
    talk.append({"role": "user", "content": one(" ".join(last.split())[-300:] or "(nothing)", " ".join(text.split()))})
    return {"model": model, "messages": talk, "stream": False, "think": False, "keep_alive": -1, "options": {"num_ctx": context, "temperature": 0, "num_predict": 120}}


def mended(text: str, answer: str) -> str:
    """The repaired sentence, or the heard one if the model wrote something else than a sentence that sounds like it."""
    said = " ".join(answer.split()).strip(' "')
    alike = difflib.SequenceMatcher(None, *("".join(re.findall(r"\w", t.casefold())) for t in (text, said)), autojunk=False).ratio()
    return said if alike >= 0.62 else text
