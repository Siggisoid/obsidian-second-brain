# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Other AIs: which one thinks for Jarvis, what it is called, how it looks, and how it is asked.

Everything that speaks the OpenAI format works. OpenJarvis asks start.py under /mind, as if
it were a model server on this computer, and start.py hands the question on from here. So
the keys stay in connect.json and no other program sees them.
"""

import json
import re
import sys
import urllib.error
import urllib.request
from ipaddress import ip_address
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from session_archive import redact  # noqa: E402

MODEL = "the-other-mind"  # the name OpenJarvis knows, whichever AI is meant
OWN, CLAUDE = "own", "claude"  # the model on this computer, and Claude Code for the big jobs
GOLD, FIRE, ICE = "#ffd993", "#ff6a2e", "#63d2ff"
NAMES = {OWN: "Jarvis", CLAUDE: "Claude"}
# name, address, the models to take (the newest that fits the first pattern), what else to send for quick answers
KNOWN = {
    "chatgpt": ("ChatGPT", "https://api.openai.com/v1", [r"gpt-[\d.]+-mini", r"gpt-[\d.]+"], {}),
    "gemini": ("Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", [r"gemini-flash-latest", r"gemini-[\d.]+-flash"], {"reasoning_effort": "low"}),
    "anthropic": ("Claude", "https://api.anthropic.com/v1", [r"claude-sonnet-[\d-]+"], {}),
    "mistral": ("Mistral", "https://api.mistral.ai/v1", [r"mistral-medium-latest", r"mistral-large-latest"], {}),
    "deepseek": ("DeepSeek", "https://api.deepseek.com/v1", [r"deepseek-chat", r"deepseek-v[\d.]+-flash"], {}),
    "grok": ("Grok", "https://api.x.ai/v1", [r"grok-[\d.-]+-fast-non-reasoning", r"grok-[\d.-]+"], {}),
    "openrouter": ("OpenRouter", "https://openrouter.ai/api/v1", [r"openrouter/auto"], {}),
}
HEARD = {  # the speech recognition writes them by ear
    "chatgpt": r"(?:chat|tsch[äa]tt?|jet) ?(?:g ?p ?t|gbt|gpd)|gpt|open ?ai", "gemini": r"[gj]emini|d?schemini", CLAUDE: r"claude?|cloude?|klaude?|klode?|clode?",
    "mistral": r"mistrale?", "deepseek": r"deep ?s[ei]+[ck]k?|diep ?s[ie]+k", "grok": r"gr[oa]c?[kq]|krock?", "openrouter": r"open ?(?:router|ruter)",
    OWN: r"jarvis|(?:dein\w*|jarvis|die|der|das) eigene\w*(?: ki| gehirn| modell| kopf)?|(?:die |der |das )?lokale\w*(?: ki| modell)?|dich selbst|dir selbst|dich|(?:die )?normale(?: ki)?|qwen|ollama",
}
COLOURS = {"rot": "#ff4a2e", "orange": FIRE, "gelb": "#ffe14a", "grün": "#4dff88", "türkis": "#3dffe0", "blau": ICE, "lila": "#b07bff", "violett": "#b07bff",
           "pink": "#ff6ad5", "rosa": "#ff9ade", "weiß": "#ffffff", "silber": "#dfe8f2", "gold": GOLD, "golden": GOLD}
SWITCH = re.compile(r"(?:umge)?(?:wechs|switch|schalt|stell)\w*|umschalten|umstellen|nimm|nehmen|be?nutz\w*|verwend\w*|zurück|aktivier\w*|übernimmt|übernehmen")
SMALL = set("jarvis sir hey bitte ok okay und jetzt dann kannst könntest du dich mal nee nein doch komm so also ach ich will möchte dass wieder lieber einfach um rüber auf zu zur zum "
            "in an ein die den das der mit von mir ki kis modell gehirn modus ab sofort soll sollst sag wir uns".split())
RENAME = [re.compile(p, re.I) for p in (r"(?:nenne?|benenne?) (?P<who>.+?) (?:jetzt |bitte |ab jetzt |mal )*(?:in |um in |um zu )?(?P<name>[\w-]+)(?: um)?",
                                        r"(?P<who>.+?) soll (?:ab )?(?:jetzt |sofort )?(?P<name>[\w-]+) heißen",
                                        r"gib (?P<who>.+?) den namen (?P<name>[\w-]+)")]


def norm(text: str) -> str:
    return " ".join(re.sub(r"[^\w ]", " ", text.lower()).split())


def bright(colour: str) -> str:
    """The colour at full light: the core has to glow, whatever was picked."""
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", colour):
        raise ValueError("Das ist keine Farbe.")
    parts = [int(colour[i:i + 2], 16) for i in (1, 3, 5)]
    most = max(parts)
    return "#" + "".join(f"{round(p * 255 / most):02x}" for p in parts) if most > 24 else "#ffffff"


def known(data: dict) -> dict[str, dict]:
    """Every AI the user can switch to, with its name and its look."""
    ids = [OWN, *([CLAUDE] if data.get("claude") else []), *data.get("minds", {})]
    looks, out = data.get("looks", {}), {}
    for key in ids:
        mind = data.get("minds", {}).get(key, {})
        colour = GOLD if key == OWN else ICE if key in {CLAUDE, "anthropic"} else FIRE
        out[key] = {"name": NAMES.get(key) or mind["name"], "color": colour, "hud": True, "model": mind.get("model", ""), **looks.get(key, {})}
    return out


def active(data: dict) -> str:
    chosen = data.get("mind")
    if chosen in known(data):
        return chosen
    return CLAUDE if data.get("claude") else OWN


def find(words: str, data: dict) -> str | None:
    """The AI that is called so, connected or not."""
    names = {norm(mind["name"]): key for key, mind in known(data).items() if key != OWN or mind["name"] != NAMES[OWN]}
    if words in names:
        return names[words]
    key = next((k for k, heard in HEARD.items() if re.fullmatch(heard, words)), None)
    return "anthropic" if key == CLAUDE and "anthropic" in data.get("minds", {}) else key


def wish(text: str, data: dict) -> tuple[str, str, str] | None:
    """What the user wants from the AIs: ("use", id, ""), ("name", id, "Friday"), ("color", id, "#..."), ("list", "", "") or None."""
    said = norm(text)
    said = re.sub(r"^(?:(?:hey|ok|okay|bitte|jarvis|und|ach|also|so) )+(?=\w+ \w)", "", said)
    if len(said.split()) > 12:
        return None
    if re.search(r"\b(?:welche[srn]?|was für (?:eine?|ein)) (?:\w+ )?(?:kis?|gehirn|sprachmodell)\b", said) and re.search(r"\b(?:du|dir|gerade|verbunden|läuft|aktiv|gibt|haben|wir)\b", said):
        return "list", "", ""
    if re.search(rf"\b(?:{SWITCH.pattern})\b", said):
        if re.search(r"\b(?:andere|anderen|nächste|nächsten) (?:ki|gehirn|modell)\b|\bki (?:wechseln|umschalten)$|^(?:wechs\w+|switche?) (?:mal |bitte )*(?:die|deine) ki$", said):
            ids = list(known(data))
            return ("use", ids[(ids.index(active(data)) + 1) % len(ids)], "") if len(ids) > 1 else ("list", "", "")
        words = [w for w in said.split() if not SWITCH.fullmatch(w)]
        while words:
            for cut in range(len(words) + 1):  # small words may stand around the name
                key = find(" ".join(words[cut:]), data) if all(w in SMALL for w in words[:cut]) else None
                if key:
                    return "use", key, ""
            if words[-1] not in SMALL:
                break
            words.pop()
    if (colour := next((c for c in COLOURS if re.search(rf"\b{c}\w{{0,2}}\b", said)), None)) and re.match(r"(?:mach|färb|änder|stell|zeig|werd|\w+ soll)\w*\b", said):
        who = re.sub(rf"\b{colour}\w{{0,2}}\b.*", "", re.sub(r"^\w+ ", "", said)) if not re.match(r"\w+ soll", said) else said.split()[0]
        who = re.sub(r"\b(?:die|deine|dein|den|das|farbe|aussehen|stil|style|design|von|auf|zu|in|mal|bitte|jetzt|ganz|komplett|soll|werden|sein)\b", "", who)
        who = " ".join(who.split())
        key = active(data) if who in {"", "dich", "du", "dir", "um"} else find(who, data)
        if key in known(data) and (who or re.search(r"\bdeine?\b|\bwerd", said)):
            return "color", key, COLOURS[colour]
    for pattern in RENAME:
        if (hit := pattern.fullmatch(said)) and hit["name"] not in SMALL:
            key = active(data) if hit["who"] in {"dich", "du"} else find(hit["who"], data)
            if key in known(data):
                name = next(w for w in re.findall(r"[\w-]+", text)[::-1] if norm(w) == hit["name"])
                return "name", key, name[:1].upper() + name[1:]
    return None


def newest(ids: list[str], patterns: list[str]) -> str | None:
    """The highest version that fits the first pattern. Dates in a name are no versions."""
    for pattern in patterns:
        if fits := [i for i in ids if re.fullmatch(pattern, i)]:
            return max(fits, key=lambda i: [int(n) for n in re.findall(r"\d+", i) if int(n) < 1000])
    return None


def is_near(host: str) -> bool:
    try:
        return ip_address(host).is_private
    except ValueError:
        return host == "localhost" or host.endswith(".local")


def call(mind: dict, path: str, data: dict | None = None, timeout: int = 60) -> dict:
    request = urllib.request.Request(f"{mind['url']}/{path}", data and json.dumps(data).encode(), {"Content-Type": "application/json", "User-Agent": "jarvis"})
    if mind["key"]:
        request.add_unredirected_header("Authorization", f"Bearer {mind['key']}")  # never on to another server
        if "anthropic" in mind["url"]:
            request.add_unredirected_header("x-api-key", mind["key"])
            request.add_unredirected_header("anthropic-version", "2023-06-01")
    with urllib.request.urlopen(request, timeout=timeout) as res:
        return json.load(res)


def reason(exc: Exception) -> tuple[str, bool]:
    """Why an AI does not answer, in words for the user, and whether it stays so until the user does something."""
    if not isinstance(exc, urllib.error.HTTPError):
        return "ist gerade nicht zu erreichen", False
    text = exc.read(4000).decode("utf-8", "replace") if exc.fp else ""
    if exc.code in {401, 403} or exc.code == 400 and re.search(r"api.?key", text, re.I):
        return "nimmt den Schlüssel nicht an", True
    if exc.code == 402 or re.search(r"insufficient|billing|credit balance", text, re.I):
        return "hat kein Guthaben mehr", True
    if exc.code == 404:
        return "kennt das eingestellte Modell nicht mehr", True
    if exc.code in {413, 429}:
        return "hat für den Moment ihr Limit erreicht", False
    return f"meldet einen Fehler ({exc.code})", False


def connect(given: dict) -> tuple[str, dict]:
    """A new AI from the form, tried out: it has to answer and to use tools."""
    kind, key = str(given.get("kind", "")), str(given.get("key", "")).strip()
    called = " ".join(str(given.get("name", "")).split())[:30]
    if kind in KNOWN:
        name, url, patterns, _ = KNOWN[kind]
        if not key:
            raise ValueError("Der Schlüssel fehlt.")
    else:
        name, url, patterns = called, re.sub(r"/chat/completions$", "", str(given.get("url", "")).strip().rstrip("/")), [r"(?!.*embed).+"]
        where = urlsplit(url)
        if not re.search(r"\w", name) or not where.hostname:
            raise ValueError("Name und Adresse fehlen. Die Adresse sieht aus wie http://localhost:1234/v1")
        if where.scheme != "https" and not (where.scheme == "http" and is_near(where.hostname)):
            raise ValueError("Die Adresse muss mit https:// anfangen. Nur im eigenen Netz geht http://")
        kind = norm(name)
        if kind in {*NAMES, *KNOWN}:
            raise ValueError("Diesen Namen gibt es schon. Nimm einen anderen.")
    mind = {"name": name, "url": url, "key": key, "model": str(given.get("model", "")).strip()}
    try:
        if not mind["model"]:
            mind["model"] = newest([m["id"].removeprefix("models/") for m in call(mind, "models")["data"]], patterns) or ""
            if not mind["model"]:
                raise ValueError(f"{name} hat kein passendes Modell genannt. Trag den Namen des Modells ein.")
        tool = {"type": "function", "function": {"name": "ready", "description": "Say that you are ready.", "parameters": {"type": "object", "properties": {}}}}
        said = call(mind, "chat/completions", {"model": mind["model"], "messages": [{"role": "user", "content": "Call the tool ready now."}], "tools": [tool]})
        if not said["choices"][0]["message"].get("tool_calls"):
            raise ValueError(f"{mind['model']} kann keine Werkzeuge benutzen und deshalb den PC nicht steuern. Nimm ein anderes Modell.")
    except OSError as exc:
        raise ValueError(f"{name} {reason(exc)[0]}.") from exc
    except (KeyError, IndexError, TypeError, json.JSONDecodeError) as exc:
        raise ValueError(f"{name} antwortet nicht so, wie es sein soll. Stimmt die Adresse?") from exc
    return kind, {**mind, **({"called": called} if called and called != name else {})}


kept: dict[str, dict] = {}  # answers as they came: some AIs want their own notes back with the next question


def as_openai(messages: list[dict], is_google: bool = False) -> list[dict]:
    """A talk of OpenJarvis or make.py, in the strict form the others want: every tool call directly followed by its answer."""
    out, waiting, later = [], [], []
    for i, message in enumerate(messages):
        text = redact(message.get("content") or "")[0]
        if message["role"] == "tool":
            key = message.get("tool_call_id")
            key = key if key in waiting else waiting[0] if waiting else None
            if key is None:
                out.append({"role": "user", "content": f"[Result of a tool]\n{text}"})
                continue
            waiting.remove(key)
            out.append({"role": "tool", "tool_call_id": key, "content": text or "ok"})
            if not waiting:
                out, later = out + later, []
            continue
        if message["role"] == "assistant" and waiting:  # that call was never answered
            out += [{"role": "tool", "tool_call_id": key, "content": "No answer."} for key in waiting] + later
            waiting, later = [], []
        if calls := message.get("tool_calls"):
            ids = [c.get("id") or f"call_{i}_{n}" for n, c in enumerate(calls)]
            waiting = list(ids)
            if ids[0] in kept:
                out.append(kept[ids[0]])
                continue
            made = []
            for key, one in zip(ids, calls, strict=True):
                args = one["function"]["arguments"]
                made.append({"id": key, "type": "function", "function": {"name": one["function"]["name"], "arguments": args if isinstance(args, str) else json.dumps(args)}})
                if is_google:  # it insists on a signature, this word stands for "not from you"
                    made[-1]["extra_content"] = {"google": {"thought_signature": "skip_thought_signature_validator"}}
            out.append({"role": "assistant", "content": text or None, "tool_calls": made})
            continue
        new = {"role": message["role"], "content": text}
        if pictures := message.get("images"):
            new["content"] = [{"type": "text", "text": text}, *({"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{p}"}} for p in pictures)]
        (later if waiting else out).append(new)
    return out + [{"role": "tool", "tool_call_id": key, "content": "No answer."} for key in waiting] + later


def as_ollama(message: dict) -> dict:
    """An answer or a message of the others for Ollama, whose arguments are no text."""
    calls = []
    for one in message.get("tool_calls") or []:
        args = one["function"]["arguments"] or "{}"
        try:
            args = json.loads(args) if isinstance(args, str) else args
        except ValueError:
            args = {}
        calls.append({**({"id": one["id"]} if one.get("id") else {}), "function": {"name": one["function"]["name"], "arguments": args if isinstance(args, dict) else {}}})
    return {"role": message["role"], "content": message.get("content") or "", **({"tool_calls": calls} if calls else {}),
            **({"tool_name": message["name"]} if message["role"] == "tool" and message.get("name") else {})}


def ask(key: str, mind: dict, request: dict, quick: bool = True) -> dict:
    """The answer of another AI, in the OpenAI format."""
    # No temperature and no limit: several models refuse a question that comes with one.
    given = {"model": mind["model"], "messages": as_openai(request["messages"], key == "gemini"), **({"tools": request["tools"]} if request.get("tools") else {}),
             **(KNOWN[key][3] if quick and key in KNOWN else {})}
    answer = call(mind, "chat/completions", given, 60 if quick else 600)
    message = answer["choices"][0]["message"]
    if calls := message.get("tool_calls"):
        kept[calls[0]["id"]] = message
        while len(kept) > 300:
            del kept[next(iter(kept))]
    return answer
