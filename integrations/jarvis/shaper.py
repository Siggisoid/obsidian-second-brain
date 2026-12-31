# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Builds any shape for Jarvis with his own language model, on a fixed way: a small model gets lost with free tools.

It thinks about the thing, writes several drafts from scratch, compares their pictures two at a time, improves the
best one, and always ends with the best it had. make.py starts it, himself.py runs the programs.
"""

import base64
import json
import re
import time
from pathlib import Path

import himself

DRAFTS, BETTER = 4, 4  # so many from scratch, then so many tries to improve the best
MINUTES = 40


def answer_with(**kinds) -> dict:
    return {"type": "object", "properties": {name: {"type": kind} for name, kind in kinds.items()}, "required": list(kinds)}


GUESSED = {"type": "object", "properties": {"guesses": {"type": "array", "items": {"type": "string"}}}, "required": ["guesses"]}
PLAN = """The memory of an assistant called Jarvis is shown as a figure of glowing golden dots in space. The user wants it to look like something else. His words (German):
{wish}
{now}
thing: only the thing it shall look like, one to four English words, for example "a sitting cat". Never "memory" or "brain" when he only says what of Jarvis shall change.
name: the same as one or two German words, for example "Katze".
look: what makes this thing unmistakable for somebody who sees nothing but glowing dots: the outline, the five to ten parts, where each one sits, how large it is compared with the whole, and from which side it is recognised best. If the user names details, all of them belong in here.
is_solid: true if it has a skin like an animal, a car or a house. false if it is a cloud, light, many small things or a pattern."""
CHANGE = """This is the program of the figure he has now, called {name}:
{program}
is_change: true if he only wants something about this figure changed and it stays the same thing, false if he wants another thing."""
PROGRAM = """Write a JavaScript program that builds this figure out of glowing golden dots in space: {thing}
What the user said (German): {wish}
What makes it unmistakable: {look}

x runs to the right, y UP, z towards the viewer. The viewer looks from the front, the figure turns slowly around y. Let the side that shows it best face the viewer. Use about -1 to 1 on every axis; the size is fitted afterwards. These are there already, never write them yourself and never call a variable like one of them:
{functions}
Math is there, and loops and functions. At most 150 solids, 25000 dots and 12000 letters.

{advice}

How the functions are used, on something else:
{example}

Answer with the whole program for "{thing}" in one code block and nothing else."""
SOLID = """This one has a skin: build it from ball, box, cone, ring, tube and surface. Get the big proportions right first, then the parts that give it away. Exaggerate what is typical, leave out what is tiny.
Parts touch or overlap, nothing floats by accident. It is transparent, only outlines are seen well: details have to stick out of the outline. Thin things like wings, ears and leaves are surfaces or flat solids."""
LOOSE = """This one has no skin: build it with cloud and dots, with loops and formulas. It has to look rich and natural: soft edges, dense where it is bright, thin where it fades out. Never bare thin lines or perfect circles, unless the thing itself is made of them.
Something flat and round stands upright in x and y, so that the viewer sees its face and not its edge. Do not forget the third dimension: seen from the side it must not be a flat sheet of equal thickness."""
SMOKE = """// a whirl of smoke with four arms, upright, so that the viewer looks into it
const arms = 4;
for (let arm = 0; arm < arms; arm++) {
  const way = [];
  for (let i = 0; i <= 24; i++) { // outwards from the middle, and around it once
    const t = i / 24, angle = arm / arms * 2 * Math.PI + t * 5.5, far = 0.08 + 0.9 * t;
    way.push([Math.cos(angle) * far, Math.sin(angle) * far, 0]);
  }
  cloud(way, 0.05, 0.13, 3500); // soft and wide: narrow inside, spread out at the end
}
cloud([[0, 0, 0]], 0.22, 0.22, 3000); // the thick middle, a ball
const sparks = [];
for (let i = 0; i < 1500; i++) { // single sparks everywhere, fewer outside
  const far = Math.random() ** 0.7, angle = Math.random() * 2 * Math.PI;
  sparks.push([Math.cos(angle) * far, Math.sin(angle) * far, (Math.random() - 0.5) * 0.25 * (1.2 - far)]);
}
dots(sparks);"""
GUESS = """The picture shows one and the same figure of glowing dots three times: from the front, turned, and from the side. What is it? guesses: your three best guesses, the best one first, a few words each."""
FAULTS = """The picture shows one figure of glowing dots three times: from the front, turned, and from the side. It shall be: {thing}. The user said: {wish}
It should have: {look}
Somebody who did not know that took it for: {guesses}
is_clear: true if one of these guesses means the same as "{thing}".
faults: the two or three worst faults of the shape and exactly what to change: which part, where, how much larger or smaller, what is missing, what does not belong there. Nothing about colour or background."""
WHICH = """Both pictures show a figure of glowing dots from the front, turned, and from the side. Both shall be: {thing}. The user said: {wish}
Which one is the better {thing}? What counts: a stranger knows at once what it is, the proportions are right, nothing is missing, nothing odd is in it, and it looks rich and beautiful.
why: the difference in one sentence. better: 1 for the first picture or 2 for the second."""


def fill(text: str, **more: str) -> str:
    return re.sub(r"\{(\w+)\}", lambda hit: str(more[hit[1]]), text)


def lies_flat(made: dict) -> bool:
    """Free dots like a plate on a table: from the front nothing but its edge is seen."""
    if made["solids"]:
        return False
    x, y, z = ((ordered := sorted(dot[k] for dot in made["dots"]))[len(ordered) * 95 // 100] - ordered[len(ordered) * 5 // 100] for k in range(3))
    return y < 0.45 * min(x, z)


class Shaper:
    def __init__(self, folder: Path, ask, run_browser, step):
        """ask(messages, schema or None) returns the words of the language model, step(text) tells the user what is going on."""
        self.folder, self.ask, self.browser, self.step = folder, ask, run_browser, step
        self.about: dict = {}
        self.nth = 0
        self.until = 0.0  # whoever makes him wait puts it off

    def answer(self, text: str, schema: dict, *pictures: str) -> dict:
        """Filled fields. A small model breaks off now and then, so it gets three tries."""
        for left in (2, 1, 0):
            try:
                found = json.loads(self.ask([{"role": "user", "content": text, **({"images": list(pictures)} if pictures else {})}], schema))
                return {name: found[name] for name in schema["required"]}
            except (ValueError, KeyError, TypeError):
                if not left:
                    raise

    def draft(self, talk: list[dict]) -> dict | None:
        """One program that runs, with its picture. Three tries, then None."""
        start = talk
        for _ in range(3):
            said = self.ask(talk, None)
            program = max(re.findall(r"```\w*[ \t]*\n(.*?)(?:```|\Z)", said, re.S), key=len, default=said).strip()
            try:
                made = himself.run_shape(program, self.browser)
                if lies_flat(made):
                    program += "\ntilt(55); // it lay flat: now it leans towards the viewer"
                    made = himself.run_shape(program, self.browser)
            except ValueError as exc:
                talk = [*start, {"role": "assistant", "content": f"```js\n{program[:himself.MOST_LETTERS]}\n```"},
                        {"role": "user", "content": f"That does not run: {exc}. Repair it and write the whole program again."}]
                continue
            self.nth += 1
            page, shot = self.folder / ".page.html", self.folder / f"entwurf-{self.nth}.png"
            page.write_text(himself.view(made), encoding="utf-8")
            self.browser(page, "--window-size=1500,560", "--virtual-time-budget=2500", f"--screenshot={shot}")
            if shot.is_file():
                return {"program": program, "nth": self.nth, "picture": base64.b64encode(shot.read_bytes()).decode()}
        return None

    def judge(self, one: dict) -> dict:
        """First without knowing what it shall be: who knows it sees it everywhere."""
        guesses = [str(one) for one in self.answer(GUESS, GUESSED, one["picture"])["guesses"][:3]]
        return {**one, "guesses": guesses, **self.answer(fill(FAULTS, **self.about, guesses="; ".join(guesses)), answer_with(is_clear="boolean", faults="string"), one["picture"])}

    def is_better(self, new: dict, old: dict) -> bool:
        """Asked twice with the pictures swapped: a model likes the first or the last one just for its place."""
        if new["is_clear"] != old["is_clear"]:
            return new["is_clear"]
        first, second = (self.answer(fill(WHICH, **self.about), answer_with(why="string", better="integer"), one["picture"], two["picture"])["better"] for one, two in ((new, old), (old, new)))
        return first == 1 and second == 2

    def keep(self, one: dict, parts: list[str]) -> None:
        name = " ".join(re.sub(r"[^\w\s-]", " ", self.about["name"]).split())[:40] or "Form"
        (self.folder / "shape.js").write_text(one["program"], encoding="utf-8")
        (self.folder / "skill.json").write_text(json.dumps({"name": name, "kind": "shape", "of": parts, "does": f"Meine Form: {name}.", "called": [name.casefold()]}, ensure_ascii=False), encoding="utf-8")

    def next_talk(self, turn: int, order: dict, best: dict | None) -> list[dict]:
        """What the model is asked for the next draft: a new one, his present shape with the change, or the best one improved."""
        is_solid = self.about["is_solid"]
        task = {"role": "user", "content": fill(PROGRAM, **self.about, functions=himself.FUNCTIONS, advice=SOLID if is_solid else LOOSE, example=f"```js\n{himself.EXAMPLE if is_solid else SMOKE}\n```")}
        if turn > DRAFTS and best and (best["is_clear"] or turn % 2):  # nobody knows it yet: every second try is a fresh one
            self.step(f"Ich verbessere den besten Entwurf, Versuch {turn - DRAFTS}")
            program, what = best["program"], (f"This is what your program makes, from the front, turned, and from the side. Somebody who did not know took it for: {'; '.join(best['guesses'])}.\n"
                                              f"What to change: {best['faults']}\nKeep what is good, make it clearly better and richer. Write the whole program again.")
        else:
            self.step(f"Ich baue Entwurf {turn}")
            if not self.about["is_change"]:
                return [task]
            program, what = order["program"], f"That is what he looks like now. The user says: {order['wish']}\nChange exactly that, clearly to be seen, and keep the rest. Write the whole program."
        return [task, {"role": "assistant", "content": f"```js\n{program}\n```"}, {"role": "user", "content": what, **({"images": [best["picture"]]} if best and program == best["program"] else {})}]

    def build(self, order: dict) -> str:
        """order: himself.read_order. Leaves shape.js and skill.json, and returns what Jarvis says about it."""
        self.until, best, turn = time.time() + MINUTES * 60, None, 0
        self.step("Ich überlege, was es ausmacht")
        fields = {"thing": "string", "name": "string", "look": "string", "is_solid": "boolean", **({"is_change": "boolean"} if order["program"] else {})}
        self.about = {"is_change": False, **self.answer(fill(PLAN, wish=order["wish"], now=fill(CHANGE, **order) if order["program"] else ""), answer_with(**fields)), "wish": order["wish"]}
        if self.about["is_change"]:
            self.about["name"] = order["name"]
        while time.time() < self.until and (turn < DRAFTS + BETTER or not best or not best["is_clear"]):
            turn += 1
            if not (new := self.draft(self.next_talk(turn, order, best))):
                continue
            self.step("Ich vergleiche meine Entwürfe")
            try:
                new = self.judge(new)
                is_best = not best or self.is_better(new, best)
            except (ValueError, KeyError, TypeError):  # no judgement to be had: better than nothing, and nothing more
                new, is_best = {"is_clear": False, "guesses": [], "faults": "Make it easier to recognise.", **new}, not best
            if is_best:
                best = new
                self.keep(best, order["parts"])
        if not best:
            raise ValueError("No draft ran")
        return f"Das ist der beste von {self.nth} Entwürfen." if best["is_clear"] else "Ganz zufrieden bin ich noch nicht damit. Sagen Sie mir, was anders sein soll."
