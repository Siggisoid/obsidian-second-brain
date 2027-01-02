# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Lets the real language model play a small 3D game that exists only in memory: no window, no real key.

    uv run --with pillow integrations/jarvis/practice_game.py <folder> <seconds> "Lösch das Feuer" "Mach eine warme Mahlzeit" ...

An aircraft with a fire behind a closed door, a fire extinguisher, a fridge, a microwave and a
settings menu that names the keys. What he learns goes to <folder>, not into his own memory.
"""

import json
import math
import pathlib
import sys
import time
import types
import urllib.request

import eyes
import games
import guides
import quests
from PIL import Image, ImageDraw, ImageFont

ROOMS = ["##################", "#......#.........#", "#......#.........#", "#......D.........#", "#......#.........#", "#......#.........#", "##################"]
W, H = 1280, 720
try:
    FONT = ImageFont.truetype("arial.ttf", 30)
except OSError:
    FONT = ImageFont.load_default(30)


class Cabin:
    def __init__(s):
        s.x, s.y, s.a, s.p = 2.0, 3.5, 0.0, 0.0
        s.door, s.menu, s.hand, s.fire, s.meal, s.hot = False, "", "", 1.0, False, 0
        s.things = {"extinguisher": (1.4, 1.4), "fridge": (5.6, 1.5), "microwave": (1.5, 5.5), "fire": (14.5, 4.0)}
        s.down, s.t, s.small, s.before, s.title, s.keys = {}, time.time(), None, None, "Cabin test game", set(quests.TAPS)
        s.log, s.hidden = [], []

    def front(s):
        return s.title

    def is_game(s):
        return True

    def is_away(s):
        return False

    def taken(s):
        return False

    def points(s):
        return bool(s.menu)

    def shot(s):
        return b""

    def grab(s):
        s.before = None

    def may(s, *a):
        return True

    def near(s):
        best = min(s.things, key=lambda n: s.off(n)[1])
        return best if s.off(best)[1] < 1.9 and abs(s.off(best)[0]) < 0.5 else "door" if math.dist((s.x, s.y), (7.5, 3.5)) < 1.8 and not s.door and math.cos(s.a) > 0.5 else ""

    def off(s, n):
        x, y = s.things[n]
        w = math.atan2(y - s.y, x - s.x) - s.a
        return (w + math.pi) % (2 * math.pi) - math.pi, math.dist((x, y), (s.x, s.y))

    def run(s):
        now = time.time()
        while s.t < now:
            d = min(0.02, now - s.t)
            s.t += d
            on = lambda k: s.down.get(k, 0) > s.t
            f, r = on("w") - on("s"), on("d") - on("a")
            if (f or r) and not s.menu:
                x = s.x + (math.cos(s.a) * f - math.sin(s.a) * r) * 2.5 * d
                y = s.y + (math.sin(s.a) * f + math.cos(s.a) * r) * 2.5 * d
                ok = lambda x, y: all(s.free(x + i, y + j) for i in (-0.3, 0.3) for j in (-0.3, 0.3)) and all(n == "fire" or math.dist((x, y), at) > min(0.9, s.off(n)[1]) for n, at in s.things.items())
                if ok(x, s.y):
                    s.x = x
                if ok(s.x, y):
                    s.y = y
            if on("mouseleft") and s.hand == "extinguisher" and s.near() == "fire":
                s.fire -= d / 2
            if s.fire <= 0 and "fire" in s.things:
                del s.things["fire"]
                s.log.append("FIRE OUT")

    def free(s, x, y):
        c = ROOMS[int(y)][int(x)]
        return c == "." or c == "D" and s.door

    def steer(s, k):
        s.run()
        n = time.time()
        new = set(k) - {a for a, u in s.down.items() if u > n}
        s.down = {a: n + d for a, d in k.items() if a not in games.TURNS}
        if s.menu:
            if "esc" in new:
                s.menu = "" if s.menu == "pause" else "pause"
            return
        s.a += 0.9 * (k.get("turnright", 0) - k.get("turnleft", 0))
        s.p = max(-0.6, min(0.6, s.p + 0.9 * (k.get("turndown", 0) - k.get("turnup", 0))))
        if "esc" in new:
            s.menu = "pause"
        if "f" in new:
            n = s.near()
            s.log.append("f:" + n)
            if n == "door":
                s.door = True
            if n == "extinguisher":
                s.hand = n
                del s.things[n]
            if n == "fridge":
                s.hand = "frozen meal"
            if n == "microwave" and s.hand == "frozen meal":
                s.hand, s.meal, s.hot = "", True, time.time() + 3
            elif n == "microwave" and s.meal and time.time() > s.hot:
                s.hand, s.meal = "warm meal", False
                s.log.append("WARM MEAL")

    def let_go(s):
        s.run()
        s.down = {}

    def do(s, what, x, y, text):
        if what == "click" and s.menu:
            i = round((y / 1000 * H - 250) / 90)
            s.log.append(f"click {i}")
            if s.menu == "pause":
                s.menu = {0: "", 1: "settings"}.get(i, "pause")
            elif s.menu == "settings":
                s.menu = {0: "graphics", 1: "controls", 2: "pause"}.get(i, "settings")

    def movement(s):
        return games.changed(s.before, s.small) if s.before else 1

    def glance(s, wide=768):
        s.run()
        im = s.draw()
        if wide < W:
            im = im.resize((wide, wide * 9 // 16 // 4 * 4))
        s.before, s.small = s.small, games.small(im.tobytes(), *im.size)
        s.last = im
        return eyes.png(*im.size, games.hide(im.tobytes(), *im.size, s.hidden) if wide <= 768 else im.tobytes())

    def draw(s):
        im = Image.new("RGB", (W, H), (70, 72, 80))
        g = ImageDraw.Draw(im)
        if s.menu:
            g.text((540, 130), {"pause": "PAUSE", "settings": "SETTINGS", "controls": "CONTROLS", "graphics": "GRAPHICS"}[s.menu], fill="white", font=FONT)
            rows = {
                "pause": ["Resume", "Settings", "Quit to desktop"],
                "settings": ["Graphics", "Controls", "Back"],
                "graphics": ["Quality: High"],
                "controls": ["Move forward: W", "Interact / take / open: F", "Use item in hand (hold): Left mouse button", "Sprint: Shift"],
            }[s.menu]
            for i, r in enumerate(rows):
                g.rectangle((360, 222 + i * 90, 920, 282 + i * 90), outline="white", fill=(40, 42, 50))
                g.text((380, 234 + i * 90), r, fill="white", font=FONT)
            return im
        m = max(2, min(H - 2, H / 2 - s.p * 700))
        g.rectangle((0, m, W, H), fill=(92, 84, 76))
        F = W / 2
        depth = []
        for c in range(0, W, 4):
            w = math.atan((c - W / 2) / F)
            dx, dy = math.cos(s.a + w), math.sin(s.a + w)
            t = 0
            while s.solid(s.x + dx * t, s.y + dy * t) == "." and t < 20:
                t += 0.04
            hit = s.solid(s.x + dx * t, s.y + dy * t)
            z = max(0.05, t * math.cos(w))
            depth.append(z)
            q = F / z
            u = (s.x + dx * t + s.y + dy * t) % 1
            b = max(0.35, 1 - z / 16) * (1 if u > 0.06 else 0.7)
            col = (60, 110, 190) if hit == "D" else (205, 205, 210)
            g.rectangle((c, m - q * 0.75, c + 3, m + q * 0.6), fill=tuple(int(v * b) for v in col))
        for n in sorted(s.things, key=lambda n: -s.off(n)[1]):
            w, d = s.off(n)
            z = d * math.cos(w)
            if z < 0.3 or abs(w) > 1.3:
                continue
            X, q = W / 2 + math.tan(w) * F, F / z
            if depth[max(0, min(len(depth) - 1, int(X // 4)))] < z - 0.3:
                continue
            box = lambda l, t, r, b, f, o=None: g.rectangle((X + l * q, m + t * q, X + r * q, m + b * q), fill=f, outline=o)
            if n == "extinguisher":
                box(-0.14, -0.1, 0.14, 0.55, (215, 25, 25))
                box(-0.06, -0.2, 0.06, -0.1, (20, 20, 20))
                box(-0.1, 0.1, 0.1, 0.25, (245, 245, 245))
            if n == "fridge":
                box(-0.4, -0.55, 0.4, 0.6, (238, 242, 246), (90, 90, 90))
                box(-0.4, -0.16, 0.4, -0.14, (90, 90, 90))
                box(0.26, -0.1, 0.31, 0.2, (90, 90, 90))
            if n == "microwave":
                box(-0.5, 0.1, 0.5, 0.6, (120, 85, 55))
                box(-0.38, -0.25, 0.38, 0.1, (45, 45, 50), (200, 200, 200))
                box(-0.32, -0.2, 0.14, 0.05, (255, 190, 80) if time.time() < s.hot else (15, 15, 20))
                box(0.2, -0.2, 0.33, 0.05, (150, 150, 155))
            if n == "fire":
                for l, h, c in ((0.5, 1, (235, 90, 15)), (0.33, 0.7, (255, 160, 20)), (0.17, 0.4, (255, 235, 110))):
                    for o in (-0.25, 0, 0.25):
                        g.polygon([(X + (o - l / 2) * q, m + 0.6 * q), (X + (o + l / 2) * q, m + 0.6 * q), (X + o * q, m + (0.6 - h * s.fire * (1 if o == 0 else 0.7)) * q)], fill=c)
        if s.hand:
            g.rectangle((860, 540, 1160, 720), fill={"extinguisher": (215, 25, 25), "frozen meal": (150, 200, 240), "warm meal": (235, 170, 90)}[s.hand], outline="black")
            g.text((875, 600), "In hand: " + s.hand, fill="black", font=FONT)
        g.ellipse((W / 2 - 4, H / 2 - 4, W / 2 + 4, H / 2 + 4), fill="white")
        if n := s.near():
            g.text((470, 440), {"fire": "Fire!", "microwave": "Microwave" + (" - heating" if time.time() < s.hot else " - meal ready" if s.meal else "")}.get(n, n.capitalize()), fill="white", font=FONT)
        return im

    def solid(s, x, y):
        c = ROOMS[int(y)][int(x)]
        return "." if c == "D" and s.door else c


def call(messages, most, fmt=None, s=90):
    d = {"model": "qwen3.5:9b", "stream": False, "think": False, "options": {"num_ctx": 32768, "temperature": 0, "num_predict": most}, "messages": messages}
    if fmt:
        d["format"] = fmt
    return json.load(urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:11434/api/chat", json.dumps(d).encode()), timeout=s))["message"]["content"]


n = {"thought": [], "look": []}


def timed(kind, *a):
    t = time.time()
    r = call(*a)
    n[kind].append(time.time() - t)
    return r


if __name__ == "__main__":
    guides.find = lambda *a: ""
    folder = pathlib.Path(sys.argv[1]).resolve()
    games.openjarvis_home = lambda: folder
    until = time.time() + float(sys.argv[2])
    for order in sys.argv[3:]:
        k = Cabin()
        e = eyes.Eyes(lambda m, s, most=900: json.loads(timed("thought", m, most, s)), print, print, lambda m: timed("look", m, 80, None, 20))
        e.stopped = types.SimpleNamespace(is_set=lambda: time.time() > until, wait=lambda s: time.sleep(max(0, s)))
        for v in n.values():
            v.clear()
        t = time.time()
        try:
            said = e.run(order, k)
        except Exception as x:
            said = repr(x)
        print(
            f"== {order} | {time.time() - t:.0f} s | {said} | {k.log} | hand: {k.hand} | thoughts {len(n['thought'])}x{sum(n['thought']) / max(1, len(n['thought'])):.1f}s looks {len(n['look'])}x{sum(n['look']) / max(1, len(n['look'])):.2f}s",
            flush=True,
        )
        k.last.save(folder / "last.png")
        if time.time() > until:
            break
