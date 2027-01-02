# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Orders for a game that say exactly what to do: "schau nach unten, sneake und halte die linke Maustaste gedrückt, bis ich Stopp sage".

They are taken word for word, without the language model, and held until the user says stop. What else stands in the
same sentence ("lauf zum Baum, dann ...") becomes an aim of its own, which quests.py reaches by looking.
"""

import random
import re
import time

from commands import COUNTS, KEY, NUMBERS, SPOKEN_KEYS, UNITS

FOREVER = 6 * 3600.0  # seconds: until the user says stop
ENDLESS = re.compile(r"\b(?:(?:so ?lange |und zwar )*bis (?:ich|zum|auf)\b(?: \w+){0,3}? (?:stopp?|halt|ende|schluss|aufhören|genug|widerruf)(?: (?:sage?|rufe?|schreie?))?|bis (?:zum )?stopp?|die ganze zeit|dauerhaft|durchgehend|ununterbrochen|ständig|dauernd|für immer|endlos|pausenlos|(?:und )?nicht (?:mehr )?aufhören)\b")
AGAIN = re.compile(r"\b(?:immer wieder|immer und immer wieder|wiederholt|andauernd|spamm?\w*)\b")
TIME = re.compile(r"\b(?:für )?(\d+|[a-zäöü]+) (sekunde|minute|stunde)n?(?: lang)?\b")
ADDRESS = re.compile(r"^(?:(?:hey|okay|ok|ja|nein|so|also|und|bitte|jarvis|java|du|er|soll|sollst|kannst|könntest|musst|ich|will|möchte|dass|jetzt|mal|einfach|nur) )+")
FILLER = re.compile(r"\b(?:bitte|mal|jetzt|einfach|nur|dich|dabei|auch|wieder|noch|so|du|er|soll|sollst|dort|hier|im spiel|gleichzeitig|währenddessen|währenddem|während|dazu|mit|der|die|den|das|dem|taste|tasten|und zwar|immer|kurz|ganz|etwas|ein bisschen|ein stück|ein wenig|weiter|lang|sofort|richtig)\b")
PRESS = re.compile(r"\b(?:halt\w*|gehalten|gedrückt\w*|drück\w*|fest|festhalten|betätig\w*|tipp\w*|klick\w*)\b")
WAYS = {"unten": "down", "runter": "down", "boden": "down", "füße": "down", "oben": "up", "hoch": "up", "himmel": "up", "decke": "up", "links": "left", "rechts": "right", "um": "around", "hinten": "around"}
GO = {"vor": "walk", "vorn": "walk", "vorne": "walk", "vorwärts": "walk", "geradeaus": "walk", "gerade aus": "walk", "los": "walk", "": "walk", "zurück": "back", "rückwärts": "back", "hinten": "back", "links": "left", "rechts": "right"}
SEE = r"(?:schau|guck|kuck|blick|sieh|seh)\w*"
RUN = r"(?:lauf|läuf|geh|beweg|marschier)\w*"
WHAT = [(re.compile(pattern), kind, act) for pattern, kind, act in [
    (rf"(?:{SEE} )?(?:nach |auf |zum |zur |in |an )?(unten|runter|boden|füße|oben|hoch|himmel|decke|links|rechts|hinten)(?: (?:an))?(?: {SEE})", "look", ""),
    (rf"{SEE} (?:nach |auf |zum |zur |in |an )?(unten|runter|boden|füße|oben|hoch|himmel|decke|links|rechts|hinten)(?: an)?", "look", ""),
    (r"(?:umdrehen|dreh\w* um|umgedreht)", "look", "around"), (r"dreh\w* (?:nach )?(links|rechts)|(?:nach )?(links|rechts) drehen", "look", ""),
    (rf"(?:{RUN}|renn\w*|streif\w*) (?:herum|rum|umher|durch gegend|durch welt|durch map|in welt herum)|(?:herum|rum|umher)(?:lauf|geh|renn)\w*|(?:in welt |durch welt |durch gegend )(?:herum|rum|umher)?(?:lauf|geh)\w*|erkund\w*(?: welt| gegend| map)?", "wander", ""),
    (r"(?:snea?k|snie?k|schleich|duck)\w* (?:nach )?(vorne?|vorwärts|geradeaus|zurück|rückwärts|links|rechts|herum|rum)|(?:nach )?(vorne?|vorwärts|geradeaus|zurück|rückwärts|links|rechts) (?:snea?k|snie?k|schleich)\w*", "creep", ""),
    (r"(?:geh\w* )?(?:in hocke(?: gehen)?)|(?:snea?k|snie?k|schnea?k|schnie?k|schleich|duck|hock|crouch)\w*", "hold", "sneak"),
    (r"(?:sprint|renn)\w*(?: (?:nach )?(vorne?|vorwärts|geradeaus|gerade aus|los))?|(?:nach )?(?:vorne|vorwärts|geradeaus) (?:sprinten|rennen)", "hold", "sprint"),
    (rf"{RUN} (?:nach )?(vorne?|vorwärts|geradeaus|gerade aus|los|zurück|rückwärts|hinten|links|rechts)|(?:nach )?(vorne?|vorwärts|geradeaus|zurück|rückwärts|hinten|links|rechts) {RUN}|(?:{RUN})", "walk", ""),
    (r"(?:spring|hüpf|jump)\w*(?: hoch)?", "tap", "jump"),
    (r"(?:linksklick\w*|(?:links|linke maustaste) klick\w*|klick\w*(?: links)?|schie(?:ss|ß)\w*|feuer\w*|ballern?|schlag\w*(?: zu)?|zuschlagen|angreifen|greif an|hau\w*(?: zu| drauf)?)", "tap", "attack"),
    (r"(?:bau\w* ab|abbauen|abbaust|grab\w*|minen?|buddel\w*)", "hold", "attack"),
    (r"(?:rechtsklick\w*|(?:rechts|rechte maustaste) klick\w*|klick\w* rechts)", "tap", "use"),
]]
DEFAULT = {"sneak": "ctrl", "sprint": "shift", "jump": "space", "attack": "mouseleft", "use": "mouseright", "walk": "w", "back": "s", "left": "a", "right": "d"}
NAMED = {"sneak": r"sneak|crouch|duck|schleich|ducken", "sprint": r"sprint|\brun\b|rennen", "jump": r"jump|spring", "attack": r"attack|fire|shoot|destroy|angriff|schieß|feuer", "use": r"place|aim|platzier",
         "walk": r"forward|vorwärts", "back": r"backward|rückwärts|move back", "left": r"(?:move|strafe) left", "right": r"(?:move|strafe) right"}
STOPS = re.compile(r"(?i)\b(?:stopp?|halt|hör\w* (?:\w+ )?auf|aufhören|schluss|genug|abbrechen|ende|(?:lass|lasse) (?:\w+ )?(?:los|es)|loslassen)\b")


def number(word: str) -> int | None:
    return int(word) if word.isdecimal() else {**{name: i for i, name in enumerate(UNITS)}, **NUMBERS, "eine": 1, "einer": 1, "ein": 1, "einen": 1}.get(word)


def key_in(clause: str) -> str:
    """The key a part of a sentence is about: "linke maustaste", "w", "leertaste". Empty if there is none, or anything else beside it."""
    for spoken, key in [*SPOKEN_KEYS, (r"esc(?:ape)?(?:taste)?", "esc"), (r"links(?= )|linken? maus\w*", "mouseleft"), (r"rechten? maus\w*", "mouseright")]:
        clause = re.sub(rf"\b(?:{spoken})\b", key, clause)
    names = " ".join(re.sub(r"\bauf\b", " ", PRESS.sub(" ", clause)).split())
    return names if KEY.fullmatch(names) else ""


def clause_of(said: str, is_held: bool) -> tuple[str, str, int] | None:
    """(kind, act, how often) for one part of a sentence."""
    count = 1
    if often := re.search(rf"\b(?:({'|'.join(COUNTS)})|(\d+) ?mal)\b", said):
        count, said = COUNTS.get(often[1]) or min(50, int(often[2])), said.replace(often[0], " ")
    much = "much" if re.search(r"\b(?:ganz|komplett|senkrecht|direkt)\b", said) else "little" if re.search(r"\b(?:etwas|bisschen|wenig|stück)\b", said) else ""
    said = " ".join(FILLER.sub(" ", re.sub(r"\b(?:komplett|senkrecht|direkt)\b", " ", said)).split())
    if not said:
        return "", "", 0
    for pattern, kind, act in WHAT:
        if hit := pattern.fullmatch(said):
            way = next((group for group in hit.groups() if group), "")
            if kind == "look":
                return kind, f"{act or WAYS[way]} {much}".strip(), count
            if kind == "walk":
                return "hold", GO[way], count
            return kind, act or way, count
    if PRESS.search(said) or "maus" in said or is_held or "leer" in said:
        if key := key_in(said):
            return "hold" if re.search(r"\b(?:halt\w*|gedrückt\w*|fest\w*)\b", said) else "tap", f"key {key}", count
        if PRESS.fullmatch(said):  # "halte sneak und die Maustaste gedrückt": the word that belongs to the others
            return "", "", 0
    return None


def parse(text: str) -> tuple[list[dict], bool] | None:
    """The order as parts one after the other, and whether everything in it was understood. What was not stands as "goal". None: it says nothing of this kind."""
    said = " ".join(re.sub(r"[^\w, ]", " , ", text.casefold().replace("ß", "ss").replace("füsse", "füße")).split())
    said = ADDRESS.sub("", re.sub(r"^(?:jarvis|java) ?,? ?", "", said))
    if re.search(r"\b(?:wie|was|warum|wann|wo|wer|welche\w*) ", said[:12]):
        return None
    parts, known, is_sure = [], 0, True
    for stretch in re.split(r"[, ]*\b(?:und )?(?:danach|dann|anschliessend|als nächstes)\b[, ]*", said):
        is_endless, is_again, seconds = bool(ENDLESS.search(stretch)), bool(AGAIN.search(stretch)), 0.0
        stretch = AGAIN.sub(" ", ENDLESS.sub(" ", stretch))
        if (hit := TIME.search(stretch)) and (count := number(hit[1])):
            seconds, stretch = float(count * {"sekunde": 1, "minute": 60, "stunde": 3600}[hit[2]]), stretch.replace(hit[0], " ")
        is_held = bool(PRESS.search(stretch))
        now = None
        for clause in re.split(r"\s*(?:,|\bund\b|\bsowie\b|\bplus\b)\s*", stretch):
            if not clause.strip():
                continue
            found = clause_of(clause, is_held)
            if found is None:
                is_sure = False
                goal = " ".join(clause.split())
                if parts and parts[-1]["goal"] and now is None:
                    parts[-1]["goal"] += f" und {goal}"
                else:
                    parts.append({"goal": goal})
                now = None
                continue
            kind, act, count = found
            if not kind:
                continue
            known += 1
            if now is None:
                now = {"goal": "", "look": [], "tap": [], "hold": [], "again": [], "wander": False, "seconds": 0.0}
                parts.append(now)
            if kind == "creep":
                now["hold"] += ["sneak"] if act in {"herum", "rum"} else ["sneak", GO[act]]
                now["wander"] = act in {"herum", "rum"}
            elif kind == "wander":
                now["wander"] = True
            elif kind == "tap" and (is_endless or is_again or seconds):  # a key is held for that long, a jump or a click comes again and again
                now["hold" if act.startswith("key ") and not is_again or act == "attack" and not is_again and is_held else "again"].append(act)
            elif kind == "look":
                now["look"].append(act)
            else:
                now[kind] += [act] * count
        if now:
            lasts = now["hold"] or now["again"] or now["wander"]
            now["seconds"] = seconds if seconds and lasts else FOREVER if lasts and (is_endless or is_again) else 0.0
    if not known:
        return None
    last = next((part for part in reversed(parts) if not part["goal"]), None)
    for part in parts:
        if not part["goal"] and not part["seconds"] and (part["hold"] or part["wander"]):  # he did not say how long
            only_walks = {*part["hold"]} & {"walk", "back", "left", "right", "sprint"} and not part["wander"]
            part["seconds"] = 2.5 if only_walks else FOREVER if part is last and part is parts[-1] else 1.5
    return parts, is_sure


def is_stop(text: str) -> bool:
    return bool(STOPS.search(text)) and len(text.split()) < 7 and not parse(text)


def key_for(act: str, known: dict[str, str], title: str) -> str:
    """Which key does it: as the settings of this game say, else as in most games."""
    if act.startswith("key "):
        return act[4:]
    found = next((key for what, key in known.items() if re.search(NAMED[act], what)), "")
    usual = {"sneak": "shift", "sprint": "ctrl"} if re.search(r"(?i)minecraft|lunar client|badlion", title) else {}
    return found or usual.get(act) or DEFAULT[act]


def follow(player, parts: list[dict]) -> tuple[str, bool]:
    """Do one part after the other. player: the one of quests.py. He raises Ended when the user says stop or leaves the game."""
    for part in parts:
        if part["goal"]:
            result = player.run(part["goal"], "", False)
            if not result[0].startswith("Erledigt"):
                return result
            player.hands.grab()
            continue
        control(player, part)
    return "Erledigt, Sir.", False


def control(player, part: dict) -> None:
    hands = player.hands

    def name(act: str) -> str:
        key = key_for(act, player.memory.keys, player.hands.front())
        return key if key in hands.keys else DEFAULT.get(act, "") if DEFAULT.get(act) in hands.keys else ""

    for look in part["look"]:
        way, _, much = look.partition(" ")
        gain = (player.memory.steer or {}).get("gain")
        if way in {"down", "up"}:
            amount = {"much": 4.0, "little": 0.25}.get(much, 1.2)  # 1 is 600 points of the mouse. The game stops at the floor by itself
        else:
            amount = (1571 if way == "around" else 785) * (0.3 if much == "little" else 1) / gain if gain else 2.0 if way == "around" else 1.0
        for _ in range(12):  # in small pieces: some games ignore one large jump
            hands.steer({f"turn{'right' if way == 'around' else way}": amount / 12})
            player.rest(0.015)
    held = {key: FOREVER for act in part["hold"] if (key := name(act))}
    if "sprint" in part["hold"]:
        held[name("walk")] = FOREVER
    for act in part["tap"]:
        if key := name(act):
            hands.steer({**held, key: 0.08})
            player.rest(0.12)
            hands.steer(held)
            player.rest(0.08)
    again = [key for act in part["again"] if (key := name(act))]
    if not part["seconds"]:
        return
    print(f"moves: hold {[*held]}, again {again}, wander {part['wander']}, {part['seconds']:.0f} s")
    end, near, still = time.monotonic() + part["seconds"], 0.0, 0
    if held and not part["wander"]:
        hands.steer(held)
    while (now := time.monotonic()) < end:
        if part["wander"] and now >= near:
            near = now + 0.7
            hands.glance()
            still = still + 1 if hands.movement() < 0.04 else 0
            turn = {random.choice(["turnleft", "turnright"]): random.uniform(0.4, 1.1)} if still > 1 else {random.choice(["turnleft", "turnright"]): random.uniform(0.05, 0.25)} if random.random() < 0.25 else {}
            hands.steer({**held, name("walk"): 1.5, **turn, **({name("jump"): 0.1} if still else {})})  # against a wall: over it or away from it
        for key in again:
            hands.steer({**held, **({name("walk"): 1.5} if part["wander"] else {}), key: 0.08})
        player.rest(min(0.25, max(0.01, end - now)))
    hands.steer({})
