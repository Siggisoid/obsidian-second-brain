# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""How Jarvis changes himself, whatever the user asks for. Nothing is prepared: the workbench builds it, looks at it and goes on until it fits.

Two ways, both work for as long as they need:
- a new shape for his brain (the memory) or his core. The maker writes shape.js, a small program that puts solids and
  surfaces together. It runs once, in a closed frame, and only the numbers it leaves get into the window;
- anything else about his window. The maker works on a copy of the window's own files, tries it in a browser and shows a
  picture. It counts after the user's yes, lies in ~/.openjarvis/faces, and "Mach das rückgängig" brings the old one back.
"""

import hashlib
import http.server
import json
import math
import re
import shutil
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
UI = HERE / "ui"

# ---- What the user says.

ME = r"(?:gehirn\w*|hirn\w*|ged(?:ä|ae)chtnis\w*)"
CORE = r"(?:kern\w*|kugel|inner\w*)"
YOURS = rf"\b(?:aus |von |bei )?(?:dein\w*|mein\w*|das|dem|des|vom) (?:\w+ )??(?:{ME}|{CORE})\b"
MINE = re.compile(rf"\bmein\w* (?:\w+ )??{ME}\b")  # "mein Gedächtnis" is his memory too, if somebody wants it built differently
BUILD = re.compile(r"\b(?:(?:ver|um)?(?:änder|form|wandel|wandl|gestalt|bau)\w*|mach\w*|soll\w*)\b")
IN_IT = rf"\bin (?:dein\w*|mein\w*|dem|das) (?:\w+ )?{ME}\b"  # something in his memory is meant
NO_SHAPE = re.compile(r"\b(?:such\w*|kn[oö]pf\w*|tasten?|listen?|filter\w*|animation\w*|effekt\w*|farb\w*|notiz\w*|ordner\w*|schrift\w*)\b")
DO = re.compile(r"\b(?:(?:ver|um)?(?:änder|form|wandel|wandl|gestalt|bau)\w*|mach\w*|gib|lass|werde?|soll\w*|stell\w*|erstell\w*|programmier\w*|nimm|füg\w*|entfern\w*|aussieht|aussehen|ist|wird|bekommt|hat|dreht|bewegt)\b")
BACK = re.compile(r"\b(?:normal\w*|ursprünglich\w*|alte[ns]?|echte[ns]? gehirn|wieder (?:ein|als|zum|wie ein) gehirn|wie (?:vorher|früher|am anfang|am ersten tag))\b")
UNDO = re.compile(r"(?i)(?:jarvis,? )?(?:mach |nimm |nein,? )*(?:das |es )?(?:wieder )?(?:rückgängig|zurück|weg)(?: machen)?[.!]?")
RESET = re.compile(r"(?i)(?:jarvis,? )?(?:bitte )?(?:mach|stell|nimm|setz)\w* (?:alle )?(?:deine )?(?:änderungen|umbauten)(?: an dir)? (?:rückgängig|zurück|weg)[.!]?")
SAY = re.compile(r"\b(?:einen? |deine[nr]? )?(?:neue[nrs]? |andere[nrs]? )?(?:skill|fähigkeit)\w*(?: (?:der|die|das|womit du|mit dem du|mit der du|damit))?\b|\b(?:die |eine |deine )?(?:neue |andere )?(?:form|gestalt)\b(?: von| des)?")
INTO = re.compile(r"\b(?:zu[mr]?|in|als|wie|eine?[mnrs]?) (?!und\b|bisschen\b|wenig\b|mal\b|bitte\b)\w+")
LOOKS = re.compile(r"\b(?:\w+förmig\w*|rund\w*|eckig\w*|flach\w*|spitz\w*|breiter|höher|länger|kürzer|dünner|dicker|schmaler|gerade|krumm|symmetrisch|asymmetrisch)\b")
PART = re.compile(rf"\b(?:dein\w*|das) (?:\w+ )??(?:{ME}|{CORE}|\w*ring\w*|\w*animation\w*|\w*partikel\w*|\w*funken|\w*leucht\w*|\w*licht\w*|\w*effekte?\w*|\w*start\w*|\w*bewegung\w*|\w*linien?|\w*punkte?|\w*verhalten)\b")


def plain(text: str) -> str:
    return " ".join(re.sub(r"[^\w\s-]", " ", text.casefold().replace("ß", "ss")).split())


def is_order(text: str, said: str) -> bool:
    return bool(DO.search(said) or re.search(r"\b(?:um\w+en|aussiehst)$", said)) and (not text.strip().endswith("?") or bool(re.search(r"\b(?:kannst|könntest|würdest) du\b", said)))


def shape_wish(text: str) -> tuple[str, tuple[str, ...]] | None:
    """How his shape shall change: "back", "bigger", "smaller", "ask" (into what?) or "new", and what of him: "brain", "core" or both."""
    said = plain(text)
    if not is_order(text, said) or re.search(IN_IT, said) or MINE.search(said) and not BUILD.search(said):
        return None
    if re.search(r"\bich (?:will|möchte|hätte gern) dass du (?:.* )?(?:aussiehst|bist|wirst)$", said) and re.search(r"\b(?:anders|wie|zu)\b", said):
        return ("ask" if re.search(r"\banders aussiehst$", said) else "new"), ("brain", "core")
    parts = tuple(name for name, words in (("brain", ME), ("core", CORE)) if re.search(rf"\b(?:dein\w*|das|des|vom{'|mein[a-z]*' if name == 'brain' else ''}) (?:\w+ )??{words}\b", said))
    if not parts and re.search(r"\bverwandle?\w* dich\b|\b(?:form|gestalt)\w* dich um\b|\b(?:deine[rn]?|nimm die) (?:form|gestalt)\b|\b(?:du|dich)\b.*\b(?:anders|wie eine?\w*|als) .*(?:aussehen|aussiehst)\b|\bdu sollst (?:anders )?aussehen\b|^werde? (?:bitte )?zu eine[mr]\b", said):
        parts = "brain", "core"
    if not parts:
        return None
    rest = " ".join(SAY.sub(" ", re.sub(YOURS, " ", said)).split())
    if BACK.search(said):
        return "back", parts
    if re.search(rf"\b(?:form|gestalt) (?:von|eine[sr]|des) (?!dein|{ME}|{CORE})\w+", said) or INTO.search(rest) and (re.search(r"\b(?:zu[mr]?|in|als|wie|aus|ver\w+|form|gestalt|soll\w*|ist|wird)\b", said) or re.search(r"\b(?:will|möchte|hätte)\b", said) and not NO_SHAPE.search(said)) or LOOKS.search(rest):
        return "new", parts
    if hit := re.fullmatch(r"(?:(?:mach|mal|bitte|soll|noch|viel|etwas|ein|bisschen|wenig|ganz|sein|werden|kannst|du|machen) )*(?:(grösser|gross|riesig)|kleiner|klein|winzig)(?: (?:sein|werden|machen))?", rest):
        return ("bigger" if hit[1] else "smaller", parts) if "kugel" not in said else None
    is_bare_order = re.fullmatch(r"(?:(?:jarvis|bitte|mal|jetzt|kannst|könntest|sollst|du|ich|will|möchte|dass|auch|doch|um|neu|zu|(?:ver|um)?(?:änder|bau|gestalt|form)\w*) ?)+", rest)  # "Bau dein Gedächtnis um", and nothing about into what
    return ("ask", parts) if is_bare_order or re.search(r"\b(?:form|gestalt|\w*form(?:en|st)|umbau\w*|anders|andere\w*|ander\w* aussehen)\b", said) else None


def touch_up(text: str) -> bool:
    """A word about the shape he has just built: "Mach die Flügel größer", "Gib ihm längere Hörner", "Der Kopf ist zu klein"."""
    said = plain(text)
    if re.search(r"\b(?:schrift\w*|fenster|kugel|uhr|bild\w*|foto|karte|video|musik|licht\w*|ton|lampe\w*|heizung|knöpfe|buttons?|text|\w*stimme|browser|chrome|dich|dein\w*)\b", said):
        return False
    return bool(re.search(r"^(?:jarvis )?(?:bitte )?(?:mach|gib|setz|lass|füg|nimm)\w* .*\b(?:grösser\w*|grosse\w*|kleiner\w*|länger\w*|kürzer\w*|dicker\w*|dünner\w*|breiter\w*|schmaler\w*|höher\w*|spitzer\w*|runder\w*|mehr|noch eine?\w*|weg|dazu|hinzu)\b|"
                          r"^(?:(?:der|die|das) \w+|er|sie) (?:ist|sind|hat|haben|braucht|brauchen)\b.*\b(?:zu (?:gross\w*|klein\w*|lang\w*|kurz\w*|dick\w*|dünn\w*|breit\w*|schmal\w*|hoch|rund\w*|eckig\w*|wenig\w*|viele?)|kein\w*)\b", said))


def goal(text: str) -> bool:
    """Whether this answers "In welche Form?": "in ein Herz", "Drache"."""
    said = plain(text)
    if text.strip().endswith("?") or not 0 < len(said.split()) <= 25 or re.match(r"(?:nein|nee|nichts|egal|vergiss\w*|abbrechen|stopp?|lass\w*|gar nicht|keine|öffne|starte|spiel\w*|zeig\w*)\b", said):
        return False
    return bool(re.match(r"(?:(?:mach|nimm|verwandle|ich will|ich möchte|ich hätte gern|(?:es|sie|er|das) soll) )?(?:es |das |dich |daraus )?(?:in|zu[mr]?|wie|als|eine?[mnr]?)\b", said)) or len(said.split()) < 4


def change_wish(text: str) -> bool:
    """Anything else about himself: "Lass deine Ringe schneller drehen", "Bau dich um", "Dein Gehirn soll pulsieren"."""
    said = plain(text)
    if not is_order(text, said) or re.search(rf"\bin dein\w* (?:\w+ )?{ME}\b", said) or re.search(rf"^(?:mach|öffne|schliess\w*) (?:dein\w*|das) (?:{ME}|{CORE}|licht\w*) (?:auf|zu|an|aus|weg)$", said):
        return False
    return bool(re.search(r"\b(?:änder|bau|programmier|gestalt|veränder)\w* dich\b(?! ein)|\b(?:kannst|könntest|sollst) du dich (?:\w+ )?(?:um\w+|ver\w+|ändern)\b|\bdich (?:selbst )?(?:um\w+|zu verändern|verändern|ändern)\b|\b(?:füg|bau|programmier)\w* .*\bdein\w* (?:fenster|oberfläche)\b", said) or re.search(r"\bdein\w*\b", said) and PART.search(said))


def is_bare(text: str) -> bool:
    """"Bau dich um", and nothing about what shall be different."""
    return not re.sub(r"\b(?:jarvis|bitte|mal|jetzt|kannst|könntest|du|ich|will|möchte|dass|dich|selbst|selber|auch|doch|um|etwas|was|anders|zu|(?:ver|um)?(?:änder|bau|programmier|gestalt)\w*)\b|\W", "", text.casefold())


# ---- A new shape.

FUNCTIONS = """- ball(x, y, z, rx, ry, rz, {turn: [ax, ay, az]}): middle, then radii, then degrees around x, y, z. One radius alone makes a round ball.
- box(x, y, z, hx, hy, hz, {turn}): middle, then half of each edge.
- cone(x, y, z, rx, h, rz, {top: 0, turn}): stands upright, h is half its height. top 0 is a point, 1 a cylinder. turn [180, 0, 0] sets it on its point.
- ring(x, y, z, rx, ry, thick, {turn}): faces the viewer, thick is the radius of the tube.
- tube([[x, y, z], ...], thick, end): a smooth tube through these points, for tails, arms, necks, cables. end: how thick it is at its end.
- surface((u, v) => [x, y, z], count): any surface at all from a formula, u and v run from 0 to 1. For wings, waves, shells, everything that is not a simple solid.
- cloud([[x, y, z], ...], wide, end, count): count dots scattered softly around a way through these points, dense in the middle; one point alone makes a round cloud. wide and end: how far it spreads at the start and at the end. For arms of a galaxy, smoke, flames, fur, nebulae.
- dots([[x, y, z], ...]): single points, as many as you like, for stars, dust, letters, patterns.
- both((s) => { ... }): runs twice, with s = -1 and s = 1. For everything that comes in pairs: ball(s * 0.3, ...), turn: [0, 0, s * 20]."""
SHAPE_RULES = """[A skill for Jarvis himself]
Build a new shape for a part of Jarvis. It is shown as a glowing cloud of golden dots in space that turns slowly; his memories lie in it as lights.
The user's wish: {order}
Take all the time you need. It counts only that everybody who sees it knows at once what it is, and that it looks good.

Write two files, directly in the current folder.
skill.json: {"name": "NAME", "kind": "shape", "of": {parts}, "does": "Meine Form: NAME.", "called": ["name"]}
 NAME: what it is now, taken from the wish, one or two German words. "of" stays as it is here. called: lower case German names for the thing.
shape.js: a plain JavaScript program, no imports. x runs to the right, y UP, z towards the viewer. The figure faces the viewer or stands sideways, whichever shows it better. Use about -1 to 1 on every axis; the size is fitted afterwards. Ready for you, never write them yourself:
{functions}
All of Math is there, and loops and functions. At most 150 solids, 30000 dots and 16000 letters.

How to do it well:
1. First write into plan.md what makes this thing unmistakable: the outline from the front and from the side, the five to ten parts, the proportions.
2. Then shape.js. Exaggerate what is typical, leave out what is tiny. Parts touch or overlap, nothing floats by accident. It is transparent: only outlines are seen well, so details have to stick out.
3. look_at_page("shape.js") shows it from the front, turned and from the side. Compare it with plan.md like a strict customer. Name what is wrong, repair it, look again. Do that at least three times.
4. Call finish when a stranger would say the right word for it.

An example, a cat's head:
{example}
{before}"""
EXAMPLE = """ball(0, 0, 0, 0.66, 0.56, 0.5);
both((s) => {
  cone(s * 0.42, 0.58, 0, 0.22, 0.27, 0.13, { turn: [0, 0, -s * 14] }); // ears
  ball(s * 0.26, 0.1, 0.44, 0.11, 0.13, 0.08); // eyes
  ball(s * 0.12, -0.2, 0.46, 0.14, 0.1, 0.1); // cheeks
  for (const i of [-1, 0, 1]) tube([[s * 0.4, -0.14 + i * 0.05, 0.4], [s * 0.95, -0.14 + i * 0.16, 0.4]], 0.012, 0.004); // whiskers
});
ball(0, -0.09, 0.54, 0.06, 0.04, 0.05); // nose"""
USUAL = """both((s) => {
  ball(0, 0.02, s * 0.39, 1, 0.6, 0.37); // the two halves, seen from the side
  ball(-0.2, -0.17, s * 0.5, 0.58, 0.27, 0.25);
  ball(0.63, -0.34, s * 0.2, 0.35, 0.27, 0.32);
});
ball(0.33, -0.6, 0, 0.13, 0.42, 0.13); // the stem"""
MOST_SOLIDS, MOST_DOTS, MOST_LETTERS = 150, 30_000, 16_000  # letters: the program goes along with the next order, and Windows takes only 32000 in one


def shape_order(order: str, parts: tuple[str, ...], now: str = "", name: str = "") -> str:
    """now, name: the program of the shape he has, so that "Mach die Flügel größer" changes that one."""
    before = f"\nThis is what he looks like now. If the user only wants something about it changed, keep the rest{f' and the name {name}' if name else ''}:\n{now or USUAL}"
    fill = {"order": order, "parts": json.dumps(list(parts)), "functions": FUNCTIONS, "example": EXAMPLE, "before": before}
    return re.sub(r"\{(order|parts|functions|example|before)\}", lambda hit: fill[hit[1]], SHAPE_RULES)


def read_order(text: str) -> dict:
    """What shape_order was given, for the own model, which goes another way (shaper.py)."""
    wish = re.search(r"(?s)The user's wish: (.*?)\nTake all the time", text)[1]
    before = re.search(r"(?s)\nThis is what he looks like now\. [^\n]*?keep the rest(?: and the name ([^\n]*))?:\n(.*)", text)
    return {"wish": wish, "parts": json.loads(re.search(r'"of": (\[.*?\])', text)[1]), "name": before[1] or "Form", "program": "" if before[2] == USUAL else before[2]}


# What shape.js finds ready, as properties of the window: a program may give its own things the same names.
# No comments with two strokes in here: it becomes a single line.
READY = """<script>(() => {
const made = { solids: [], dots: [] };
const solid = (kind) => (x, y, z, a, b = a, c = a, more = {}) => {
  if (typeof b === "object") { more = b; b = c = a; }
  const one = { kind, at: [x, y, z], size: [a, b, c], turn: more.turn || [0, 0, 0] };
  if (more.top !== undefined) one.top = more.top;
  if (![...one.at, ...one.size, ...one.turn, one.top ?? 0].every(Number.isFinite)) throw new Error(`${kind}(${[x, y, z, a, b, c].join(", ")}): something in it is not a number`);
  made.solids.push(one);
};
const ball = solid("ball"), box = solid("box"), cone = solid("cone"), ring = solid("ring");
const both = (make) => { make(-1); make(1); };
const dots = (list) => { for (const p of list) made.dots.push([p[0], p[1], p[2], p[3] ?? 0, p[4] ?? 0, p[5] ?? 0]); };
function surface(at, count = 2500) {
  const high = Math.max(2, Math.round(Math.sqrt(count))), e = 1e-3;
  for (let i = 0; i < high; i++) for (let k = 0; k < high; k++) {
    const u = (i + 0.5) / high, v = (k + (i % 2 ? 0.75 : 0.25)) / high, p = at(u, v), a = at(u + e, v), b = at(u, v + e);
    const s = [0, 1, 2].map((n) => a[n] - p[n]), t = [0, 1, 2].map((n) => b[n] - p[n]);
    const n = [s[1] * t[2] - s[2] * t[1], s[2] * t[0] - s[0] * t[2], s[0] * t[1] - s[1] * t[0]], long = Math.hypot(...n) || 1;
    made.dots.push([...p, ...n.map((x) => x / long)]);
  }
}
const about = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(6.2832 * Math.random()) / 2;
const along = (points, t) => { const i = Math.min(points.length - 2, Math.floor(t)), f = t - i, get = (k) => points[Math.max(0, Math.min(points.length - 1, k))], [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)];
  return [0, 1, 2].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * f + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * f * f + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * f ** 3)); };
function cloud(points, wide, end = wide, count = 2000) {
  if (!points.length) throw new Error("cloud needs at least one point");
  for (let i = 0; i < count; i++) { const f = Math.random(), p = points.length > 1 ? along(points, f * (points.length - 1)) : points[0], r = wide + (end - wide) * f; made.dots.push([...p.map((v) => v + about() * r), 0, 0, 0]); }
}
function tilt(degrees) {
  const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), turn = (x, y, z) => [x, y * c - z * s, y * s + z * c];
  made.dots = made.dots.map(([x, y, z, ...n]) => [...turn(x, y, z), ...turn(...n)]);
}
function tube(points, thick, end = thick) {
  if (points.length < 2) throw new Error("tube needs at least two points");
  const way = (t) => along(points, t);
  let long = 0;
  for (let i = 0; i < 40; i++) long += Math.hypot(...way((i + 1) / 40 * (points.length - 1)).map((v, k) => v - way(i / 40 * (points.length - 1))[k]));
  const mean = Math.max(0.004, (thick + end) / 2), around = Math.max(5, Math.min(40, Math.round(mean * 6.28 / 0.022))), many = Math.max(12, Math.min(260, Math.round(long / 0.018)));
  for (let i = 0; i < many; i++) {
    const t = (i + 0.5) / many * (points.length - 1), p = way(t), q = way(Math.min(points.length - 1, t + 0.01)), o = way(Math.max(0, t - 0.01)), d = q.map((v, k) => v - o[k]), l = Math.hypot(...d) || 1, w = d.map((v) => v / l);
    const h = Math.abs(w[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], a = [w[1] * h[2] - w[2] * h[1], w[2] * h[0] - w[0] * h[2], w[0] * h[1] - w[1] * h[0]], m = Math.hypot(...a) || 1, s = a.map((v) => v / m);
    const r = [w[1] * s[2] - w[2] * s[1], w[2] * s[0] - w[0] * s[2], w[0] * s[1] - w[1] * s[0]], wide = thick + (end - thick) * (i + 0.5) / many;
    for (let k = 0; k < around; k++) { const x = (k + i % 2 / 2) / around * 6.2832, n = [0, 1, 2].map((j) => s[j] * Math.cos(x) + r[j] * Math.sin(x)); made.dots.push([...p.map((v, j) => v + n[j] * wide), ...n]); }
  }
}
Object.assign(window, { ball, box, cone, ring, tube, surface, cloud, dots, both, tilt });
onerror = (message, _, line) => { parent.postMessage({ failed: message + " (line " + (line - 1) + " of shape.js)" }, "*"); };
addEventListener("load", () => { try { parent.postMessage({ made: JSON.stringify(made) }, "*"); } catch (e) { parent.postMessage({ failed: String(e) }, "*"); } });
})();</script><script>"""
RUN = """<!DOCTYPE html><meta charset="utf-8"><pre id="found" hidden></pre><script>
addEventListener("message", ({ data }) => { const e = document.querySelector("#found"); if (data.failed) e.textContent = JSON.stringify({ failed: String(data.failed) }); else if (data.made && !e.textContent) e.textContent = data.made; });
const f = document.createElement("iframe"); f.sandbox = "allow-scripts"; f.srcdoc = PAGE; document.documentElement.append(f);
</script>"""
# The same dots as in the window: from the front, turned, and from the side.
VIEW = """<!DOCTYPE html><meta charset="utf-8"><style>body { margin: 0; background: #141518; color: #a8967e; font: 15px sans-serif; } canvas { display: block; }</style><canvas width="1500" height="560"></canvas><script>
SHAPE
const { dots } = makeShape(GIVEN), pen = document.querySelector("canvas").getContext("2d");
[[0, "front"], [0.7, "turned"], [1.57, "side"]].forEach(([yaw, name], nth) => {
  const c = Math.cos(yaw), s = Math.sin(yaw), cu = Math.cos(0.14), su = Math.sin(0.14);
  pen.globalCompositeOperation = "source-over"; pen.fillStyle = "#a8967e"; pen.fillText(name, 20 + nth * 500, 24); pen.globalCompositeOperation = "lighter";
  for (const dot of dots) {
    const { p: [x, y, z], facing: [a, b, d] } = dot;
    const deep = z * c - x * s, front = (d * c - a * s) * cu - b * su, near = 1 / (1 - deep * 0.18);
    pen.fillStyle = `rgba(255,176,96,${Math.min(0.85, 0.04 + 0.115 * Math.floor(glow(dot, front)))})`;
    pen.fillRect(250 + nth * 500 + (x * c + z * s) * 215 * near, 285 + (y * cu + deep * su) * 215 * near, 1.8 * near, 1.8 * near);
  }
});
</script>"""


def numbers(given: dict) -> dict:
    """What a shape leaves behind: solids and dots, nothing but numbers that make sense. ValueError says what is wrong."""
    solids, dots = given.get("solids"), given.get("dots")
    if not isinstance(solids, list) or not isinstance(dots, list) or not solids and len(dots) < 100:
        raise ValueError("shape.js builds nothing. Call ball, box, cone, ring, tube, surface or dots at the top level")
    if len(solids) > MOST_SOLIDS:
        raise ValueError(f"{len(solids)} solids are too many, {MOST_SOLIDS} are the most")
    if len(dots) > MOST_DOTS:  # fewer of them everywhere, the shape stays
        dots = [dots[i * len(dots) // MOST_DOTS] for i in range(MOST_DOTS)]

    def three(values, few: float = -1e4) -> list[float]:
        found = [float(v) for v in values]
        if len(found) != 3 or not all(math.isfinite(v) and abs(v) <= 1e4 for v in found):
            raise ValueError("a number is missing or endless")
        return [round(max(few, v), 4) for v in found]

    try:
        clean = [{"kind": {"ball": "ball", "box": "box", "cone": "cone", "ring": "ring"}[one["kind"]], "at": three(one["at"]), "size": three([abs(v) for v in one["size"]], 0.005), "turn": three(one["turn"]),
                  **({"top": min(1.0, max(0.0, float(one["top"])))} if one.get("top") is not None else {})} for one in solids]
        return {"solids": clean, "dots": [[*three(dot[:3]), *three(dot[3:6])] for dot in dots]}
    except (TypeError, KeyError, ValueError) as exc:
        raise ValueError(f"shape.js leaves something that is no number: {exc}. Look for a division by 0 or a missing value") from None


def run_shape(program: str, run_browser) -> dict:
    """The numbers a shape.js leaves, run in a closed frame of a browser without a window and without internet."""
    if len(program) > MOST_LETTERS:
        raise ValueError(f"shape.js has {len(program)} letters, {MOST_LETTERS} are the most. Use loops and functions")
    page = "<!DOCTYPE html>" + READY.replace("\n", " ") + "\n" + program.replace("</", "<\\/") + "\n</script>"
    with tempfile.TemporaryDirectory() as home:
        trial = Path(home) / "trial.html"
        trial.write_text(RUN.replace("PAGE", json.dumps(page).replace("</", "<\\/")), encoding="utf-8")
        shown = run_browser(trial, "--disable-features=IsolateSandboxedIframes", "--virtual-time-budget=8000", "--dump-dom")
    hit = re.search(r'<pre id="found"[^>]*>(\{.*?\})</pre>', shown, re.S)
    if not hit:
        raise ValueError("shape.js did not come to an end, perhaps an endless loop")
    found = json.loads(hit[1].replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&"))
    if "failed" in found:
        raise ValueError(f"shape.js failed: {found['failed']}")
    return numbers(found)


def view(shape: dict) -> str:
    """A page that shows a shape from three sides."""
    return VIEW.replace("SHAPE", (UI / "shape.js").read_text(encoding="utf-8").replace("export ", "")).replace("GIVEN", json.dumps(shape))


# ---- Everything else: the files of the window itself.

CHANGE_RULES = """[A change of Jarvis himself]
You are Jarvis, and you change yourself. The files of your own window lie in the folder ui: a page without any framework.
The user's wish: {order}
Take all the time you need. It is finished when exactly this wish is fulfilled, looks good, and everything else still works as before.

- ui/orb.js draws the core's instruments, rings, panels and the memory (the brain) on a 2D canvas. MOODS says how fast and bright he is in each state, paint() draws every picture, drawCortex and drawMemory draw the brain.
- ui/core.js draws the glowing core with shaders: SCENE is the metal, the rings and the light, DUST the golden veils. ui/shape.js is the shape of the brain.
- ui/index.html is everything else: the look (style), the buttons, the texts, listening and speaking.

How to do it:
1. find("words") shows where something is, read_file(name, line) reads from that line on. Understand the place before you change it.
2. change_file(name, old, new) replaces one piece. old has to be copied exactly and must be there only once. Change as little as possible, in the style of the code around it.
3. look_at_page("ui/index.html") starts you with your change and shows a picture and every error. look_at_page("ui/index.html", state="speak") shows you while you speak; there is also "listen", "think" and "memory" (inside the brain). Look at everything your change could touch.
4. Compare with the wish like a strict customer, improve it, look again, then call finish.

Leave alone what asks the user for permission (#approve, /decide) and add nothing that loads or sends anything. Smooth movement: nothing heavy in every picture, no more than a few thousand things."""
ASKS = re.compile(r"approve|#yes|#no\b|/decide|decided|asking|#detail|#what\b")
OUTSIDE = re.compile(r"(?:\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|\bimport\s*\(|https?://|\beval\s*\(|new\s+Function|new\s+Worker|\bopen\s*\(|<script|<iframe|url\s*\(|innerHTML|\.cookie|toBall\s*\(|getUserMedia)[^\n]{0,40}")
FILES = ("index.html", "orb.js", "core.js", "shape.js")


def change_order(order: str) -> str:
    return CHANGE_RULES.replace("{order}", order)


class Faces:
    """What he changed about his window. home/<number> holds the changed files and base.json: the originals they were made from."""

    def __init__(self, home: Path):
        self.home, self.file, self.shown_at = home, home / "now.json", 0.0  # shown_at: when a new one was loaded that has not answered yet

    def now(self) -> dict:
        """number: which one is worn, 0 for the original. older: what "rückgängig" goes back to. is_sure: it has run once."""
        try:
            return {"number": 0, "older": [], "is_sure": True, "at": 0.0} | json.loads(self.file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"number": 0, "older": [], "is_sure": True, "at": 0.0}

    def keep(self, **what) -> None:
        self.home.mkdir(parents=True, exist_ok=True)
        draft = self.home / "now.tmp"
        draft.write_text(json.dumps({**self.now(), **what}), encoding="utf-8")
        draft.replace(self.file)

    def path(self, name: str) -> Path | None:
        """His own version of a file. None: the original, also when an update has changed that since."""
        number = self.now()["number"]
        if not number or name not in FILES:
            return None
        folder = self.home / str(number)
        try:
            base = json.loads((folder / "base.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        return folder / name if all(base.get(f) == mark(UI / f) for f in FILES) and (folder / name).is_file() else None

    def prepare(self, folder: Path) -> None:
        """A copy for the maker: he goes on from how he looks now."""
        shutil.copytree(UI, folder / "ui", dirs_exist_ok=True)
        for name in FILES:
            if own := self.path(name):
                shutil.copyfile(own, folder / "ui" / name)

    def install(self, folder: Path) -> None:
        """Only after the user's yes."""
        check_change(folder)
        now = self.now()
        number = max([0, *(int(p.name) for p in self.home.glob("*") if p.name.isdigit())]) + 1
        target = self.home / str(number)
        target.mkdir(parents=True)
        for name in FILES:
            if (folder / "ui" / name).read_bytes() != (UI / name).read_bytes():
                shutil.copyfile(folder / "ui" / name, target / name)
        (target / "base.json").write_text(json.dumps({f: mark(UI / f) for f in FILES}), encoding="utf-8")
        self.keep(number=number, older=[*now["older"], now["number"]][-20:], is_sure=False, at=time.time())

    def back(self) -> bool:
        """The one before. False: there is none."""
        now = self.now()
        if not now["number"]:
            return False
        *older, last = now["older"] or [0]
        self.keep(number=last, older=older, is_sure=True, at=time.time() if last else 0.0)
        return True

    def reset(self) -> bool:
        had = bool(self.now()["number"])
        self.keep(number=0, older=[], is_sure=True, at=0.0)
        return had


def mark(file: Path) -> str:
    return hashlib.sha256(file.read_bytes()).hexdigest()


def questions(folder: Path) -> list[str]:
    """Every line that has to do with asking the user for permission."""
    return [line for name in FILES for line in (folder / name).read_text(encoding="utf-8").splitlines() if ASKS.search(line)]


def check_change(folder: Path) -> None:
    """ValueError says what must not be, for the model. The user says yes or no to things here, that stays as it is."""
    ui = folder / "ui"
    if missing := [name for name in FILES if not (ui / name).is_file()]:
        raise ValueError(f"{', '.join(missing)} is gone")
    if questions(ui) != questions(UI):
        raise ValueError("You changed something about the question for permission (approve, decide). Put these lines back exactly as they were")
    if all((ui / name).read_bytes() == (UI / name).read_bytes() for name in FILES):
        raise ValueError("Nothing is different yet")
    known = {hit[0] for name in FILES for hit in OUTSIDE.finditer((UI / name).read_text(encoding="utf-8"))}
    if new := next((hit[0] for name in FILES for hit in OUTSIDE.finditer((ui / name).read_text(encoding="utf-8")) if hit[0] not in known), None):
        raise ValueError(f"Nothing new may load or send anything, take this out or put it back as it was: {new}")


SAMPLE = {"nodes": [{"path": f"n{i}", "title": f"Notiz {i}", "folder": f"Ordner {i % 6}"} for i in range(260)], "edges": [{"from": f"n{i}", "to": f"n{(i * 7) % 260}"} for i in range(260)]}
EVENTS = {"actions": [], "reminders": [], "work": None, "mind": {"id": "own", "name": "Jarvis", "color": "#ffd993", "hud": True}, "skills": [], "css": "", "shapes": {}, "ready": True, "cards": [], "spots": {}}
OTHERS = {"/tasks": {"tasks": [], "reminders": []}, "/works": {"works": []}, "/names": {"names": []}, "/near": {"minds": []}}
# The picture is taken between two frames, so what was drawn has to stay.
SPY = """<script>{ const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, more) { return get.call(this, kind, { ...more, preserveDrawingBuffer: true }); }; }
onerror = (m, f, line) => fetch("/failed", { method: "POST", body: m + " (" + String(f).split("/").pop() + ", line " + line + ")" });
onunhandledrejection = (e) => fetch("/failed", { method: "POST", body: String(e.reason?.stack || e.reason).slice(0, 600) });</script>"""


def try_change(folder: Path, run_browser, shot: Path, state: str = "idle") -> list[str]:
    """Start the changed window as it is, against a pretended Jarvis. Returns what went wrong and leaves a picture."""
    failed, asked = [], []

    class Pretended(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **more):
            super().__init__(*args, directory=str(folder / "ui"), **more)

        def log_message(self, *args):
            pass

        def send(self, body: bytes, kind: str = "application/json"):
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            if self.path == "/failed":
                failed.append(body.decode("utf-8", "replace"))
            self.send(b"{}")

        def do_GET(self):
            path = urlsplit(self.path).path
            if path in {"/", "/index.html"}:
                page = (folder / "ui" / "index.html").read_text(encoding="utf-8")
                begin = page.index("<head>") + 6
                # The states come from outside: the module keeps them to itself.
                page = page.replace("function setState(next) {", "addEventListener('pretend', (e) => setState(e.detail)); function setState(next) {", 1)
                after = {"idle": "", "memory": 'document.querySelector("#memory").click();'}.get(state, f'dispatchEvent(new CustomEvent("pretend", {{ detail: "{state}" }}));')
                return self.send((page[:begin] + SPY.replace("\n", " ") + f"<script>setTimeout(() => {{ {after} }}, 4500); new Image().src = '/wait';</script>" + page[begin:]).encode(), "text/html; charset=utf-8")
            if path == "/wait":  # the browser takes the picture when everything is loaded: this comes last, whatever the speed of the computer
                time.sleep(8)
            if path == "/events":
                asked.append(1)
                return self.send(json.dumps(EVENTS).encode())
            if path in {"/memory", "/ball"}:
                return self.send(json.dumps(SAMPLE if path == "/memory" else {"number": 0, "state": "none"}).encode())
            if (folder / "ui" / path.lstrip("/")).is_file():
                return super().do_GET()
            return self.send(json.dumps(OTHERS.get(path, {})).encode())

    if state not in {"idle", "listen", "think", "speak", "memory"}:
        raise ValueError('state has to be "idle", "listen", "think", "speak" or "memory"')
    shot.unlink(missing_ok=True)
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Pretended) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        run_browser(f"http://127.0.0.1:{server.server_port}/", "--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE 127.0.0.1", "--enable-unsafe-swiftshader", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream",
                    "--window-size=1280,860", f"--screenshot={shot}")
        server.shutdown()
    problems = list(dict.fromkeys(failed))[:6]
    if not asked:
        problems.append("The window did not start at all, most likely a mistake in the syntax")
    if not shot.is_file():
        problems.append("There is no picture of it")
    return problems
