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
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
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
    "groq": ("Groq", "https://api.groq.com/openai/v1", [r"openai/gpt-oss-120b", r"llama-[\d.]+-70b-versatile"], {}),
    "openrouter": ("OpenRouter", "https://openrouter.ai/api/v1", [r"openrouter/auto"], {}),
    # Its own system prompt would talk over Jarvis' character.
    "venice": ("Venice", "https://api.venice.ai/api/v1", [r"deepseek-v4-1-flash-1214-unrestricted", r"deepseek-v[\d-]+-flash[\w-]*"], {"venice_parameters": {"include_venice_system_prompt": False, "disable_thinking": True}}),
}
# How the keys of each provider begin, the special ones first.
KEYS = {"anthropic": r"sk-ant-[\w-]{20,}", "openrouter": r"sk-or-[\w-]{20,}", "gemini": r"(?:AIza|AQ\.)[\w.-]{20,}", "grok": r"xai-\w{20,}", "groq": r"gsk_\w{20,}",
        "deepseek": r"sk-[0-9a-f]{32}", "chatgpt": r"sk-[\w-]{30,}"}
CHATS = {"chatgpt.com": "ChatGPT", "chat.openai.com": "ChatGPT", "gemini.google.com": "Gemini", "claude.ai": "Claude", "chat.mistral.ai": "Mistral", "chat.deepseek.com": "DeepSeek",
         "grok.com": "Grok", "copilot.microsoft.com": "Copilot", "character.ai": "Character.AI", "poe.com": "Poe", "www.perplexity.ai": "Perplexity"}
# Programs that run an AI on the own computer, by their port.
NEAR = {1234: "LM Studio", 1337: "Jan", 4891: "GPT4All", 5000: "Text Generation WebUI", 5001: "KoboldCpp", 8080: "llama.cpp", 11434: "Ollama"}
HEARD = {  # the speech recognition writes them by ear
    "chatgpt": r"(?:chat|tsch[äa]tt?|jet) ?(?:g ?p ?t|gbt|gpd)|gpt|open ?ai", "gemini": r"[gj]emini|d?schemini", CLAUDE: r"claude?|cloude?|klaude?|klode?|clode?",
    "mistral": r"mistrale?", "deepseek": r"deep ?s[ei]+[ck]k?|diep ?s[ie]+k", "grok": r"gr[oa]c?[kq]|krock?", "openrouter": r"open ?(?:router|ruter)", "venice": r"[vw]en[ie]+[cszß]+e?|venedig",
    OWN: r"jarvis|(?:dein\w*|jarvis|die|der|das) eigene\w*(?: ki| gehirn| modell| kopf)?|(?:die |der |das )?lokale\w*(?: ki| modell)?|dich selbst|dir selbst|dich|(?:die )?normale(?: ki)?|qwen|ollama",
}
COLOURS = {"hellblau": "#9fd8ff", "dunkelblau": "#3d6bff", "königsblau": "#3d6bff", "hellgrün": "#a6ff8a", "mintgrün": "#8affc9", "mint": "#8affc9", "neongrün": "#39ff14", "hellrot": "#ff7a66", "dunkelrot": "#ff1f3d",
           "magenta": "#ff3de8", "cyan": "#3df2ff", "bernstein": "#ffb52e", "rot": "#ff4a2e", "orange": FIRE, "gelb": "#ffe14a", "grün": "#4dff88", "türkis": "#3dffe0", "blau": ICE, "lila": "#b07bff", "violett": "#b07bff",
           "pink": "#ff6ad5", "rosa": "#ff9ade", "weiß": "#ffffff", "silber": "#dfe8f2", "gold": GOLD, "golden": GOLD}
SWITCH = re.compile(r"(?:umge)?(?:wechs|switch|schalt|stell)\w*|umschalten|umstellen|nimm|nehmen|be?nutz\w*|verwend\w*|zurück|aktivier\w*|übernimmt|übernehmen")
SMALL = set("jarvis sir hey bitte ok okay und jetzt dann kannst könntest du dich mal nee nein doch komm so also ach ich will möchte dass wieder lieber einfach um rüber auf zu zur zum "
            "in an ein die den das der mit von mir ki kis modell gehirn modus ab sofort soll sollst sag wir uns".split())
RENAME = [re.compile(p, re.I) for p in (r"(?:nenne?|benenne?) (?P<who>.+?) (?:jetzt |bitte |ab jetzt |mal )*(?:in |um in |um zu )?(?P<name>[\w-]+)(?: um)?",
                                        r"(?P<who>.+?) soll (?:ab )?(?:jetzt |sofort )?(?P<name>[\w-]+) heißen",
                                        r"gib (?P<who>.+?) den namen (?P<name>[\w-]+)")]


def usual(key: str) -> str:
    return GOLD if key == OWN else ICE if key in {CLAUDE, "anthropic"} else FIRE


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
        out[key] = {"name": NAMES.get(key) or mind["name"], "color": usual(key), "hud": True, "model": mind.get("model", ""), **looks.get(key, {})}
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
    if re.fullmatch(r"(?:mein\w* )?eigene\w* (?:ki|modell)|mein\w* (?:ki|modell)", words):
        return next((k for k in reversed(data.get("minds", {})) if k not in KNOWN), OWN)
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
    if re.fullmatch(r"(?:(?:mach\w*|nimm|zeig\w*|zurück zu[rm]?|wieder|bitte|jetzt|die|der|deine|in) )*(?:normale|alte|ursprüngliche|eigentliche)[rn]? farbe(?: wieder| zurück| an)*", said):
        return "color", active(data), usual(active(data))
    if re.fullmatch(r"(?:(?:mach\w*|nimm|zeig\w*|ich will|bitte|jetzt|mal|dir|eine) )*(?:andere|neue|nächste) farbe(?: bitte| an)*|(?:wechsle?|änder\w*) (?:mal |bitte )*(?:die |deine )?farbe", said):
        shades = list(dict.fromkeys(COLOURS.values()))
        now = known(data)[active(data)]["color"]
        return "color", active(data), shades[(shades.index(now) + 1) % len(shades) if now in shades else 0]
    if hit := re.fullmatch(r"(?:(?:und|jetzt|bitte|die|deine|farbe|kugel|in|leuchte|leucht|nimm|mach|mache|färbe?|soll) )+(\w+?)(?:e[rsn]?)?(?: bitte| jetzt| sein| werden| leuchten| haben)*", said):
        if hit[1] in COLOURS:
            return "color", active(data), COLOURS[hit[1]]
    if (colour := next((c for c in COLOURS if re.search(rf"\b{c}\w{{0,2}}\b", said)), None)) and re.match(r"(?:mach|färb|änder|stell|zeig|werd|\w+ soll)\w*\b", said):
        who = re.sub(rf"\b{colour}\w{{0,2}}\b.*", "", re.sub(r"^\w+ ", "", said)) if not re.match(r"\w+ soll", said) else said.split()[0]
        who = re.sub(r"\b(?:die|deine|dein|den|das|farbe|aussehen|stil|style|design|von|auf|zu|in|kugel|leuchten|mal|bitte|jetzt|ganz|komplett|soll|werden|sein)\b", "", who)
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
        return not ip_address(host).is_global  # Tailscale's addresses count as near, too
    except ValueError:
        return "." not in host.strip(".") and bool(host) or host.endswith((".local", ".fritz.box", ".ts.net"))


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
    if isinstance(exc, TimeoutError):
        return "braucht zu lange für eine Antwort", False
    if not isinstance(exc, urllib.error.HTTPError):
        return "ist gerade nicht zu erreichen", False
    text = exc.read(4000).decode("utf-8", "replace") if exc.fp else ""
    if exc.code in {401, 403} or exc.code == 400 and re.search(r"api.?key", text, re.I):
        return "nimmt den Schlüssel nicht an", True
    if exc.code == 402 or re.search(r"insufficient|billing|credit balance", text, re.I):
        return "hat kein Guthaben mehr", True
    if exc.code == 404:
        return "kennt das eingestellte Modell nicht mehr", True
    if re.search(r"system memory|out of memory|unable to allocate", text, re.I):
        return "passt gerade nicht in den Speicher, schließ andere Programme und versuch es noch einmal", False
    if exc.code in {413, 429}:
        return "hat für den Moment ihr Limit erreicht", False
    return f"meldet einen Fehler ({exc.code})", False


def try_out(mind: dict, patterns: list[str], is_own: bool) -> None:
    """It has to answer and to use tools. The user's own AI may do without a list of its models and without a slot for tools."""
    if not mind["model"]:
        try:
            ids = [m["id"].removeprefix("models/") for m in call(mind, "models", timeout=120)["data"]]
        except (urllib.error.HTTPError, KeyError, TypeError, ValueError) as exc:
            if not is_own or getattr(exc, "code", 0) in {401, 403}:
                raise
            ids = []
        mind["model"] = newest(ids, patterns) or ("default" if is_own else "")
        if not mind["model"]:
            raise ValueError(f"{mind['name']} hat kein passendes Modell genannt. Trag den Namen des Modells ein.")
    tool = {"type": "function", "function": {"name": "ready", "description": "Say that you are ready.", "parameters": {"type": "object", "properties": {}}}}
    question = {"model": mind["model"], "messages": [{"role": "user", "content": "Call the tool ready now."}], "tools": [tool]}
    try:
        # Ollama by its own door: with the context of the talks, or it would load a large model twice, and with time for loading.
        if (ask("", mind, question, quick=False) if ":11434/" in mind["url"] else call(mind, "chat/completions", question, 120))["choices"][0]["message"].get("tool_calls"):
            return
    except urllib.error.HTTPError as exc:
        if not is_own or exc.code in {401, 402, 403, 429}:
            raise
    if not is_own:
        raise ValueError(f"{mind['model']} kann keine Werkzeuge benutzen und deshalb den PC nicht steuern. Nimm ein anderes Modell.")
    mind["plain"] = True
    mind["only_talks"] = not ask("", mind, question, quick=False)["choices"][0]["message"].get("tool_calls")


def read(text: str) -> dict:
    """What somebody pasted: a key, an address, both, or a whole example with curl or Python."""
    text, found = text.strip(), {}
    if model := re.search(r"""\bmodel(?:l|_name|_id)?["']?\s*[:=]\s*["']?([\w./:@-]+)""", text, re.I):
        found["model"] = model[1]
        text = text.replace(model[0], " ")
    if url := re.search(r"https?://[^\s\"'<>\\,]+", text) or re.search(r"(?<![\w@.-])(?:localhost|\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9-]+(?:\.[a-z0-9-]+)+)(?::\d{2,5})?(?:/[\w./-]*)?(?![\w-])", text, re.I):
        found["url"] = url[0].rstrip(".;)")
        text = text.replace(url[0], " ")
    for kind, pattern in KEYS.items():
        if key := re.search(rf"(?<![\w-]){pattern}(?![\w-])", text):
            found.update(kind=kind, key=key[0])
            break
    else:
        key = re.search(r"""(?:bearer|api[_ -]?key|schlüssel|token|key)["']?\s*[:= ]\s*["']?([\w.+/=-]{6,})""", text, re.I) or re.search(r"(?<![\w-])([\w.+/=-]{16,})(?![\w-])", text)
        if key and not re.match(r"your|dein|mein|api|x{4}", key[1], re.I):  # an example still has a word there instead of the key
            found["key"] = key[1]
    if "url" in found:
        host = urlsplit(found["url"] if "://" in found["url"] else f"//{found['url']}").hostname or ""
        if host in CHATS:
            raise ValueError(f"Das ist die Seite, auf der du mit {CHATS[host]} schreibst. Jarvis braucht stattdessen einen API-Schlüssel. Tipp unten auf den Anbieter, dort holst du ihn.")
        found["kind"] = next((kind for kind, known in KNOWN.items() if urlsplit(known[1]).hostname == host), "")
    return found


def near(but: str = "") -> list[dict]:
    """The AIs that run on this computer right now. but: the model that is Jarvis' own."""
    def look(port: int) -> list[dict]:
        place = f"http://127.0.0.1:{port}"
        try:
            with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"{place}/{'api/tags' if port == 11434 else 'v1/models'}", timeout=1.5) as res:
                listed = json.load(res)
            models = {m["name"]: m.get("size", 0) for m in listed["models"]} if port == 11434 else {m["id"]: 0 for m in listed["data"]}
        except (OSError, KeyError, TypeError, ValueError):
            return []
        return [{"name": NEAR[port], "url": f"{place}/v1", "model": m, "size": size} for m, size in models.items() if m != but and "embed" not in m][:8]

    with ThreadPoolExecutor(len(NEAR)) as pool:
        return [one for found in pool.map(look, NEAR) for one in found]


def connect(given: dict) -> tuple[str, dict]:
    """A new AI from the form, tried out."""
    if text := str(given.get("text", "")):
        given = {**read(text), **{key: value for key, value in given.items() if value}}
        if not given.get("url") and not given.get("kind"):
            raise ValueError("Ich erkenne nicht, zu wem dieser Schlüssel gehört. Tipp unten den Anbieter an, oder füge die Adresse deiner KI dazu ein." if given.get("key")
                             else "Darin finde ich weder einen Schlüssel noch eine Adresse.")
    kind, key = str(given.get("kind", "")), str(given.get("key", "")).strip()
    called, is_own = " ".join(str(given.get("name", "")).split())[:30], kind not in KNOWN
    if not is_own:
        name, url, patterns, _ = KNOWN[kind]
        urls = [url]
        if not key:
            raise ValueError(f"Der Schlüssel fehlt. Hol dir einen bei {name} und füg ihn hier dazu ein, im Beispiel steht nur ein Platzhalter.")
    else:
        name, patterns = called or "Meine KI", [r"(?!.*embed).+"]
        url = re.sub(r"/(?:(?:chat/)?completions|models)$", "", str(given.get("url", "")).strip().rstrip("/"))
        if "://" not in url:
            url = f"{'http' if is_near(urlsplit(f'//{url}').hostname or '') else 'https'}://{url}"
        where = urlsplit(url)
        if not re.search(r"\w", name) or not where.hostname:
            raise ValueError("Die Adresse fehlt. Sie sieht aus wie https://meine-ki.de/v1 oder http://localhost:1234/v1")
        if where.scheme != "https" and not (where.scheme == "http" and is_near(where.hostname)):
            raise ValueError("Die Adresse muss mit https:// anfangen, sonst kann jeder unterwegs den Schlüssel lesen. Nur im eigenen Netz geht http://")
        kind = norm(name)
        if kind in {*NAMES, *KNOWN}:
            raise ValueError("Diesen Namen gibt es schon. Nimm einen anderen.")
        urls = [url] if re.search(r"/v\d", where.path) else [f"{url}/v1", url]
    for url in urls:
        mind = {"name": name, "url": url, "key": key, "model": str(given.get("model", "")).strip()}
        try:
            try_out(mind, patterns, is_own or kind == "venice")  # many models there have no slot for tools
            return kind, {**mind, **({"called": called} if called and called != name else {})}
        except (KeyError, IndexError, TypeError, AttributeError, json.JSONDecodeError):
            problem = "antwortet, aber nicht wie eine KI für Programme. Die Adresse gehört wohl zu einer Webseite. Frag den Anbieter oder wer sie gebaut hat nach der Adresse der API im Format von OpenAI, sie endet meist auf /v1"
        except OSError as exc:
            problem = reason(exc)[0]
            if is_own and getattr(exc, "code", 0) in {400, 404, 405, 422}:
                problem = f"nimmt die Frage nicht an ({exc.code}). Prüf die Adresse und trag den genauen Namen des Modells ein"
            elif is_own and not hasattr(exc, "code") and not isinstance(exc, TimeoutError):
                problem = "ist nicht zu erreichen. Prüf die Adresse, und ob sie gerade läuft"
            if getattr(exc, "code", 0) in {401, 402, 403, 429}:
                break
    raise ValueError(f"{name} {problem}.")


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


def in_words(messages: list[dict], tools: list[dict]) -> list[dict]:
    """The same talk for an AI without a slot for tools: they are described to it, and it writes down which one it wants."""
    rules = "\n".join([
        'You can use the tools below. To use one, answer with nothing but this JSON: {"tool": "its name", "arguments": {}}',
        "You then get its result and go on. Never say that something is done before a tool did it. If no tool is needed, just answer.",
        *(json.dumps(t["function"], ensure_ascii=False) for t in tools)])
    if tools:
        first = 1 if messages and messages[0]["role"] == "system" else 0
        messages = [*messages[:first], {"role": "system", "content": rules}, *messages[first:]]
    out = []
    for message in messages:
        role, text = message["role"], message["content"] or ""
        for one in message.get("tool_calls") or []:
            text += f'{chr(10) if text else ""}{{"tool": {json.dumps(one["function"]["name"])}, "arguments": {one["function"]["arguments"] or "{}"}}}'
        if role == "tool":
            role, text = "user", f"[Result of the tool]\n{text}"
        elif role == "system" and out and out[-1]["role"] != "system":
            role = "user"  # many allow it at the start only
        if out and out[-1]["role"] == role and isinstance(text, str) and isinstance(out[-1]["content"], str):
            out[-1]["content"] += f"\n\n{text}"  # and two in a row not at all
        else:
            out.append({"role": role, "content": text})
    return out


def written_call(text: str, tools: list[dict]) -> dict | None:
    names = [t["function"]["name"] for t in tools]
    for hit in re.finditer(r"\{", text):
        try:
            made = json.JSONDecoder().raw_decode(text, hit.start())[0]
        except ValueError:
            continue
        if made.get("tool") in names:
            args = made.get("arguments")
            return {"id": f"said_{time.time_ns()}", "type": "function", "function": {"name": made["tool"], "arguments": json.dumps(args if isinstance(args, dict) else {})}}
    return None


def from_ollama(message: dict) -> dict:
    """An answer of Ollama in the OpenAI format."""
    for i, one in enumerate(message.get("tool_calls") or []):
        one.update(id=one.get("id") or f"own_{time.time_ns()}_{i}", type="function")
        one["function"]["arguments"] = json.dumps(one["function"]["arguments"])
    return {"model": MODEL, "choices": [{"index": 0, "message": message, "finish_reason": "stop"}], "usage": {}}


def ask(key: str, mind: dict, request: dict, quick: bool = True) -> dict:
    """The answer of another AI, in the OpenAI format."""
    # No temperature and no limit: several models refuse a question that comes with one.
    given = {"model": mind["model"], "messages": as_openai(request["messages"], key == "gemini"), **({"tools": request["tools"]} if request.get("tools") else {}),
             **(KNOWN[key][3] if quick and key in KNOWN else {})}
    tools = given.get("tools", [])
    if mind.get("plain"):
        given.pop("tools", None)
        given["messages"] = in_words(given["messages"], tools)
    if ":11434/" in mind["url"]:  # by the other door Ollama forgets the beginning of a long talk
        talk = in_words(as_openai([{**m, "images": None} for m in request["messages"]]), tools) if mind.get("plain") else request["messages"]
        told = [{**as_ollama(m), **({"images": m["images"]} if m.get("images") else {})} for m in talk]
        if mind.get("plain") and request["messages"][-1].get("images"):
            told[-1]["images"] = request["messages"][-1]["images"]
        answer = from_ollama(call({**mind, "url": mind["url"].removesuffix("/v1")}, "api/chat", {"model": mind["model"], "messages": told, "tools": given.get("tools", []), "stream": False,
                                  "think": False, "options": {"num_ctx": 32768}}, 300)["message"])
    else:
        answer = call(mind, "chat/completions", given, 60 if quick else 600)
    message = answer["choices"][0]["message"]
    if isinstance(message.get("content"), str):
        message["content"] = re.sub(r"(?s)^.*?</think>\s*", "", message["content"])  # nobody wants to hear that
    if mind.get("plain") and (one := written_call(message.get("content") or "", tools)):
        message.update(content=None, tool_calls=[one])
    if calls := message.get("tool_calls"):
        kept[calls[0]["id"]] = message
        while len(kept) > 300:
            del kept[next(iter(kept))]
    return answer
