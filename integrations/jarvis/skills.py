# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""What Jarvis teaches himself: decorations and small panels for his window, tools for files, and routines.

A skill is a folder: skill.json says what it is, page.html (decoration, panel) or skill.py (tool) does it. The
workbench builds and tests it, the user sees it and says yes, only then it comes here. A page runs in a closed
frame without network, a tool under guard.py: neither can reach the rest of the computer.
"""

import html
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import himself

SHIPPED = Path(__file__).resolve().parent / "skills"
KINDS = {"decoration": "page.html", "core": "page.html", "panel": "page.html", "tool": "skill.py", "shape": "shape.js"}  # shape: himself.py
PLACES = ("top left", "top right", "bottom left", "bottom right")
ORDER = "[A skill for Jarvis himself]"
RULES = (ORDER + """
Build this for Jarvis: {order}
A skill is a few files directly in the current folder, no subfolders. Decide the kind first:
- "decoration": page.html lies over the whole window, cannot be clicked. Snow, lights, a frame, colours.
- "core": page.html draws your glowing core itself, instead of the usual one: a robot face, a flame, a wave, anything that lives.
- "panel": page.html stands in a corner and can be used: a timer, a list, a counter, a clock.
- "tool": skill.py does something once when the user asks for it: converts a file, works something out, writes a document.

skill.json: name (short, German), kind, does (one German sentence with Sie), called (2 to 5 lower case German names for the thing itself, no commands), for panels place, width, height, hears and try, for tools takes.
 place: top left, top right, bottom left or bottom right. width 200 to 420, height 120 to 520. hears: up to 6 regular expressions (German, lower case, no punctuation, the whole sentence) for what the user can say \
to a panel, or to start a tool. try: one example sentence for each of them, just as it is spoken, in the same order. Every pattern contains the name of the thing, so that it never catches anything else the user says. takes: the file endings a tool works on, like [".mp4"].

Everything works from one of the examples below. Take the one of your kind, keep its frame and change what the order asks for. Write plain, readable code: one statement per line, clear names, never minified, only what is needed.

Pages: one file without internet, no addresses, no imports, no fetch, no localStorage, no alert. Jarvis has these ready in every page, never write them yourself:
- the CSS variable --accent, his colour, and a dark <main> that exactly fills a panel. Do not give main a position, a width or a height.
- save(value) keeps something for next time. He calls your function remember(value) with it when the page opens.
- He calls your function heard(sentence, first, second) with what the user said and what stands in the brackets of the pattern. Return one short German sentence, he says it aloud.
- say(sentence) for something he says by himself, like when a timer ends. toNumber("fünfundzwanzig") is 25.
A decoration is transparent, uses the whole width and height, and has nothing opaque in the middle, Jarvis' core glows there. At most 200 moving things. A core works like a decoration, only that it draws in the middle: around x = innerWidth / 2, y = innerHeight * 0.41, no farther out than 0.3 * innerHeight, the rest stays transparent. \
It moves all the time and shows what document.documentElement.dataset.state says: "idle" calm, "listen" bright, "think" restless, "speak" strong. A panel has German labels and buttons that work.

Example of a decoration.
skill.json: {{"name": "Funken", "kind": "decoration", "does": "Lässt goldene Funken fallen.", "called": ["funken", "funkenregen", "glitzer"]}}
page.html:
{decoration}

Example of a panel with time.
skill.json: {{"name": "Teetimer", "kind": "panel", "does": "Zählt die Minuten für den Tee herunter.", "called": ["teetimer", "tee timer", "teeuhr"], "place": "top right", "width": 280, "height": 210,
 "hears": ["teetimer (?:auf )?(.+) minuten", "teetimer (start|pause)"], "try": ["teetimer auf fünf minuten", "teetimer pause"]}}
page.html:
{timer}

Example of a panel with a list.
skill.json: {{"name": "Filmliste", "kind": "panel", "does": "Merkt sich Filme, die Sie sehen wollen.", "called": ["filmliste", "film liste", "filme"], "place": "top left", "width": 300, "height": 320,
 "hears": ["(.+) auf die filmliste", "(.+) von der filmliste streichen", "was steht auf der filmliste"], "try": ["dune auf die filmliste", "dune von der filmliste streichen", "was steht auf der filmliste"]}}
page.html:
{list}

Example of a tool, skill.py. It runs in a folder with order.json: wish is what the user said, file is the name of the file it works on, or empty. It writes its results there and prints one German sentence with Sir at the end. \
Python with numpy, pillow, av (videos), openpyxl, python-docx, python-pptx, fpdf2. No other programs, no internet:
{tool}
Its test.py, at least 5 checks, also of odd input:
{test}

A page needs no test.py, it is tried in a real browser when you call finish. Look at it with look_at_page before, and repair what looks wrong: cut off, empty, unreadable, ugly.""").replace("{{", "{").replace("}}", "}")
EXAMPLES = {"decoration": '''<!DOCTYPE html>
<html lang="de">
<meta charset="utf-8">
<canvas></canvas>
<script>
const canvas = document.querySelector("canvas");
const pen = canvas.getContext("2d");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
let things = [];

function fill() {
  canvas.width = innerWidth;
  canvas.height = innerHeight;
  things = [];
  for (let i = 0; i < 120; i++) {
    things.push({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      size: 1 + Math.random() * 3,
      speed: 0.3 + Math.random(),
      swing: Math.random() * 6,
    });
  }
}

function draw(time) {
  pen.clearRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = "#ffd993";
  for (const thing of things) {
    if (!still) {
      thing.y += thing.speed; // falls, with a minus it would rise
      thing.x += Math.sin(time / 1000 + thing.swing) * 0.3;
    }
    if (thing.y > canvas.height + 10) {
      thing.y = -10;
      thing.x = Math.random() * canvas.width;
    }
    pen.globalAlpha = 0.25 + thing.size / 6;
    pen.beginPath();
    pen.arc(thing.x, thing.y, thing.size, 0, Math.PI * 2);
    pen.fill();
  }
  requestAnimationFrame(draw);
}

addEventListener("resize", fill);
fill();
requestAnimationFrame(draw);
</script>
</html>''', "timer": '''<!DOCTYPE html>
<html lang="de">
<meta charset="utf-8">
<style>
main { display: flex; flex-direction: column; gap: 8px; }
h1 { margin: 0; font-size: 13px; letter-spacing: .1em; text-transform: uppercase; color: var(--accent); }
#time { flex: 1; font-size: 48px; text-align: center; font-variant-numeric: tabular-nums; }
.buttons { display: flex; gap: 8px; justify-content: center; }
</style>
<main>
  <h1>Teetimer</h1>
  <div id="time">05:00</div>
  <div class="buttons">
    <button id="go">Start</button>
    <button id="reset">Zurück</button>
  </div>
</main>
<script>
let minutes = 5;
let left = 300; // seconds
let runs = false;

function show() {
  const pad = (n) => String(n).padStart(2, "0");
  document.querySelector("#time").textContent = pad(Math.floor(left / 60)) + ":" + pad(left % 60);
  document.querySelector("#go").textContent = runs ? "Pause" : "Start";
}
function set(value) {
  minutes = value;
  left = minutes * 60;
  save({ minutes });
  show();
}
function run(on) {
  runs = on;
  show();
}
setInterval(() => {
  if (!runs) return;
  left -= 1;
  if (left <= 0) {
    runs = false;
    left = minutes * 60;
    say("Ihr Tee ist fertig, Sir.");
  }
  show();
}, 1000);

function remember(value) {
  minutes = value.minutes;
  left = minutes * 60;
  show();
}
function heard(sentence, first) {
  if (first === "start") {
    run(true);
    return "Der Tee zieht, Sir.";
  }
  if (first === "pause") {
    run(false);
    return "Angehalten, Sir.";
  }
  const number = toNumber(first);
  if (!number) return "Diese Zahl habe ich nicht verstanden, Sir.";
  set(number);
  run(true);
  return `${number} Minuten laufen, Sir.`;
}
document.querySelector("#go").onclick = () => run(!runs);
document.querySelector("#reset").onclick = () => set(minutes);
show();
</script>
</html>''', "list": '''<!DOCTYPE html>
<html lang="de">
<meta charset="utf-8">
<style>
main { display: flex; flex-direction: column; gap: 8px; }
h1 { margin: 0; font-size: 13px; letter-spacing: .1em; text-transform: uppercase; color: var(--accent); }
ul { flex: 1; overflow-y: auto; margin: 0; padding: 0; list-style: none; }
li { display: flex; justify-content: space-between; align-items: center; padding: 4px 0; }
form { display: flex; gap: 6px; }
input { flex: 1; min-width: 0; }
</style>
<main>
  <h1>Filmliste</h1>
  <ul></ul>
  <form>
    <input aria-label="Neuer Film" placeholder="Neuer Film">
    <button>Dazu</button>
  </form>
</main>
<script>
let films = [];

function show() {
  document.querySelector("ul").replaceChildren(...films.map((film) => {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.textContent = "Weg";
    button.onclick = () => remove(film);
    row.append(film, button);
    return row;
  }));
}
function add(film) {
  const name = film.trim().charAt(0).toUpperCase() + film.trim().slice(1);
  if (name && !films.includes(name)) films.push(name);
  save(films);
  show();
  return name;
}
function remove(film) {
  films = films.filter((other) => other.toLowerCase() !== film.toLowerCase());
  save(films);
  show();
}

function remember(value) {
  films = value;
  show();
}
function heard(sentence, first) {
  if (sentence.startsWith("was steht")) {
    return films.length ? `Auf der Liste stehen: ${films.join(", ")}, Sir.` : "Die Liste ist leer, Sir.";
  }
  if (sentence.endsWith("streichen")) {
    remove(first);
    return `${first} ist gestrichen, Sir.`;
  }
  return `${add(first)} steht auf der Liste, Sir.`;
}
document.querySelector("form").onsubmit = (event) => {
  event.preventDefault();
  add(document.querySelector("input").value);
  document.querySelector("input").value = "";
};
</script>
</html>''', "tool": '''import json
from pathlib import Path

from PIL import Image

order = json.loads(Path("order.json").read_text(encoding="utf-8"))
picture = Image.open(order["file"]).convert("RGB")
if "klein" in order["wish"].lower():
    picture.thumbnail((800, 800))
target = Path(order["file"]).stem + " grau.png"
picture.convert("L").save(target)
print(f"Das Bild ist jetzt grau, Sir. Es heißt {target}.")''', "test": '''import json
import runpy
from pathlib import Path

from PIL import Image

passed = 0
for wish, size in [("grau", (1000, 500)), ("klein und grau", (1000, 500)), ("", (1, 1)), ("Klein bitte", (3000, 10)), ("grau", (20, 900))]:
    Image.new("RGB", size, "red").save("probe.png")
    Path("order.json").write_text(json.dumps({"wish": wish, "file": "probe.png"}), encoding="utf-8")
    runpy.run_path("skill.py")
    result = Image.open("probe grau.png")
    assert result.mode == "L"
    assert max(result.size) <= (800 if "klein" in wish.lower() else 3000)
    passed += 1
print(f"{passed} von 5 Prüfungen bestanden")'''}


def rules(order: str) -> str:
    """The whole order for the workbench. Not str.format: code is full of braces."""
    return re.sub(r"\{(order|decoration|timer|list|tool|test)\}", lambda hit: {"order": order, **EXAMPLES}[hit[1]], RULES)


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
LEARN = re.compile(r"(?:bring dir (?:selbst )?(?:bei|das)|bring dir\b.* bei\b|dir\b.* (?:beibringen|einbauen|dazubauen|programmieren)\b|programmier\w* dich\b|"
                   r"(?:(?:bau|erstell|mach|programmier|schreib|entwickel|entwickl|füg|gib|installier)\w*\b(?! (?:den|die|diesen?|deinen?)\b)|ich (?:will|möchte|brauche?|hätte gern)|(?=.*\b(?:bauen|machen|erstellen|schreiben|programmieren)\b)einen)(?: [\w-]+){0,4}? (?:skills?|fähigkeit(?:en)?|erweiterung|plugin)\b|"
                   r"(?:einen? )?neue[nr]? (?:skill|fähigkeit)\b|(?:baue?|füge?|setze?|installier\w*) dir\b.* (?:ein|hinzu|dazu|an)$|"
                   r"dir (?:selbst )?(?:beibringen|beizubringen)|lern(?:e|st)?\b(?! ich)|erweitere dich|upgrade dich|verbessere dich selbst|neue fähigkeit|(?:baue?|füge?|programmiere?|mach|erstelle?|setze?|häng\w*|pack\w*)\b.*"
                   r"\b(?:in |zu |auf |an )?(?:dein(?:e[rnm]?)? (?:oberfläche|fenster|interface|design|bildschirm)|(?:die |der )?(?:obere|untere|rechte|linke)\w* .*ecke|(?:oben|unten) (?:rechts|links)|dir (?:ein|selbst)\b))", re.I)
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
        self.home, self.file = home, home / "state.json"

    def state(self) -> dict:
        try:
            return json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"on": [], "routines": {}}

    def keep(self, **what) -> None:
        self.home.mkdir(parents=True, exist_ok=True)
        self.file.write_text(json.dumps({**self.state(), **what}, ensure_ascii=False), encoding="utf-8")

    def all(self) -> dict[str, dict]:
        """By the name of the folder. The user's own one wins over a shipped one with the same name."""
        found = {}
        for root in (SHIPPED, self.home):
            for file in sorted(root.glob("*/skill.json")):
                try:
                    found[file.parent.name] = {**read(file.parent), "folder": file.parent, "is_own": root == self.home, "built": file.stat().st_mtime}
                except (OSError, ValueError, KeyError):
                    continue
        return found

    def shown(self) -> list[dict]:
        """The pages the window lays over itself right now. built: a rebuilt one is loaded anew."""
        skills, on = self.all(), self.state()["on"]
        return [{"id": key, **{k: skills[key][k] for k in ("built", "kind", "name", "place", "width", "height", "hears")}} for key in on if key in skills and skills[key]["kind"] not in {"tool", "shape"}]

    def shapes(self) -> dict:
        """What his brain and his core look like, for the window: which shape, how large, and since when."""
        return self.state().get("shapes", {})

    def wear(self, new: dict) -> None:
        """new: {"brain": {"id": "drache", "size": 1}}, what is not in there looks as usual."""
        state = self.state()
        self.keep(shapes=new, shapes_before=[*state.get("shapes_before", []), state.get("shapes", {})][-20:], shapes_at=time.time())

    def switch(self, key: str, on: bool) -> None:
        skills = self.all()
        if skills[key]["kind"] == "shape":
            others = {part: one for part, one in self.shapes().items() if one.get("id") != key}
            return self.wear({**others, **({part: {"id": key, "size": self.shapes().get(part, {}).get("size", 1), "built": skills[key]["built"]} for part in skills[key]["of"]} if on else {})})
        is_core = on and skills[key]["kind"] == "core"  # there is only one at a time
        now = [k for k in self.state()["on"] if k != key and not (is_core and k in skills and skills[k]["kind"] == "core")]
        self.keep(on=[*now, key] if on else now)

    def page(self, key: str) -> bytes:
        return page_of(self.all()[key]["folder"]).encode()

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
        for name in (KINDS[about["kind"]], *(["shape.json"] if about["kind"] == "shape" else []), "skill.json"):  # skill.json last: with it the window finds the skill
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
        if skill["kind"] == "shape":
            return himself.shape_order(f'{wish}\nIt is about the shape "{skill["name"]}", keep that name.', tuple(skill["of"]), (skill["folder"] / main).read_text(encoding="utf-8"))
        return rules(f"{wish}\nThis one exists already, keep its name \"{skill['name']}\" and everything the user does not mention, change only what is asked for.\n"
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


def is_bare(text: str) -> bool:
    """"Bau dir einen neuen Skill" and nothing about what it shall do."""
    return not re.sub(r"\b(?:jarvis|bitte|mal|jetzt|kannst|könntest|du|ich|will|möchte|brauche?|hätte|gern|dir|mir|uns|selbst|was|etwas|noch|eine?n?|neue[nrs]?|weitere[nrs]?|skills?|fähigkeit(?:en)?|erweiterung|plugin|bei|ein|hinzu|bring|lerne?|"
                      r"(?:bau|erstell|mach|programmier|schreib|entwickel|entwickl|füg|gib|installier)\w*)\b|\W", "", text.casefold())


def slug(name: str) -> str:
    plain = name.casefold().translate(str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"}))
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")[:50] or "skill"


# In front of every page: his colour, the look of a panel, and what a page can say, keep and hear.
BRIDGE = """<style>:root { --accent: #ffd993; } * { box-sizing: border-box; } html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; color: #f4efe6; font: 15px/1.4 system-ui, sans-serif; } canvas { display: block; }
main { height: 100%; padding: 14px 16px; overflow: hidden; background: rgb(16 17 20 / .8); border: 1px solid var(--accent); border-radius: 12px; }
button, input { font: inherit; color: inherit; background: rgb(255 255 255 / .06); border: 1px solid var(--accent); border-radius: 8px; padding: 5px 11px; } button { color: var(--accent); cursor: pointer; }</style>
<script>window.save = (value) => parent.postMessage({ save: value }, "*"); window.say = (sentence) => parent.postMessage({ say: String(sentence) }, "*");
window.toNumber = (word) => {
  const text = String(word ?? "").toLowerCase().trim(), small = ["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn"];
  const tens = ["zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"], digits = text.match(/\\d+(?:[.,]\\d+)?/);
  if (digits) return Number(digits[0].replace(",", "."));
  if (/^eine?[nrm]?$/.test(text)) return 1;
  if (small.includes(text)) return small.indexOf(text);
  const hundred = text.match(/^(.*?)hundert(?:und)?(.*)$/);
  if (hundred) return (hundred[1] ? toNumber(hundred[1]) : 1) * 100 + (hundred[2] ? toNumber(hundred[2]) : 0);
  const ten = tens.findIndex((t) => text.endsWith(t)), rest = ten < 0 ? "" : text.slice(0, -tens[ten].length).replace(/und$/, "");
  return ten < 0 ? NaN : (ten + 2) * 10 + (rest ? toNumber(rest) : 0);
};
addEventListener("message", ({ data }) => {
  if (!data) return;
  if (data.color) document.documentElement.style.setProperty("--accent", data.color);
  if (data.state) document.documentElement.dataset.state = data.state;
  if (data.notes != null && typeof remember === "function") remember(data.notes);
  if (data.said && typeof heard === "function") say(heard(...data.said) || "Erledigt, Sir.");
});</script>"""


def page_of(folder: Path) -> str:
    text = (folder / "page.html").read_text(encoding="utf-8")
    return re.sub(r"^\s*(<!doctype[^>]*>)?", lambda hit: (hit[1] or "<!DOCTYPE html>") + BRIDGE.replace("\n", " "), text, count=1, flags=re.I)


EVERYDAY = ("start", "stop", "stopp", "pause", "weiter", "ja", "nein", "zurück", "los", "fertig", "lauter", "leiser", "danke", "timer auf zehn minuten", "öffne chrome", "mach das licht an", "wie spät ist es", "wie wird das wetter morgen",
            "erinnere mich morgen an den arzt", "spiel musik", "schreib lukas dass ich später komme")


def read(folder: Path) -> dict:
    """skill.json with nothing missing and nothing odd. ValueError says what is wrong."""
    about = json.loads((folder / "skill.json").read_text(encoding="utf-8"))
    if about.get("kind") not in KINDS:
        raise ValueError(f"kind has to be one of {', '.join(KINDS)}")
    if not isinstance(about.get("name"), str) or not re.search(r"\w", about["name"]) or not isinstance(about.get("does"), str):
        raise ValueError("name and does are missing")
    if about["kind"] == "shape" and not (isinstance(about.get("of"), list) and about["of"] and set(about["of"]) <= {"brain", "core"}):
        raise ValueError('of has to be ["brain"], ["core"] or both')
    lists = {}
    for key, most in (("called", 8), ("hears", 6), ("try", 12), ("takes", 12)):
        lists[key] = about.get(key) or []
        if not isinstance(lists[key], list) or len(lists[key]) > most or not all(isinstance(v, str) and 0 < len(v) <= 120 for v in lists[key]):
            raise ValueError(f"{key} has to be a list of up to {most} short texts")
    if about["kind"] in {"decoration", "core", "shape"}:  # hears nothing
        lists["hears"] = lists["try"] = []
    for pattern in lists["hears"]:
        if re.search(r"[+*}]\)*[+*{]", pattern):
            raise ValueError(f"too slow a pattern: {pattern}")
        try:
            re.compile(pattern)
        except re.error as exc:
            raise ValueError(f"no valid pattern: {pattern}") from exc
        if caught := next((text for text in EVERYDAY if re.fullmatch(pattern, text)), None):
            raise ValueError(f'"{pattern}" in hears also catches "{caught}", which has nothing to do with it. Put the name of the thing into the pattern and into its sentence in try')
    size = {key: min(most, max(80, int(about.get(key) or usual))) for key, most, usual in (("width", 420, 280), ("height", 520, 200))}
    return {"name": about["name"][:40], "does": about["does"][:200], "kind": about["kind"], "place": about.get("place") if about.get("place") in PLACES else PLACES[1],
            **({"of": about["of"]} if about["kind"] == "shape" else {}), **lists, "called": [w.casefold() for w in lists["called"]], **size}


def browser() -> str | None:
    """Edge is on every Windows."""
    places = [Path(os.environ.get(root, ".")) / "Microsoft/Edge/Application/msedge.exe" for root in ("PROGRAMFILES(X86)", "PROGRAMFILES")]
    return next((str(p) for p in places if p.is_file()), None) or next(filter(None, map(shutil.which, ("google-chrome", "chromium", "chromium-browser", "/opt/pw-browsers/chromium"))), None)


def run_browser(page: Path | str, *args: str) -> str:
    """A browser without a window and without internet."""
    if not (program := browser()):
        raise RuntimeError("There is no browser here to try the page in.")
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        try:
            return subprocess.run([program, "--headless", "--no-sandbox", f"--user-data-dir={profile}", "--no-first-run", "--hide-scrollbars", "--host-resolver-rules=MAP * 0.0.0.0", *args, page if isinstance(page, str) else page.as_uri()], stdin=subprocess.DEVNULL,
                                  capture_output=True, encoding="utf-8", errors="replace", timeout=90, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
        except subprocess.TimeoutExpired:
            raise ValueError("The browser got stuck on the page, perhaps an endless loop.") from None


# The page in a closed frame, as Jarvis' window shows it: every state, every sentence, saved notes. What happens is written down.
TRIAL = """<!DOCTYPE html><meta charset="utf-8"><style>body { margin: 0 } iframe { border: 0; width: WIDEpx; height: HIGHpx }</style><pre id="found" hidden></pre><script>
const page = PAGE, sentences = SENTENCES, found = { errors: [], said: [], saved: null, drawn: 0 };
const spy = `<script>onerror = (m, _, line) => parent.postMessage({ failed: m + " (line " + line + ")" }, "*"); onunhandledrejection = (e) => parent.postMessage({ failed: String(e.reason) }, "*"); setTimeout(() => { const all = [...document.body.querySelectorAll("*")].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 1 && b.height > 1 && !/SCRIPT|STYLE/.test(e.tagName); }); const out = all.filter((e) => { const b = e.getBoundingClientRect(); return b.right > innerWidth + 2 || b.left < -2; }).map((e) => "<" + e.tagName.toLowerCase() + (e.id ? " id=" + e.id : "") + "> by " + Math.round(Math.max(e.getBoundingClientRect().right - innerWidth, -e.getBoundingClientRect().left)) + " pixels"); parent.postMessage({ drawn: all.length, out }, "*"); }, 700);<\\/script>`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let answer = "";
addEventListener("message", ({ data }) => { if (data.failed) found.errors.push(data.failed); if ("drawn" in data) Object.assign(found, data); if (data.say) answer = String(data.say); if ("save" in data) found.saved = data.save; });
const open = async (notes) => { document.querySelector("iframe")?.remove(); const f = document.createElement("iframe"); f.sandbox = "allow-scripts"; f.srcdoc = page.replace(/^(<!doctype[^>]*>)?/i, (d) => d + spy);
  document.body.append(f); await new Promise((r) => { f.onload = r; }); f.contentWindow.postMessage({ notes, color: "#ffd993", state: "idle" }, "*"); await wait(200); return f; };
(async () => {
  let frame = await open(null);
  for (const state of ["listen", "think", "speak", "idle"]) { frame.contentWindow.postMessage({ color: "#63d2ff", state }, "*"); await wait(60); }
  await wait(800);
  for (const [pattern, text] of sentences) {
    let hit = null;
    try { hit = text.match(new RegExp(`^(?:${pattern})$`, "u")); } catch {} // as the window does it
    if (!hit) { found.errors.push(`"${pattern}" in hears does not catch "${text}" in JavaScript, which has no umlauts in [a-z] and backslash w. Use (.+)`); continue; }
    answer = ""; frame.contentWindow.postMessage({ said: [...hit].map((part) => part ?? "") }, "*"); await wait(250); found.said.push([text, answer]);
  }
  if (found.saved !== null) { frame = await open(found.saved); await wait(900); }
  document.querySelector("#found").textContent = JSON.stringify(found); document.title = "done";
})();
</script>"""


def try_page(folder: Path, about: dict) -> list[str]:
    """What is right about a page, one sentence each. ValueError says what is wrong, for the model that builds it."""
    page, wrong, right = (folder / "page.html").read_text(encoding="utf-8"), [], ["skill.json stimmt", "kein Internet"]
    if hit := re.search(r"(?:https?:)?//[\w.-]+\.\w+/|\bimport\s*\(|\bfetch\s*\(|XMLHttpRequest|localStorage|<(?:iframe|link|object|embed)\b", re.sub(r"http://www\.w3\.org/\S*", "", page)):
        raise ValueError(f"A page has no internet and no storage, take this out: {hit[0]}")
    sentences = []
    for pattern in about["hears"]:
        text = next((t for t in about["try"] if re.fullmatch(pattern, t)), None)
        if not text:
            raise ValueError(f'"try" in skill.json has no sentence that fits "{pattern}"')
        sentences.append([pattern, text])
    wide, high = (1280, 800) if about["kind"] in {"decoration", "core"} else (about["width"], about["height"])
    with tempfile.TemporaryDirectory() as home:
        trial = Path(home) / "trial.html"
        packed = {"PAGE": page_of(folder), "SENTENCES": sentences}
        text = TRIAL.replace("WIDE", str(wide)).replace("HIGH", str(high))
        for word, value in packed.items():
            text = text.replace(word, json.dumps(value).replace("</", "<\\/"), 1)
        trial.write_text(text, encoding="utf-8")
        shown = run_browser(trial, "--disable-features=IsolateSandboxedIframes", "--virtual-time-budget=12000", "--dump-dom")
    hit = re.search(r'<pre id="found"[^>]*>(\{.*?\})</pre>', shown, re.S)
    if not hit:
        raise ValueError("The page did not finish loading, perhaps an endless loop.")
    found = json.loads(html.unescape(hit[1]))
    if found["errors"]:
        wrong.append(f"JavaScript errors: {'; '.join(found['errors'][:4])}")
    if not found["drawn"]:
        wrong.append("Nothing can be seen on the page")
    if found.get("out") and about["kind"] == "panel":
        wrong.append(f"This sticks out of the panel to the side, which is {wide} pixels wide: {', '.join(found['out'][:4])}")
    wrong += [f'The page gives no answer to "{sentence}". function heard(sentence, first) has to return a sentence for it' for sentence, answer in found["said"] if not answer]
    if wrong:
        raise ValueError("Tried in a browser: " + ". ".join(wrong))
    right += ["keine Fehler im Browser", "alles sichtbar", "alle Zustände von Jarvis", *(f'Antwort auf "{s}"' for s, _ in found["said"]), *(["Gemerktes kommt wieder"] if found["saved"] is not None else [])]
    return right


def check(folder: Path) -> str:
    """Run by the workbench before it may call a skill finished. Returns "7 von 7 Prüfungen bestanden", ValueError if something is wrong."""
    about = read(folder)
    main = folder / KINDS[about["kind"]]
    if not main.is_file():
        raise ValueError(f"{main.name} is missing. It has to lie directly in the folder, next to skill.json")
    if about["kind"] == "shape":
        made = himself.run_shape(main.read_text(encoding="utf-8"), run_browser)
        (folder / "shape.json").write_text(json.dumps(made), encoding="utf-8")
        return f"{len(made['solids'])} Körper und {len(made['dots'])} Punkte"
    if about["kind"] != "tool":
        count = len(try_page(folder, about))
        return f"{count} von {count} Prüfungen bestanden"
    if not (folder / "test.py").is_file():
        raise ValueError("test.py is missing")
    done = subprocess.run([sys.executable, str(Path(__file__).with_name("guard.py")), str(folder), "test.py"], cwd=folder, stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8", errors="replace",
                          timeout=300, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    passed = re.findall(r"(\d+) von (\d+) Prüfungen bestanden", done.stdout)
    if done.returncode or not passed or passed[-1][0] != passed[-1][1] or int(passed[-1][0]) < 5:
        raise ValueError(f"The tests did not pass, or there are fewer than 5:\n{(done.stdout + done.stderr)[-2500:]}")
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
