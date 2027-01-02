# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Chess on the screen, in a browser or a program: find the board, read the pieces, work out a move and make it.

The model only says roughly where the board is and names pieces it has never seen. The squares come from the
points of the picture, a piece is known by how it looked at the start of a game, and the move is calculated.
Run as a program it is the calculating part: a position comes in as JSON, a move goes out.
"""

import base64
import json
import re
import shutil
import subprocess
import sys
import time
from collections import Counter
from itertools import permutations
from pathlib import Path

from setup_jarvis import openjarvis_home

CELLS = 24  # a square is looked at as 24 by 24 cells
SAME = 0.3  # how different two pictures of the same piece may be
SETS = 10  # how many kinds of pieces he remembers
THINK = 2.5  # seconds for a move
START = ["rnbqkbnr", "pppppppp", *["........"] * 4, "PPPPPPPP", "RNBQKBNR"]
NAMES = {"k": "king", "q": "queen", "r": "rook", "b": "bishop", "n": "knight", "p": "pawn"}
GERMAN = {"k": "König", "q": "Dame", "r": "Turm", "b": "Läufer", "n": "Springer", "p": "Bauer"}
ORDER = re.compile(r"(?i)\bschach\b(?!matt)|\b(?:mach|mache|spiel|spiele|zieh|ziehe|tu|tue|führ|führe)\b.*\b(?:\w*zug|figur|bauern?|dame|springer|läufer|turm)\b|\b(?:nächste[rn]?|beste[rn]?) zug\b(?! (?:nach|um|von|ab|fährt|geht|kommt))|^(?:jarvis,? )?(?:du bist (?:jetzt )?(?:dran|am zug)|zieh(?:e)?)[.!]?$")
NOT_THIS = re.compile(r"(?i)\b(?:bahn\w*|gleis|bahnhof|fährt|abfahrt|ticket|zugverbindung|regeln?|erklär\w*|geschichte|wer|was|wann|wo|warum|wie|öffne\w*|starte\w*|lad\w*|installier\w*|video|youtube|such\w*)\b")
ON_AND_ON = re.compile(r"(?i)\b(?:partie|weiter|für mich|gegen (?:den |die )?\w+|zu ende|bis)\b|\bspiele? (?:mal |bitte |jetzt )*schach\b")
SITES = re.compile(r"(?i)chess\.com|lichess|chess24|playchess|schach\.de|chesskid|chess\.org|schacharena")
MACHINE = re.compile(r"(?i)\bcomputer\b|\bbots?\b|stockfish|\bki\b|analys|puzzle|rätsel|aufgabe|übung|training|practice|lern")
FAIR = "Das sieht nach einer Partie gegen einen echten Menschen aus, Sir. Da ziehe ich nicht für Sie, das wäre Betrug und kann Ihr Konto kosten. Ist es doch der Computer, sagen Sie: Spiel Schach gegen den Computer."
BOARD = {"type": "object", "required": ["bbox_2d", "bottom", "opponent"], "properties": {
    "bbox_2d": {"type": "array", "items": {"type": "integer"}, "minItems": 4, "maxItems": 4}, "bottom": {"type": "string", "enum": ["white", "black"]}, "opponent": {"type": "string", "enum": ["computer", "person", "unclear"]}}}
KINDS = ["empty", *(f"{color} {name}" for color in ("white", "black") for name in NAMES.values())]
ROWS = {"type": "object", "required": ["rows"], "properties": {"rows": {"type": "array", "minItems": 8, "maxItems": 8, "items": {"type": "array", "minItems": 8, "maxItems": 8, "items": {"type": "string", "enum": KINDS}}}}}
ONE = {"type": "object", "required": ["piece"], "properties": {"piece": {"type": "string", "enum": [*NAMES.values()]}}}

Look = list[int]  # a square without what is behind the piece: the brightness of every cell, -1 where the board shows


def is_order(text: str) -> bool:
    return bool(ORDER.search(text)) and not NOT_THIS.search(text)


# Reading the picture.


class Picture:
    def __init__(self, pixels: bytes, width: int, height: int):
        self.pixels, self.width, self.height = pixels, width, height

    def at(self, x: float, y: float) -> tuple[int, int, int]:
        i = (min(self.height - 1, max(0, int(y))) * self.width + min(self.width - 1, max(0, int(x)))) * 3
        return tuple(self.pixels[i:i + 3])

    def part(self, x: int, y: int, wide: int, high: int) -> tuple[bytes, int, int]:
        x, y = max(0, x), max(0, y)
        wide, high = min(wide, self.width - x), min(high, self.height - y)
        return b"".join(self.pixels[((y + row) * self.width + x) * 3:((y + row) * self.width + x + wide) * 3] for row in range(high)), wide, high


def lines(picture: Picture, along: str, first: int, last: int, begin: int, end: int) -> list[float]:
    """How strongly the picture changes at every column (or row) from first to last, looked at between begin and end."""
    steps = range(begin, end, max(1, (end - begin) // 90))
    found = []
    for i in range(first, last):
        pairs = ((picture.at(i - 1, j), picture.at(i + 1, j)) if along == "x" else (picture.at(j, i - 1), picture.at(j, i + 1)) for j in steps)
        found.append(sum(min(60, sum(map(abs, (a[0] - b[0], a[1] - b[1], a[2] - b[2])))) for a, b in pairs) / len(steps))
    return found


def grids(strength: list[float], first: int, near: float, side: float) -> list[tuple[float, float, float]]:
    """Where nine lines in equal distance fit best: (how well, where the first one is, the distance), the best ones first."""
    found = []
    for quarter in range(round(side / 8 * 4 * 0.9), round(side / 8 * 4 * 1.1) + 1):
        step = quarter / 4
        for start in range(round(near - step * 0.7), round(near + step * 0.7)):
            at = [round(start + k * step) - first for k in range(1, 8)]
            if at[0] >= 1 and at[-1] < len(strength) - 1:
                found.append((sum(strength[i] + max(strength[i - 1:i + 2]) * 0.3 for i in at) - abs(start - near) / step, start, step))
    return sorted(found, reverse=True)[:12]


def corner_color(picture: Picture, x: float, y: float, step: float) -> tuple[int, ...]:
    """The color of an empty part of a square: what most of its corners have. Letters and numbers stand in one or two of them."""
    spots = [picture.at(x + step * a, y + step * b) for a in (0.07, 0.93) for b in (0.07, 0.5, 0.93)]
    return tuple(sorted(c)[len(c) // 2] for c in zip(*spots, strict=True))


def find_grid(picture: Picture, box: list[int]) -> tuple[float, float, float] | None:
    """Where the board is exactly: left, top and the side of one square. box: about where, from 0 to 1000."""
    x1, x2 = (box[i] * picture.width / 1000 for i in (0, 2))
    y1, y2 = (box[i] * picture.height / 1000 for i in (1, 3))
    side = ((x2 - x1) + (y2 - y1)) / 2
    if side < 160 or not 0.75 < (x2 - x1) / max(1, y2 - y1) < 1.33:
        return None
    room = round(side / 8)
    left, right, top, bottom = (round(v) for v in (max(1, x1 - room), min(picture.width - 1, x2 + room), max(1, y1 - room), min(picture.height - 1, y2 + room)))
    across = grids(lines(picture, "x", left, right, round(y1) + room, round(y2) - room), left, x1, side)
    down = grids(lines(picture, "y", top, bottom, round(x1) + room, round(x2) - room), top, y1, side)
    best = (0.0, None)
    for fit_x, x, step in across:
        for fit_y, y, other in down:
            if abs(step - other) > 0.5:
                continue
            colors = [[sum(corner_color(picture, x + c * step, y + r * other, step)) for c in range(8)] for r in range(8)]
            groups = [sorted(colors[r][c] for r in range(8) for c in range(8) if (r + c) % 2 == odd) for odd in (0, 1)]
            light, dark = groups[0][16], groups[1][16]
            good = sum(abs(colors[r][c] - (light, dark)[(r + c) % 2]) < abs(light - dark) * 0.45 for r in range(8) for c in range(8))
            if light - dark > 40 and good >= 50 and (fit := good * 4 + fit_x + fit_y) > best[0]:
                best = fit, (x, y, step)
    return best[1]


def look_at(picture: Picture, x: float, y: float, step: float) -> Look | None:
    """What stands on a square, None if nothing does."""
    behind = corner_color(picture, x, y, step)
    cells, is_free = [], []
    for row in range(CELLS):
        for column in range(CELLS):
            spots = [picture.at(x + step * (0.04 + 0.92 * (column + a) / CELLS), y + step * (0.04 + 0.92 * (row + b) / CELLS)) for a in (0.25, 0.75) for b in (0.25, 0.75)]
            color = [sum(c) / 4 for c in zip(*spots, strict=True)]
            cells.append(round(sum(color) / 3))
            is_free.append(sum(abs(a - b) for a, b in zip(color, behind, strict=True)) < 42)
    # The board is what can be reached from the rim: a white piece on a light square is no hole.
    seen = {i for i in range(CELLS * CELLS) if is_free[i] and (i < CELLS or i >= CELLS * (CELLS - 1) or i % CELLS in {0, CELLS - 1})}
    edge = [*seen]
    while edge:
        i = edge.pop()
        for near in (i - CELLS, i + CELLS, i - 1 if i % CELLS else -1, i + 1 if i % CELLS < CELLS - 1 else -1):
            if 0 <= near < CELLS * CELLS and near not in seen and is_free[near]:
                seen.add(near)
                edge.append(near)
    look = [-1 if i in seen else cells[i] for i in range(CELLS * CELLS)]
    middle = [look[r * CELLS + c] for r in range(5, CELLS - 4) for c in range(6, CELLS - 6)]
    return look if sum(v >= 0 for v in middle) > len(middle) * 0.3 else None


def distance(a: Look, b: Look) -> float:
    """0: the same piece. 1: nothing in common."""
    either, apart = 0, 0.0
    for p, q in zip(a, b, strict=True):
        if p >= 0 or q >= 0:
            either += 1
            apart += 1 if p < 0 or q < 0 else min(1, abs(p - q) / 130)
    return apart / max(1, either)


def brightness(look: Look) -> float:
    shown = [v for v in look if v >= 0]
    return sum(shown) / len(shown)


def is_possible(rows: list[str]) -> bool:
    count = Counter("".join(rows))
    return count["K"] == count["k"] == 1 and count["P"] <= 8 and count["p"] <= 8 and not {"p", "P"} & {*rows[0], *rows[7]} and all(sum(count[c] for c in side) <= 16 for side in ("KQRBNP", "kqrbnp"))


def turned(rows: list[str]) -> list[str]:
    return [row[::-1] for row in rows[::-1]]


class Reader:
    """Knows the pieces by their looks. rows are always as on the picture, the top one first: "K" is a white king, "k" a black one."""

    def __init__(self, think, file: Path | None = None):
        self.think, self.file, self.known = think, file or openjarvis_home() / "chess.json", []
        try:
            self.known = [(piece, look) for piece, look in json.loads(self.file.read_text(encoding="utf-8")) if len(look) == CELLS * CELLS]
        except (OSError, ValueError):
            pass

    def learn(self, rows: list[str], looks: list[list[Look | None]], for_good: bool = True) -> None:
        """for_good: what the model guessed is only kept for this game."""
        for piece in "KQRBNPkqrbnp":  # on a light square and on a dark one
            for odd in (0, 1):
                look = next((looks[r][c] for r in range(8) for c in range(8) if rows[r][c] == piece and (r + c) % 2 == odd), None)
                if look and not any(name == piece and distance(look, other) < SAME / 3 for name, other in self.known):
                    self.known.append((piece, look))
        if not for_good:
            return
        self.known = self.known[-SETS * 24:]
        self.file.write_text(json.dumps(self.known), encoding="utf-8")

    def name(self, look: Look) -> str:
        """Which piece this is, "?" for one he does not know."""
        far, piece = min(((distance(look, other), piece) for piece, other in self.known), default=(1, "?"))
        return piece if far < SAME else "?"

    def read(self, looks: list[list[Look | None]], picture=None) -> list[str] | None:
        """picture: a function that gives a part of the board as a PNG, for the model. Without it only pieces he knows count."""
        for is_begin in (False, True):
            if is_begin and not self.begin(looks):
                break
            rows = ["".join(self.name(look) if look else "." for look in row) for row in looks]
            if "?" not in "".join(rows) and is_possible(rows):
                return rows
        return self.ask(looks, picture) if picture else None

    def begin(self, looks: list[list[Look | None]]) -> bool:
        """At the start of a game, up to two moves later, everybody knows what stands where: that is how he learns new pieces."""
        home = [(r, c) for r in (0, 1, 6, 7) for c in range(8) if looks[r][c]]
        away = sum(bool(looks[r][c]) for r in range(2, 6) for c in range(8))
        if len(home) < 28 or away > 4 or len(home) + away < 31:
            return False
        light = [sum(brightness(looks[r][c]) for r, c in home if r in rows) / sum(r in rows for r, _ in home) for rows in ((0, 1), (6, 7))]
        rows = START if light[1] > light[0] else turned(START)
        still = [[looks[r][c] if r in {0, 1, 6, 7} else None for c in range(8)] for r in range(8)]
        alike = [(still[a][b], still[r][c]) for a, b in home for r, c in home if (a, b) < (r, c) and rows[a][b] == rows[r][c]]
        if sum(distance(one, other) < SAME for one, other in alike) < len(alike) * 0.9:
            return False
        self.learn(rows, still)
        return True

    def ask(self, looks: list[list[Look | None]], picture) -> list[str] | None:
        """There are pieces he has never seen: equal ones are put together first, so that the model has several tries for each."""
        groups: list[list[tuple[int, int]]] = []
        for r, c in ((r, c) for r in range(8) for c in range(8) if looks[r][c]):
            near = min(groups, key=lambda g: distance(looks[r][c], looks[g[0][0]][g[0][1]]), default=None)
            if near and distance(looks[r][c], looks[near[0][0]][near[0][1]]) < SAME:
                near.append((r, c))
            else:
                groups.append([(r, c)])
        if len(groups) < 2:
            return None
        said = self.think([{"role": "user", "content": "A chess board. rows: for each of the 8 rows from top to bottom what stands on its 8 squares from left to right.", "images": [picture()]}], ROWS)["rows"]
        rows = [["."] * 8 for _ in range(8)]
        light = [brightness(looks[g[0][0]][g[0][1]]) for g in groups]
        is_white = [(shade - min(light)) / max(1, max(light) - min(light)) + sum(said[r][c].startswith("white") for r, c in group) / len(group) > 1 for shade, group in zip(light, groups, strict=True)]
        for sort, members in ((str.lower, [g for g, white in zip(groups, is_white, strict=True) if not white]), (str.upper, [g for g, white in zip(groups, is_white, strict=True) if white])):
            sure = {id(g): piece.lower() for g in members if (piece := self.name(looks[g[0][0]][g[0][1]])) != "?"}
            for group in members:
                for r, c in group:
                    rows[r][c] = sort(sure.get(id(group), "?"))
            left = [letter for letter in NAMES if letter not in sure.values()]
            members = [g for g in members if id(g) not in sure]
            if len(members) > len(left):
                return None
            votes = []
            for group in members:
                count = Counter(said[r][c].split()[-1] for r, c in group)
                one = self.think([{"role": "user", "content": "One square of a chess board with one piece on it. Which piece is it?", "images": [picture(*group[0])]}], ONE)["piece"]
                votes.append({letter: count[name] / len(group) + (one == name) * 0.7 - 9 * (letter == "k" and len(group) != 1 or letter == "p" and (len(group) > 8 or any(r in {0, 7} for r, _ in group)) or letter in "qrbn" and len(group) > 4)
                              for letter, name in NAMES.items()})
            best = max(permutations(left, len(members)), key=lambda letters: sum(vote[letter] for vote, letter in zip(votes, letters, strict=True)) + 9 * ("k" in letters))
            for group, letter in zip(members, best, strict=True):
                for r, c in group:
                    rows[r][c] = sort(letter)
        done = ["".join(row) for row in rows]
        if not is_possible(done):
            return None
        self.learn(done, looks, for_good=False)
        return done


# Playing.


def calculate(rows: list[str], side: str, without: list[str], was: list[str], seconds: float = THINK) -> dict:
    """The best move for side ("w" or "b"). rows from the side of white. was: what the board looked like after his moves before, a third time would be a draw. python-chess knows the rules, so this runs as a program of its own."""
    uv = shutil.which("uv")
    if not uv:
        raise RuntimeError("uv is not installed")
    done = subprocess.run([uv, "run", "--no-project", "--with", "chess==1.11.2", "python", __file__], input=json.dumps({"rows": rows, "side": side, "without": without, "was": was, "seconds": seconds}), capture_output=True,
                          encoding="utf-8", timeout=90, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if done.returncode:
        raise RuntimeError(done.stderr.strip()[-300:])
    return json.loads(done.stdout.strip().splitlines()[-1])


class Chess:
    """hands: what steers the computer (pc_actions.PcHands). png(width, height, pixels): makes a picture for the model."""

    def __init__(self, eyes, hands, png, reader: Reader | None = None, calculate=calculate, rest=time.sleep):
        self.eyes, self.hands, self.png, self.calculate, self.rest = eyes, hands, png, calculate, rest
        self.reader, self.grid, self.about = reader or Reader(eyes.think), None, {}
        self.way = "click"

    def find(self) -> bool:
        """Look for the board. The model knows about where it is, the points of the picture say exactly."""
        picture = Picture(*self.hands.sharp())
        self.about = self.eyes.think([{"role": "user", "content": """A screenshot with a chess game.
- bbox_2d: the bounding box of the whole chess board with its 8 by 8 squares, from 0 to 1000. All 0 if there is none.
- bottom: whose pieces belong to the lower side.
- opponent: who plays against the user. computer: a bot, an engine, a level, a puzzle or an exercise. person: the name of another player, often with a flag, a rating and a clock.""",
                                       "images": [base64.b64encode(self.hands.shot()).decode()]}], BOARD)
        self.grid = find_grid(picture, self.about["bbox_2d"])
        return bool(self.grid)

    def see(self, with_model: bool = False) -> list[str] | None:
        """The rows as they are on the picture, None while something moves, covers the board, or is unknown."""
        picture = Picture(*self.hands.sharp())
        x, y, step = self.grid

        def part(row: int | None = None, column: int = 0) -> str:
            pixels, wide, high = picture.part(round(x), round(y), round(step * 8), round(step * 8)) if row is None else picture.part(round(x + column * step), round(y + row * step), round(step), round(step))
            return base64.b64encode(self.png(wide, high, pixels)).decode()

        looks = [[look_at(picture, x + c * step, y + r * step, step) for c in range(8)] for r in range(8)]
        return self.reader.read(looks, part if with_model else None)

    def side_below(self, rows: list[str]) -> str:
        where = {is_white: [r for r, row in enumerate(rows) for piece in row if piece != "." and piece.isupper() == is_white] for is_white in (True, False)}
        lower = sum(where[True]) / len(where[True]) - sum(where[False]) / len(where[False])
        return ("w" if lower > 0 else "b") if abs(lower) > 1.5 else self.about["bottom"][0]

    def spot(self, square: str, below: str) -> tuple[int, int]:
        """The middle of a square like e4, from 0 to 1000 on the screen."""
        column, row = "abcdefgh".index(square[0]), 8 - int(square[1])
        if below == "b":
            column, row = 7 - column, 7 - row
        x, y, step = self.grid
        _, width, height = self.size
        return round((x + (column + 0.5) * step) / width * 1000), round((y + (row + 0.5) * step) / height * 1000)

    def is_over(self) -> tuple[str, bool] | None:
        if self.eyes.stopped.is_set():
            return "Ich habe aufgehört, Sir.", False
        return ("Sie haben die Maus genommen, Sir, also lasse ich los.", False) if self.hands.taken() else None

    def make(self, move: str, below: str, before: list[str]) -> bool:
        """Make a move and look whether it stands on the board."""
        start, end = self.spot(move[:2], below), self.spot(move[2:4], below)
        column, row = "abcdefgh".index(move[0]), 8 - int(move[1])
        if below == "b":
            column, row = 7 - column, 7 - row
        for way in sorted(("click", "drag"), key=lambda way: way != self.way):  # most boards take both, a few only one
            if way == "click":
                self.hands.do("click", *start, "")
                self.rest(0.15)
                self.hands.do("click", *end, "")
            else:
                self.hands.drag(start, end)
            if len(move) > 4:  # the queen is the first one offered, on the square itself
                self.rest(0.6)
                self.hands.do("click", *end, "")
            for _ in range(8):
                self.rest(0.25)
                picture = Picture(*self.hands.sharp())
                x, y, step = self.grid
                look = look_at(picture, x + column * step, y + row * step, step)
                if look is None or before[row][column] != "?" and self.reader.name(look) not in {before[row][column], "?"}:
                    self.way = way
                    return True
        return False

    def play(self, text: str) -> tuple[str, bool] | None:
        """Make the next move, or play on until the end. None: there is no flat chess board on the screen."""
        title, goes_on = self.hands.front(), bool(ON_AND_ON.search(text))
        self.eyes.now = {**(self.eyes.now or {"since": time.time()}), "step": "Ich sehe auf das Schachbrett"}
        if not self.find():
            return None
        self.size = self.hands.sharp()
        if not MACHINE.search(f"{title} {text}") and (self.about["opponent"] == "person" or SITES.search(title) and self.about["opponent"] != "computer"):
            return FAIR, False
        moves, without, was, after, lost, below = [], [], [], None, 0, ""
        since = time.monotonic()
        while time.monotonic() - since < 3600:
            if end := self.is_over():
                return end
            rows = self.see(with_model=after is None or lost in {7, 16})  # a pawn may have become a piece he has not seen yet
            if rows is None or rows == after:  # the other side thinks, or something covers the board
                lost = lost + 1 if rows is None else 0
                if lost > 25 or after is None and lost > 2:
                    return (f"Die Partie ist wohl zu Ende, Sir. Ich habe {len(moves)} Züge gemacht." if moves else
                            "Diese Figuren erkenne ich noch nicht sicher, Sir. Stellen Sie einmal die Grundstellung auf, also eine neue Partie, dann präge ich sie mir ein."), False
                self.rest(0.6)
                continue
            lost = 0
            if after is not None:
                self.rest(0.35)  # the piece may still be on its way
                if self.see() != rows:
                    continue
            below = below or self.side_below(rows)
            side = "w" if re.search(r"(?i)für weiß", text) else "b" if re.search(r"(?i)für schwarz", text) else below
            board = rows if below == "w" else turned(rows)
            if board == START and side == "b":
                if not goes_on:
                    return "Weiß fängt an, Sir. Wir sind noch nicht dran.", False
                after = rows
                continue
            self.eyes.now = {**self.eyes.now, "step": "Ich überlege meinen Zug"}
            found = self.calculate(board, side, without, was)
            if found["state"] != "play":
                return {"lost": "Wir sind schachmatt, Sir. Das tut mir leid.", "draw": "Die Partie steht unentschieden, Sir.", "wait": "Die andere Seite ist am Zug, Sir."}[found["state"]], False
            if end := self.is_over():
                return end
            move = found["move"]
            if not self.make(move, below, rows):
                without.append(move)
                if len(without) > 2:
                    return "Das Brett nimmt meinen Zug nicht an, Sir. Sind wir wirklich dran?", False
                continue
            without = []
            was.append("/".join(found["rows"]))
            said = f"{'Rochade' if found['castles'] else GERMAN[found['piece']] + (' schlägt' if found['takes'] else ' nach')}{'' if found['castles'] else ' ' + move[2:4]}"
            moves.append(said)
            print(f"chess: {said} ({move})")
            self.eyes.now = {**self.eyes.now, "step": said}
            if found["after"] == "won":
                return f"{said}. Schachmatt, Sir. Wir haben gewonnen.", False
            if not goes_on or found["after"] == "draw":
                return f"{said}, Sir." + (" Damit ist es unentschieden." if found["after"] == "draw" else ""), False
            after = found["rows"] if below == "w" else turned(found["rows"])
        return f"Ich habe eine Stunde gespielt, Sir, {len(moves)} Züge. Soll ich weitermachen?", True


# The calculating part, with python-chess.

WORTH = {1: 100, 2: 320, 3: 330, 4: 500, 5: 900, 6: 0}


def best_move(board, seconds: float, without: set[str], was: set[str] = frozenset()):
    """Look deeper and deeper until the time is up: alpha-beta, and every exchange is followed to its end."""
    import chess

    end, seen, WON = time.monotonic() + seconds, {}, 100_000

    class Late(Exception):
        pass

    def place(piece: int, square: int, is_white: bool, late: bool) -> float:
        column, row = square & 7, square >> 3 if is_white else 7 - (square >> 3)
        middle = 3.5 - max(abs(column - 3.5), abs(row - 3.5))
        if piece == 1:
            return row * row * (4 if late else 1.2) + (14 if row >= 3 and column in {3, 4} else 0) - (12 if row == 1 and column in {3, 4} else 0)
        if piece == 6:
            return middle * 12 if late else (26 if row == 0 and column in {1, 2, 6} else 0) - row * 18
        if piece == 2:
            return middle * 13 - (18 if row == 0 else 0)
        if piece == 3:
            return middle * 7 - (15 if row == 0 else 0)
        if piece == 4:
            return (18 if row == 6 else 0) + (4 if column in {3, 4} else 0)
        return middle * 3

    places = {(late, is_white, piece): [WORTH[piece] + place(piece, square, is_white, late) for square in range(64)] for late in (False, True) for is_white in (True, False) for piece in WORTH}

    def value() -> float:
        big = chess.popcount(board.queens) * 9 + chess.popcount(board.rooks) * 5 + chess.popcount(board.knights | board.bishops) * 3
        late, total = big <= 26, 0.0
        for is_white, sign in ((True, 1), (False, -1)):
            own = board.occupied_co[is_white]
            for piece, all_of in ((1, board.pawns), (2, board.knights), (3, board.bishops), (4, board.rooks), (5, board.queens), (6, board.kings)):
                table = places[late, is_white, piece]
                for square in chess.scan_forward(own & all_of):
                    total += sign * table[square]
            if chess.popcount(own & board.bishops) > 1:
                total += sign * 30
            columns = Counter(square & 7 for square in chess.scan_forward(own & board.pawns))
            total -= sign * 12 * sum(n - 1 for n in columns.values())
        if late and abs(total) > 300:  # the winner drives the lonely king to the rim and comes closer
            strong = total > 0
            weak = board.king(not strong)
            total += (1 if strong else -1) * (10 * (max(abs((weak & 7) - 3.5), abs((weak >> 3) - 3.5))) + 5 * (7 - chess.square_distance(weak, board.king(strong))))
        return total if board.turn else -total

    def gain(move) -> float:
        taken = board.piece_type_at(move.to_square) or (1 if board.is_en_passant(move) else 0)
        return (WORTH[taken] * 10 - WORTH[board.piece_type_at(move.from_square)] if taken else 0) + (9000 if move.promotion == 5 else 0)

    def exchange(low: float, high: float, deep: int = 0) -> float:
        if time.monotonic() > end:
            raise Late
        now = value()
        if now >= high or deep > 8:
            return now
        low = max(low, now)
        for move in sorted((m for m in board.generate_legal_moves(to_mask=board.occupied_co[not board.turn])), key=gain, reverse=True):
            board.push(move)
            try:
                score = -exchange(-high, -low, deep + 1)
            finally:
                board.pop()
            if score >= high:
                return score
            low = max(low, score)
        return low

    def search(depth: int, low: float, high: float, far: int) -> float:
        if time.monotonic() > end:
            raise Late
        if far and (board.is_repetition(2) or board.is_insufficient_material() or board.halfmove_clock >= 100):
            return 0
        is_check = board.is_check()
        depth += is_check and far < 12
        if depth <= 0:
            return exchange(low, high)
        key = board._transposition_key()
        kept = seen.get(key)
        if kept and far and kept[0] >= depth and (kept[2] == "=" or kept[2] == ">" and kept[1] >= high or kept[2] == "<" and kept[1] <= low):
            return kept[1]
        if depth >= 3 and far and not is_check and chess.popcount(board.occupied_co[board.turn] & ~board.pawns) > 2 and value() >= high:  # even a move for free does not help the other side
            board.push(chess.Move.null())
            try:
                score = -search(depth - 3, -high, -high + 1, far + 1)
            finally:
                board.pop()
            if score >= high:
                return score
        moves = sorted(board.legal_moves, key=lambda m: (kept is not None and m == kept[3], gain(m)), reverse=True)
        if not far:
            moves = [m for m in moves if m.uci() not in without and m.promotion in {None, 5}]  # the queen is what make() clicks on
        if not moves:
            return far - WON if is_check else 0
        best, chosen, first = -WON * 2, None, low
        for move in moves:
            board.push(move)
            try:
                score = 0 if not far and was and rows_of(board) in was else -search(depth - 1, -high, -max(low, best), far + 1)
            finally:
                board.pop()
            if score > best:
                best, chosen = score, move
                if not far:
                    answer[0] = move if depth == level or answer[0] is None else answer[0]
            if best >= high:
                break
        seen[key] = depth, best, ">" if best >= high else "<" if best <= first else "=", chosen
        return best

    answer, level = [None], 0
    try:
        for level in range(1, 40):
            if abs(search(level, -WON * 2, WON * 2, 0)) > WON - 100:
                break
    except Late:
        pass
    return answer[0]


def rows_of(board) -> str:
    return str(board).replace(" ", "").replace("\n", "/")


def solve(given: dict) -> dict:
    import chess

    def state(board) -> str:
        return "lost" if board.is_checkmate() else "draw" if board.is_stalemate() or board.is_insufficient_material() else "play"

    fen = "/".join(re.sub(r"\.+", lambda gap: str(len(gap[0])), row) for row in given["rows"])
    board = chess.Board(f"{fen} {given['side']} KQkq - 0 1")
    board.castling_rights = board.clean_castling_rights()  # shortcut: whoever stands at home may castle, and no en passant. The board on the screen refuses what is wrong, then he takes another move.
    if board.was_into_check():
        return {"state": "wait"}
    if (now := state(board)) != "play":
        return {"state": now}
    move = best_move(board, given["seconds"], {*given["without"]}, {*given["was"]})
    if move is None:
        return {"state": "draw"}
    told = {"state": "play", "move": move.uci(), "piece": board.piece_at(move.from_square).symbol().lower(), "takes": board.is_capture(move), "castles": board.is_castling(move)}
    board.push(move)
    return {**told, "after": {"lost": "won"}.get(state(board), state(board)), "rows": rows_of(board).split("/")}


if __name__ == "__main__":
    print(json.dumps(solve(json.loads(sys.stdin.read()))))
