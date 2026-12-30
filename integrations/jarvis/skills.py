# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""What Jarvis teaches himself: decorations and small panels for his window, tools for files, and routines.

A skill is a folder: skill.json says what it is, page.html (decoration, panel) or skill.py (tool) does it. The
workbench builds and tests it, the user sees it and says yes, only then it comes here. A page runs in a closed
frame without network, a tool under guard.py: neither can reach the rest of the computer.
"""

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

SHIPPED = Path(__file__).resolve().parent / "skills"
KINDS = {"decoration": "page.html", "panel": "page.html", "tool": "skill.py"}
PLACES = ("top left", "top right", "bottom left", "bottom right")
ORDER = "[A skill for Jarvis himself]"
RULES = ORDER + """
Build this for Jarvis: {order}
A skill is a folder of files, all in the current folder:
- skill.json: {{"name": short German name, "kind": "decoration" | "panel" | "tool", "does": one German sentence, "called": [2 to 5 lower case German words or phrases people use for it], \
"place": "top left" | "top right" | "bottom left" | "bottom right", "width": 200 to 420, "height": 120 to 520, "hears": [], "takes": []}}
- decoration: page.html, transparent, lies over the whole window and cannot be clicked. Keep the middle free, Jarvis' core is there. Little work for the computer: requestAnimationFrame, \
at most 200 moving things, still if prefers-reduced-motion.
- panel: page.html in a corner, exactly width x height. Transparent body, dark glass look (rgb(16 17 20 / .8), thin border in var(--accent)), system-ui, texts in German, buttons with labels.
- tool: skill.py. It runs in a folder with order.json {{"wish": the user's words, "file": name of the file it works on, or ""}}, writes its results there and prints one German sentence about them. \
Only Python with numpy, pillow, av (reads and writes videos), openpyxl, python-docx, python-pptx, fpdf2. No other programs, no internet. "takes": the file endings it works on, like [".mp4"].
Pages have no internet and no storage of their own. All in one file: no addresses, no imports. They talk to Jarvis with messages:
  addEventListener("message", (e) => ...) gets {{notes, color, state}} once at the start and on every change (state: idle, listen, think, speak; notes: what was saved last, or null), and {{said: [text, group 1, ...]}}.
  parent.postMessage({{save: anything}}, "*") keeps notes for good, parent.postMessage({{say: "one sentence"}}, "*") lets Jarvis speak, only as an answer to said.
"hears": up to 6 regular expressions (German, lower case, without punctuation, whole sentence) for what the user can say to a panel, like "hake (.+) ab", or to start a tool, like "würfle (.+) mal".
- test.py: at least 8 checks with assert, also of odd input, printing "N von N Prüfungen bestanden" at the end. For a page read the file and check its parts; for a tool make a small file, run skill.py with runpy and look at the result.
Look at a page with look_at_page before you call finish. Put the finished skill.json last."""
RESEARCH = "[Knowledge for Jarvis himself]"
STUDY = RESEARCH + """
Jarvis wants to know about this from now on: {topic}
The user's words: {order}
Search the web and read at least four good pages, also of different opinions. Then write wissen.md in German, 400 to 900 words: the most important first, then details with numbers and dates, \
short paragraphs under ## headings. After every fact that can change stands (Stand YYYY-MM, domain). At the end ## Quellen with the full addresses. Nothing invented: what you did not read is not in there. \
Half an hour at most, no other files, then call finish with one German sentence: the most interesting thing you learned."""
KNOW = re.compile(r"(?:lerne?|(?:mach|les\w*|lies|informier\w*|schlau) dich|eigne dir|bring dir|erfahre?|finde? alles)\b(?: \w+){0,4}? (?:über|zum thema|zu dem thema)\s+(?P<topic>.+?)(?: (?:bei|an|ein|schlau|heraus|raus))?", re.I)
CHANGE = re.compile(r"\b(?:änder\w*|verbesser\w*|bau\w* .*\bum\b|überarbeit\w*|erweiter\w*|ergänz\w*|pass\w* .*\ban\b|(?:mach|gib|färb|lass|setz|stell|füg|häng|schreib)\w* .*\b(?:grö(?:ß|ss)er|kleiner|heller|dunkler|schneller|langsamer|breiter|höher|schöner|bunter|weniger|mehr|blau|rot|grün|gold\w*|gelb|lila|orange|"
                    r"rosa|türkis|wei(?:ß|ss)|silber\w*|links|rechts|oben|unten|farbe\w*|hinzu|dazu|noch|statt|auch))\b", re.I)
LEARN = re.compile(r"(?:bring dir (?:selbst )?(?:bei|das)|dir (?:selbst )?(?:beibringen|beizubringen)|lern(?:e|st)?\b(?! ich)|erweitere dich|upgrade dich|verbessere dich selbst|neue fähigkeit|(?:baue?|füge?|programmiere?|mach|erstelle?|setze?|häng\w*|pack\w*)\b.*"
                   r"\b(?:in |zu |auf |an )?(?:deine[rnm]? (?:oberfläche|fenster|interface|design|bildschirm)|(?:die |der )?(?:obere|untere|rechte|linke)\w* .*ecke|(?:oben|unten) (?:rechts|links)|dir (?:ein|selbst)\b))", re.I)
ON = re.compile(r"\b(?:an|ein|auf|hinzu|dazu|wieder|zeige?|öffne|häng\w*|install\w*|füge?|will|möchte)\b", re.I)
OFF = re.compile(r"\b(?:aus|weg|ab|runter|entfern\w*|schließ\w*|versteck\w*|nicht mehr|raus)\b", re.I)
FORGET = re.compile(r"^(?:bitte )?(?:vergiss|lösche?|verlerne?)\b", re.I)
USE = re.compile(r"\b(?:mach\w*|wandel\w*|wandle|verwandel\w*|verwandle|konvertier\w*|erstell\w*|erzeug\w*|bau\w*|schneid\w*|nutz\w*|benutz\w*)\b", re.I)
LIST = re.compile(r"(?:welche|was für|zeige? (?:mir )?(?:deine|alle)) (?:neuen )?(?:fähigkeiten|skills)\b.*|was kannst du(?: denn| so| eigentlich| alles)*", re.I)
ROUTINE = re.compile(r"(?i)^(?:jarvis,? )?(?:merk dir,? )?(?:immer )?wenn ich (?:dir )?sage?[,:]?\s*[\"'\u201e\u201c]?(?P<when>.+?)[\"'\u201c\u201d]?\s*(?:,|:)\s*(?:dann )?(?P<steps>.+)$")
VERBS = re.compile(r"(?i)^(?:öffne|starte|mach|mache|spiel|spiele|stell|stelle|schalte|schließ|schließe|zeig|zeige|lies|sag|erzähl|leg|ordne|fahr|sperr|such|suche|geh|ruf|schreib)\b")
WORK = re.compile(r"(?i)\bich (?:gehe?|fange?|muss|will|arbeite)\b.*\b(?:arbeit\w*|an die arbeit|loslegen)\b.*")


class Skills:
    """home: where the installed ones and what they keep lie. state: {"on": [...]}"""

    def __init__(self, home: Path):
        self.home, self.file, self.version = home, home / "state.json", 0

    def state(self) -> dict:
        try:
            return json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"on": [], "routines": {}}

    def keep(self, **what) -> None:
        self.home.mkdir(parents=True, exist_ok=True)
        self.file.write_text(json.dumps({**self.state(), **what}, ensure_ascii=False), encoding="utf-8")
        self.version += 1

    def all(self) -> dict[str, dict]:
        """By the name of the folder. The user's own one wins over a shipped one with the same name."""
        found = {}
        for root in (SHIPPED, self.home):
            for file in sorted(root.glob("*/skill.json")):
                try:
                    found[file.parent.name] = {**read(file.parent), "folder": file.parent, "is_own": root == self.home}
                except (OSError, ValueError, KeyError):
                    continue
        return found

    def shown(self) -> list[dict]:
        """The pages the window lays over itself right now."""
        skills, on = self.all(), self.state()["on"]
        return [{"id": key, **{k: skills[key][k] for k in ("kind", "name", "place", "width", "height", "hears")}} for key in on if key in skills and skills[key]["kind"] != "tool"]

    def switch(self, key: str, on: bool) -> None:
        now = [k for k in self.state()["on"] if k != key]
        self.keep(on=[*now, key] if on else now)

    def page(self, key: str) -> bytes:
        return (self.all()[key]["folder"] / "page.html").read_bytes()

    def notes(self, key: str) -> Path:
        if not re.fullmatch(r"[\w-]{1,60}", key):
            raise KeyError(key)
        return self.home / f"{key}.notes.json"

    def install(self, folder: Path) -> str:
        """Only after the user's yes."""
        about = read(folder)
        key = slug(about["name"])
        target = self.home / key
        if target.exists():
            shutil.rmtree(target)
        target.mkdir(parents=True)
        for name in ("skill.json", KINDS[about["kind"]]):
            shutil.copyfile(folder / name, target / name)
        self.switch(key, about["kind"] != "tool")
        return about["name"]

    def forget(self, key: str) -> bool:
        skill = self.all()[key]
        self.switch(key, False)
        if skill["is_own"]:
            shutil.rmtree(self.home / key)
        return skill["is_own"]

    def wish(self, text: str) -> tuple[str, str] | None:
        """What a sentence wants from the skills: ("on", id), ("off", id), ("forget", id), ("use", id), ("change", id), ("know", topic), ("learn", ""), ("list", "")."""
        said = " ".join(re.sub(r"[^\w\s-]", " ", text.casefold()).split())
        if LIST.fullmatch(said):
            return "list", ""
        for key, skill in self.all().items():
            if not any(re.search(rf"\b{re.escape(word)}(?:s|n|en)?\b", said) for word in (skill["name"].casefold(), *skill["called"])):
                continue
            if FORGET.search(said):
                return "forget", key
            if CHANGE.search(said):
                return "change", key
            if skill["kind"] == "tool":
                if USE.search(said):
                    return "use", key
            elif OFF.search(said):
                return "off", key
            elif ON.search(said):
                return "on", key
        for key, skill in self.all().items():
            if skill["kind"] == "tool" and any(re.fullmatch(pattern, said) for pattern in skill["hears"]):
                return "use", key
        said = re.sub(r"^(?:(?:jarvis|bitte|kannst du|könntest du|hey|du|ich (?:will|möchte) dass du) )+", "", said)
        if hit := KNOW.fullmatch(said):
            return "know", hit["topic"]
        return ("learn", "") if LEARN.match(said) else None

    def improve(self, key: str, wish: str) -> str:
        """The order to change one that is there already."""
        skill = self.all()[key]
        main = KINDS[skill["kind"]]
        return RULES.format(order=f"{wish}\nThis one exists already, keep its name \"{skill['name']}\" and everything the user does not mention, change only what is asked for.\n"
                            f"Its skill.json:\n{(skill['folder'] / 'skill.json').read_text(encoding='utf-8')}\nIts {main}:\n{(skill['folder'] / main).read_text(encoding='utf-8')[:20000]}")

    # Routines: one sentence, several orders.

    def routine_in(self, text: str) -> tuple[str, list[str]] | None:
        """"Wenn ich sage, ich gehe arbeiten, dann öffne Gmail, Discord und Spotify." """
        if not (hit := ROUTINE.match(text.strip().rstrip("."))):
            return None
        steps, verb = [], ""
        for part in re.split(r",\s*(?:und\s+)?(?:dann\s+)?|\s+und\s+(?:dann\s+)?", hit["steps"]):
            if part := part.strip():
                if found := VERBS.match(part):
                    verb = found[0]
                steps.append(part if found or not verb else f"{verb} {part}")
        return hit["when"].strip(" .,"), steps

    def routine_for(self, text: str) -> list[str] | None:
        said = " ".join(re.findall(r"\w+", text.casefold()))
        for when, steps in self.state().get("routines", {}).items():
            words = " ".join(re.findall(r"\w+", when.casefold()))
            if words and f" {words} " in f" {said} " and len(said.split()) <= len(words.split()) + 6:
                return steps
        return None


def slug(name: str) -> str:
    plain = name.casefold().translate(str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"}))
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")[:50] or "skill"


def read(folder: Path) -> dict:
    """skill.json with nothing missing and nothing odd. ValueError says what is wrong."""
    about = json.loads((folder / "skill.json").read_text(encoding="utf-8"))
    if about.get("kind") not in KINDS:
        raise ValueError(f"kind has to be one of {', '.join(KINDS)}")
    if not isinstance(about.get("name"), str) or not re.search(r"\w", about["name"]) or not isinstance(about.get("does"), str):
        raise ValueError("name and does are missing")
    lists = {}
    for key, most in (("called", 8), ("hears", 6), ("takes", 12)):
        lists[key] = about.get(key) or []
        if not isinstance(lists[key], list) or len(lists[key]) > most or not all(isinstance(v, str) and 0 < len(v) <= 120 for v in lists[key]):
            raise ValueError(f"{key} has to be a list of up to {most} short texts")
    for pattern in lists["hears"]:
        if re.search(r"[+*}]\)*[+*{]", pattern):
            raise ValueError(f"too slow a pattern: {pattern}")
        try:
            re.compile(pattern)
        except re.error as exc:
            raise ValueError(f"no valid pattern: {pattern}") from exc
    size = {key: min(most, max(80, int(about.get(key) or usual))) for key, most, usual in (("width", 420, 280), ("height", 520, 200))}
    return {"name": about["name"][:40], "does": about["does"][:200], "kind": about["kind"], "place": about.get("place") if about.get("place") in PLACES else PLACES[1],
            **lists, "called": [w.casefold() for w in lists["called"]], **size}


def check(folder: Path) -> str:
    """Run by the workbench before it may call a skill finished. Returns "12 von 12 Prüfungen bestanden", ValueError if something is wrong."""
    about = read(folder)
    main = folder / KINDS[about["kind"]]
    if not main.is_file():
        raise ValueError(f"{main.name} is missing")
    code = main.read_text(encoding="utf-8")
    if about["kind"] != "tool" and (hit := re.search(r"(?:https?:)?//[\w.-]+\.\w+/|\bimport\s*\(|\bfetch\s*\(|XMLHttpRequest|<(?:iframe|link|object|embed)\b", re.sub(r"http://www\.w3\.org/\S*", "", code))):
        raise ValueError(f"A page has no internet, take this out: {hit[0]}")
    if not (folder / "test.py").is_file():
        raise ValueError("test.py is missing")
    done = subprocess.run([sys.executable, str(Path(__file__).with_name("guard.py")), str(folder), "test.py"], cwd=folder, stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8", errors="replace",
                          timeout=300, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    passed = re.findall(r"(\d+) von (\d+) Prüfungen bestanden", done.stdout)
    if done.returncode or not passed or passed[-1][0] != passed[-1][1] or int(passed[-1][0]) < 5:
        raise ValueError(f"The tests did not pass:\n{(done.stdout + done.stderr)[-2500:]}")
    return f"{passed[-1][0]} von {passed[-1][1]} Prüfungen bestanden"


def newest_file(text: str, endings: list[str], folders: list[Path]) -> Path | None:
    """The file a sentence means: the one whose name it says, else the newest of the right kind."""
    files = [f for folder in folders if folder.is_dir() for f in [*folder.glob("*"), *folder.glob("*/*")] if f.suffix.lower() in endings and f.is_file()]
    words = set(re.findall(r"[^\W\d_]{4,}", text.casefold())) - {"video", "bild", "foto", "datei", "letzte", "neueste", "mach", "daraus", "einen", "bitte", "wandle", "verwandle", "desktop"}
    return max(files, key=lambda f: (len(words & set(re.findall(r"[^\W\d_]{4,}", f.stem.casefold()))), f.stat().st_mtime), default=None)


def prepare_run(skill: dict, folder: Path, wish: str, file: Path | None) -> None:
    """The folder a tool works in: its program, the order, and a copy of the file, so that the original stays as it is."""
    folder.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(skill["folder"] / "skill.py", folder / "skill.py")
    if file:
        shutil.copyfile(file, folder / file.name)
    (folder / "order.json").write_text(json.dumps({"wish": wish, "file": file.name if file else ""}, ensure_ascii=False), encoding="utf-8")
