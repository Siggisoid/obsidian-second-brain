# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""What the user can change about Jarvis by saying so: how he behaves, what he calls the user, his voice, and the look of his window.

Rules in the user's own words go along with every question to the language model. The look is a style sheet that the
model writes; look() lets nothing through that could load something, hide a question or make the window unusable.
"""

import re

USUAL = {"voice": "M5", "speed": 1.05}
VOICES = ["M5", "M1", "M2", "M3", "M4", "F1", "F2", "F3", "F4", "F5"]
MOST = 20  # rules
START = r"(?:(?:jarvis|bitte|und|hey|ok|okay|also|merk dir|kannst du|könntest du|du sollst|ich (?:will|möchte),? dass du)[, ]+)*"
NEVER_SIR = re.compile(rf"{START}(?:(?:sag|sage|nenn|nenne) (?:bitte |ab jetzt |mich )*(?:nicht mehr|nie wieder|kein|nicht|nicht immer) (?:immer )?[\"']?sir[\"']?(?: zu mir)?|(?:hör auf|lass das),? (?:mich )?[\"']?sir.*|ohne [\"']?sir[\"']?)", re.I)
CALL = re.compile(rf"{START}(?:nenn|nenne|sprich) mich (?:bitte |ab jetzt |von jetzt an |lieber |wieder |immer )*(?:mit )?[\"']?(?P<name>(?!an\b|zurück|in \d|um \d|morgen|später)[\w .-]{{2,30}}?)[\"']?(?: an)?", re.I)
CALL_ME = re.compile(rf"{START}(?:sag|sage) (?:bitte |ab jetzt |wieder |lieber )*[\"']?(?P<name>[\w-]{{2,20}})[\"']? zu mir", re.I)
VOICE = [(re.compile(rf"{START}(?:{pattern})", re.I), kind, value) for pattern, kind, value in [
    (r"(?:sprich|rede|sprech\w*) (?:bitte |mal |ab jetzt |immer |etwas |ein (?:bisschen|wenig) |viel |noch )*schneller", "speed", 0.15),
    (r"(?:sprich|rede|sprech\w*) (?:bitte |mal |ab jetzt |immer |etwas |ein (?:bisschen|wenig) |viel |noch |nicht so )*(?:langsamer|schnell)", "speed", -0.15),
    (r"(?:sprich|rede) (?:wieder )?(?:normal(?: schnell)?|in normalem tempo)|(?:wieder )?(?:deine )?(?:normale|alte) stimme(?: wieder| zurück)?|(?:nimm|benutz\w*) (?:wieder )?(?:deine )?(?:normale|alte) stimme", "voice", "usual"),
    (r"(?:nimm |benutz\w* |gib dir |sprich mit |rede mit |ich will |wechsel\w* )?(?:mal |zu )?(?:eine[rn]? |deine |der |die )?(?:andere[nr]?|neue[nr]?|nächste[nr]?) stimme|(?:änder\w*|wechsle?) (?:mal |bitte )*(?:deine |die )?stimme", "voice", "next"),
    (r"(?:nimm |benutz\w* |gib dir |sprich mit |rede mit |ich will )?(?:mal )?(?:einer? |die |der )?(?:frauenstimme|weibliche[nr]? stimme)|(?:sprich|rede|kling\w*) (?:mal )?(?:wie|als) (?:eine )?frau", "voice", "F"),
    (r"(?:nimm |benutz\w* |gib dir |sprich mit |rede mit |ich will )?(?:mal )?(?:einer? |die |der )?(?:männerstimme|männliche[nr]? stimme)|(?:sprich|rede|kling\w*) (?:mal )?(?:wie|als) (?:ein )?mann", "voice", "M"),
]]
FROM_NOW = re.compile(r",? ?\b(?:ab (?:jetzt|sofort|heute|nun)|von (?:jetzt|nun) an|in zukunft|zukünftig|künftig|für immer)\b,?", re.I)
BE = re.compile(rf"{START}(?P<rule>(?:sei|werde?) (?:bitte |mal |ein (?:bisschen|wenig) |etwas |viel |nicht (?:so|mehr so|immer so) |weniger |mehr |noch )*(?:witzig|lustig|ernst|höflich|frech|sarkastisch|ironisch|nett|freundlich|streng|locker|förmlich|kurz|direkt|ehrlich|motivierend|geduldig|charmant|cool)\w*"
                r"|(?:antworte?|sprich|rede|erklär\w*|fass\w* dich) (?:mir )?(?:bitte |mal |immer |ein (?:bisschen|wenig) |etwas |viel |nicht so |noch )*(?:kürzer|kurz|länger|lang|ausführlich\w*|knapp\w*|genauer|einfach\w*|auf \w+|(?:nur )?(?:englisch|deutsch|französisch|spanisch|türkisch|italienisch|polnisch|russisch)|wie .{3,60}|mit mehr .{3,40})(?: mit mir)?"
                r"|(?:duze?|sieze?) mich.{0,20}|(?:mach|erzähl) (?:mehr|weniger|keine|nicht so viele) (?:witze|sprüche|scherze).{0,20}|frag (?:mich )?(?:nicht (?:immer|ständig|so oft|mehr)|weniger).{0,40}|sag (?:mir )?(?:immer|nie|nicht immer|nicht mehr) .{3,80})", re.I)
SHOW = re.compile(rf"{START}(?:welche regeln|was (?:habe|hab) ich (?:an dir|bei dir|dir) (?:alles )?(?:geändert|beigebracht|gesagt, wie du).*|zeig\w* (?:mir )?(?:deine|meine|die) regeln).*", re.I)
FORGET = re.compile(rf"{START}(?:vergiss|lösche?|streich\w*) (?:die |deine |diese |meine )?(?:regeln?|letzte regel)\b(?: mit| über| zu| dass)?\s*(?P<which>.*)", re.I)
RESET = re.compile(rf"{START}(?:(?:sei|werde?) (?:wieder )?(?:ganz )?(?:der alte|normal|wie (?:früher|vorher|am anfang))|setz dich (?:komplett |ganz )?zurück|vergiss alle regeln|benimm dich wieder normal)", re.I)
# An order for the computer that happens to begin with "ab jetzt": "Ab jetzt leiser", "Ab sofort den Dunkelmodus".
NOT_A_RULE = re.compile(r"\b(?:musik|lautstärke|ton|video|fenster|browser|spotify|youtube|chrome|dunkelmodus|wecker|timer|erinner\w*|\d+ (?:uhr|minuten|prozent))\b", re.I)


def wish(text: str, now: dict) -> tuple[dict, str] | None:
    """What of the manners changes, and what he says. now: {"rules": [...], "call": "Boss", "voice": "M5", "speed": 1.05}"""
    said, rules = " ".join(text.strip().rstrip(".!? ").split()), list(now.get("rules", []))
    voice, speed = now.get("voice") or USUAL["voice"], now.get("speed") or USUAL["speed"]
    if RESET.fullmatch(said):
        return {"rules": [], "call": None, **USUAL}, "Ganz der Alte, Sir."
    if SHOW.fullmatch(said):
        return {}, " ".join(f"{i}. {rule}." for i, rule in enumerate(rules, 1)) or "Noch keine, Sir. Sagen Sie zum Beispiel: Antworte ab jetzt kürzer."
    if hit := FORGET.fullmatch(said):
        words = set(re.findall(r"\w{4,}", hit["which"].casefold()))
        gone = [r for r in rules if words & set(re.findall(r"\w{4,}", r.casefold()))] if words else rules[-1:]
        return {"rules": [r for r in rules if r not in gone]}, f"Vergessen, Sir: {'. '.join(gone)}." if gone else "So eine Regel habe ich nicht, Sir."
    if NEVER_SIR.fullmatch(said):
        return {"call": ""}, "Verstanden."
    if hit := CALL.fullmatch(said) or CALL_ME.fullmatch(said):
        name = hit["name"].strip().title() if hit["name"].islower() else hit["name"].strip()
        return {"call": None if name == "Sir" else name}, "Sehr wohl, Sir."
    for pattern, kind, value in VOICE:
        if pattern.fullmatch(said):
            if kind == "speed":
                return {"speed": round(min(1.6, max(0.75, speed + value)), 2)}, "Besser so, Sir?"
            if value == "usual":
                return dict(USUAL), "Da bin ich wieder, Sir."
            if value == "next" or voice.startswith(value):
                same = [v for v in VOICES if value == "next" or v.startswith(value)]
                value = same[(same.index(voice) + 1) % len(same)]
            else:
                value = next(v for v in VOICES if v.startswith(value))
            return {"voice": value}, "So klinge ich jetzt, Sir. Gefällt Ihnen das?"
    rule = " ".join(re.sub(rf"^{START}", "", FROM_NOW.sub("", said), flags=re.I).split())
    if (FROM_NOW.search(said) and len(rule.split()) > 1 or BE.fullmatch(said)) and len(rule) < 300 and not NOT_A_RULE.search(rule) and not re.search(r"(?i)^ich\b|\b\w+ ich\b", rule):
        return {"rules": [*(r for r in rules if r != rule), rule][-MOST:]}, "Verstanden, Sir. Daran halte ich mich ab jetzt."
    return None


def hint(now: dict) -> str:
    """What goes along with every question."""
    rules = list(now.get("rules", []))
    call = now.get("call")
    if call == "":
        rules.append('Never call me "Sir"')
    elif call:
        rules.append(f'Call me "{call}" and never "Sir"')
    return "\n\n[This is how I want you to be, always, it counts more than your usual manner: " + "; ".join(rules) + "]" if rules else ""


def address(text: str, call: str | None) -> str:
    """His fixed sentences say "Sir". call: what he says instead, "" for nothing, None for Sir. The window does the same in index.html."""
    if call is None:
        return text
    if call:
        return re.sub(r"\bSir\b", call.replace("\\", ""), text)
    text = re.sub(r"(^|[.!?:] )Sir, (\w)", lambda hit: hit[1] + hit[2].upper(), text)
    return re.sub(r",? Sir\b", "", text)


LOOK = re.compile(r"\b(?:mach\w*|blende?\w*|änder\w*|gestalte?\w*|zeig\w*|versteck\w*|setz\w*|stell\w*|färb\w*|nimm|entfern\w*|rück\w*|schieb\w*|verschieb\w*|vergrößer\w*|verkleiner\w*|hol\w*)\b.*?"
                  r"\b(?:dein\w*|bei dir|(?:in|an) dir)\b.*?\b(?:\w*uhr\w*|datum|\w*schrift\w*|\w*text\w*|\w*hintergrund\w*|\w*knöpfe?\w*|\w*buttons?|\w*menü\w*|\w*symbole?\w*|\w*leiste\w*|\w*feld\w*|\w*anzeigen?|auslastung\w*|\w*oberfläche|\w*interface|\w*design|\w*aussehen|look|\w*ränder?|\w*ecken?|\w*linien?)\b", re.I)
LOOK_BACK = re.compile(rf"{START}(?:(?:mach|stell|zeig|nimm|setz)\w* )?(?:wieder )?(?:dein\w* |das )?(?:normale|alte|ursprüngliche)[srn]? (?:aussehen|design|oberfläche|look|fenster)(?: wieder(?:herstellen)?| zurück| an| her)*", re.I)
SHAPE = {"type": "object", "required": ["css", "said"], "properties": {"css": {"type": "string"}, "said": {"type": "string"}}}
DESIGNER = """You change the look of Jarvis' own window. Write the whole style sheet that lies on top of the usual one. It is a dark page in one accent colour.
What there is:
:root variables --gold (accent), --bg (background), --text, --dim (quiet text), --line (borders); use body for them: body {{ --bg: ...; }}
body: background, font (17px) | #hud time: the clock, #hud p: the date and who thinks, all top left | #load: load of the computer, top right | #boot: the four parts at the start
#answer: what Jarvis says, #you: what the user said, #talk: both | #ask: the row with the input at the bottom, #ask input, #ask button | #top button: the buttons around the core
#note: the panel on the right for lists and pictures, #note h2, #text | #number: his phone number | #core, #stage: the canvas with the glowing core, only filter and opacity work well there
Rules: only plain CSS, no url(), no @import, no comments. Do not move the buttons of #top and do not touch #approve. Everything has to stay readable: light text on dark or dark text on light.
Overlap nothing. To hide something: display: none !important. Write !important wherever the usual style could win. Change only what the user wants and keep what was changed before.
{before}The user wants: {order}
said: one short German sentence with Sie and Sir about what is different now."""


def look(css: str) -> str:
    """The style sheet if it is harmless, else ValueError. A question for the user must never be hidden or changed."""
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S).strip()
    if not css or len(css) > 8000 or css.count("{") != css.count("}") or "{" not in css:
        raise ValueError("no whole style sheet")
    if hit := re.search(r"@import|@font-face|url\s*\(|image-set|src\s*\(|expression|javascript:|behavior|</|<!|\\|#approve|#yes|#no\b|#detail|#what|dialog|pointer-events", css, re.I):
        raise ValueError(f"not allowed: {hit[0]}")
    for selector, block in re.findall(r"([^{}]+)\{([^{}]*)\}", css):
        hides = re.search(r"display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0\d*)?\s*(?:[;!]|$)|(?:font-size|scale|width|height|zoom)\s*:\s*0(?:px|em|rem|%)?\s*(?:[;!]|$)", block, re.I)
        if hides and re.search(r"(?:^|[,\s>])(?:\*|html|body|:root|button|p|div|h2|pre)\s*(?:,|$)", selector.strip(), re.I):
            raise ValueError("that would hide everything")
    return css
