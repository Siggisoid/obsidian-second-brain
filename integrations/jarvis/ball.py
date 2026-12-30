# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""The ball: while Jarvis is in the background, only his core stays on the screen, above everything else.

It is his own window. ui/index.html then shows nothing but the core and says where it is, and here the
window gets cut to that circle, so what lies beside it can be clicked as always. Microphone and voice
go on because it stays the same window. Windows only.
"""

import json
import math
import re
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import pc_windows

SMALLEST, BIGGEST, USUAL = 90, 520, 190  # across, in pixels of the page
STEP = 0.16  # how far "ein Stück nach links" goes, as a part of the screen
PASSING = {"Shell_TrayWnd", "Shell_SecondaryTrayWnd", "XamlExplorerHostIslandWindow", "ForegroundStaging", "TaskListThumbnailWnd", "Windows.UI.Core.CoreWindow"}  # taskbar, Alt+Tab, start menu
SPOTS = {"oben": (None, 0.0), "unten": (None, 1.0), "links": (0.0, None), "rechts": (1.0, None), "mitte": (0.5, 0.5)}


def moved(at: tuple[float, float], where: str, a_bit: bool = False) -> tuple[float, float]:
    """The new place, as parts of the screen from 0 to 1. where: "oben links", "rechts", "mitte"."""
    x, y = at
    words = [w for w in SPOTS if w in where]
    if words == ["mitte"]:
        return 0.5, 0.5
    for word in words:
        dx, dy = SPOTS[word]
        if a_bit and word != "mitte":
            x += {0.0: -STEP, 1.0: STEP}.get(dx, 0)
            y += {0.0: -STEP, 1.0: STEP}.get(dy, 0)
        else:
            x, y = x if dx is None else dx, y if dy is None else dy
    return min(1.0, max(0.0, x)), min(1.0, max(0.0, y))


def resized(size: int, how: str) -> int:
    """how: "bigger", "smaller", "biggest", "smallest" or "usual"."""
    new = {"bigger": size * 1.35, "smaller": size / 1.35, "biggest": BIGGEST, "smallest": SMALLEST, "usual": USUAL}[how]
    return round(min(BIGGEST, max(SMALLEST, new)))


WISHES = [(re.compile(pattern), kind, args, answer) for pattern, kind, args, answer in [
    (r"(?:starte?|boote?) (?:dich |jarvis )?(?:selbst )?(?:neu|noch ?mal|erneut)|(?:neustart|starte? neu)", "restart", "", "Ich bin gleich wieder da, Sir."),
    (r"(?:beende|schalte?|fahr) (?:dich|jarvis)(?: selbst| komplett| ganz| richtig)*(?: aus| ab| runter| herunter)?|(?:geh|mach dich) (?:ganz |komplett )?(?:aus|offline)|(?:geh|leg dich) schlafen", "quit", "", "Gute Nacht, Sir. Ein Klick auf das Symbol, und ich bin wieder da."),
    (r"(?:schließ|schließe|minimiere?|verkleinere?) dich(?: selbst)?|(?:mach|werd|werde?) (?:dich )?(?:wieder )?zur kugel|(?:mach |mache )?dich (?:zu|klein und weg)|mach dich zu|(?:geh|verschwinde|verzieh dich) (?:wieder )?in den hintergrund|(?:zeige? |mach )?nur (?:noch )?(?:die |als )?kugel|kugelmodus(?: an)?", "small", "", "Ich bleibe in Ihrer Nähe, Sir."),
    (r"versteck dich|mach dich unsichtbar|(?:mach |nimm |blende? )?(?:die )?kugel (?:weg|aus|ausblenden|verstecken)|(?:versteck|verstecke) die kugel", "hide", "", "Unsichtbar, aber ganz Ohr, Sir."),
    (r"(?:zeige? |hol |bring )?(?:mir )?(?:die |deine )?kugel(?: wieder)? (?:an|zurück|her|einblenden|zeigen)|zeige? (?:mir )?(?:wieder )?(?:die |deine )kugel", "small", "", "Hier bin ich, Sir."),
    (r"(?:öffne|zeige?|vergrößere?) dich(?: selbst| wieder| mal| ganz| komplett)*|mach dich (?:wieder )?(?:auf|ganz groß)|komm (?:wieder )?(?:her|hervor|raus|nach vorne?|in den vordergrund)|(?:großes|ganzes) fenster|vollbild(?:modus)? jarvis|öffne (?:dein|das) (?:große |ganze )?fenster", "open", "", "Zu Ihren Diensten, Sir."),
    (r"(?:mach |mache |stell )?(?:dich|die kugel|kugel) (?:mal |bitte |noch |etwas |ein (?:bisschen|stück|wenig) |viel |ganz )*größer(?: machen)?|werde? (?:etwas |noch |ein bisschen |viel )*größer|vergrößere? (?:die )?kugel", "size", "bigger", "Besser so, Sir?"),
    (r"(?:mach |mache |stell )?(?:dich|die kugel|kugel) (?:mal |bitte |noch |etwas |ein (?:bisschen|stück|wenig) |viel |ganz )*kleiner(?: machen)?|werde? (?:etwas |noch |ein bisschen |viel )*kleiner|verkleinere? (?:die )?kugel", "size", "smaller", "Ich mache mich dünn, Sir."),
    (r"(?:mach |mache )?(?:dich|die kugel) (?:so groß wie (?:es geht|möglich)|(?:ganz|richtig|riesen) ?groß|riesig|maximal(?: groß)?)", "size", "biggest", "Nicht zu übersehen, Sir."),
    (r"(?:mach |mache )?(?:dich|die kugel) (?:so klein wie (?:es geht|möglich)|(?:ganz|richtig) klein|winzig|minimal)", "size", "smallest", "Kaum noch da, Sir."),
    (r"(?:mach |mache )?(?:dich|die kugel) (?:wieder )?(?:normal(?: groß)?|(?:auf |in )?normale(?:r)? größe)|(?:kugel )?normale größe", "size", "usual", "Wie gewohnt, Sir."),
    (r"(?:bleib|du sollst) (?:nicht mehr|nicht) (?:als kugel|zur kugel).*|(?:schalt\w* )?(?:die )?automatische kugel aus", "keep_big", "", "Dann bleibe ich, wie ich bin, Sir."),
    (r"(?:schalt\w* )?(?:die )?automatische kugel (?:wieder )?(?:an|ein)|werde? (?:wieder )?immer zur kugel", "keep_ball", "", "Sehr gern, Sir."),
]]
WHERE = r"(?:(?:ganz |weiter |noch |wieder |etwas |ein (?:bisschen|stück|wenig) )*(?:nach |in die |in der |zur |an den |an die |am |in den )?(?:bildschirm)?(?:ober\w*|unter\w*|oben|unten|link\w*|rechts?\w*|rechte\w*|mitte|rand|ecke|seite|und|bildschirms?|des|vom)\b ?)+"
GO = re.compile(rf"(?:geh|gehe|flieg|fliege|beweg dich|beweg die kugel|setz dich|rutsch|rück|zieh|komm|ab|stell dich|(?:schieb|mach|setz|leg|tu|pack|bring|stell|verschieb)\w* (?:dich|die kugel|deine kugel)|kugel) (?:mal |bitte |jetzt |die kugel )*(?P<where>{WHERE})(?: ?(?:hin|rüber|hoch|runter))?")
NUDGE = re.compile(r"(?:geh|flieg|rutsch|rück|(?:schieb|mach|beweg)\w* (?:dich|die kugel)) (?:mal |bitte |noch |etwas |weiter |ein (?:bisschen|stück|wenig) )*(?P<where>hoch|höher|runter|tiefer|rauf)")


def wish(text: str) -> tuple[str, str, str] | None:
    """("move", "oben links", answer), ("nudge", ...), ("size", "bigger", answer), ("open", "", answer) and so on, or None."""
    said = " ".join(re.sub(r"[^\w\s]", " ", text.casefold().replace("schliess", "schließ").replace("gross", "groß").replace("grösse", "größe")).split())
    said = re.sub(r"^(?:(?:jarvis|bitte|kannst du|könntest du|du sollst|hey|mal|und|ok|okay|so|jetzt) )+|(?: (?:bitte|mal|jetzt|jarvis|sir))+$", "", said)
    for pattern, kind, args, answer in WISHES:
        if pattern.fullmatch(said):
            return kind, args, answer
    if hit := NUDGE.fullmatch(said):
        return "nudge", "oben" if hit["where"] in {"hoch", "höher", "rauf"} else "unten", "Bitte sehr, Sir."
    if hit := GO.fullmatch(said):
        where = hit["where"]
        spots = [spot for spot, stem in (("oben", "ober|oben"), ("unten", "unter|unten"), ("links", "link"), ("rechts", "recht"), ("mitte", "mitte")) if re.search(rf"\b(?:{stem})", where)]
        if not spots:
            return None
        a_bit = re.search(r"\b(?:etwas|bisschen|stück|wenig|weiter|noch)\b", where)
        return "nudge" if a_bit else "move", " ".join(spots), "Bitte sehr, Sir."
    return None


class Ball:
    """state is "big" (the whole window), "ball" or "hidden". The page asks for it with news() and answers with cut()."""

    def __init__(self, file: Path):
        self.file, self.state, self.number = file, "big", 0
        self.circle, self.hold = None, threading.Lock()  # circle: middle and radius inside the window, in real pixels
        self.changed = threading.Condition()
        self.kept = {"size": USUAL, "at": [0.97, 0.93], "is_on": True, "was_large": False}
        try:
            self.kept |= json.loads(file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass

    def keep(self, **what) -> None:
        self.kept |= what
        try:
            self.file.write_text(json.dumps(self.kept), encoding="utf-8")
        except OSError:
            pass

    def tell(self) -> None:
        with self.changed:
            self.number += 1
            self.changed.notify_all()

    def news(self, seen: int, wait: float = 20) -> dict:
        """What the page should look like, as soon as it is different from what it has seen."""
        with self.changed:
            self.changed.wait_for(lambda: self.number != seen, wait if seen == self.number else 0)
            return {"number": self.number, "state": self.state, "size": self.kept["size"]}

    # What the user can say.

    def open(self) -> bool:
        """The whole window, in front."""
        if not (handle := self.window()):
            return False
        with self.hold:
            self.state, self.circle = "big", None
            self.dress(handle, is_ball=False)
        self.tell()
        try:
            pc_windows.focus(handle)
        except RuntimeError:  # Windows keeps another one in front: at least on top of it
            pass
        self.front_before = self.front()
        return True

    def shrink(self, state: str = "ball") -> bool:
        if not (handle := self.window()):
            return False
        api = windows_api()
        with self.hold:
            if self.state == "big":
                self.keep(was_large=bool(api.IsZoomed(handle_of(handle))))
            self.state, self.circle, self.was_behind = state, None, False
            api.SetWindowRgn(handle_of(handle), handle_of(empty_region()), True)  # nothing to see until the page has only the core left
            api.ShowWindow(handle_of(handle), 4)  # neither minimised nor over the whole screen, and it takes no focus
        self.tell()
        self.give_way(handle)
        return True

    def give_way(self, handle: int) -> None:
        """The keyboard belongs to the window behind him."""
        if self.front() == handle and (others := pc_windows.windows()):
            try:
                pc_windows.focus(others[0]["handle"])
            except RuntimeError:
                pass

    def close(self) -> None:
        if handle := self.window():
            windows_api().PostMessageW(handle_of(handle), 0x0010, 0, 0)

    @contextmanager
    def aside(self):
        """Out of the way for a moment, so that the ball is on no screenshot and catches no click of his own."""
        with self.hold:
            handle = self.window() if self.state == "ball" and self.circle else 0
            if handle:
                windows_api().SetWindowRgn(handle_of(handle), handle_of(empty_region()), True)
                time.sleep(0.04)
        try:
            yield
        finally:
            if handle:
                self.put()

    def move(self, where: str, a_bit: bool = False) -> None:
        self.keep(at=list(moved(tuple(self.kept["at"]), where, a_bit)))
        self.put()

    def resize(self, how: str) -> None:
        self.keep(size=resized(self.kept["size"], how))
        self.tell()  # the page answers with cut()

    # What the page and Windows say.

    def cut(self, page: dict) -> None:
        """The page shows only the core now: page has its middle, its radius and its own size in real pixels."""
        handle = self.window()
        if not handle or self.state != "ball":
            return
        left, top = page_corner(handle, float(page["width"]), float(page["height"]))
        self.circle = (left + float(page["x"]), top + float(page["y"]), min(1200.0, max(20.0, float(page["radius"]))))
        self.core = min(self.circle[2], max(20.0, float(page["core"])))  # without the buttons around it
        self.put()

    def put(self) -> None:
        """Cut the window to the circle and lay it where the user wants it."""
        handle = self.window()
        with self.hold:
            if not handle or self.state != "ball" or not self.circle or self.is_dragged:
                return
            x, y, radius = self.circle
            left, top, wide, high = pc_windows.free_area(handle)
            core, (px, py) = self.core, self.kept["at"]
            middle = left + core + (wide - 2 * core) * px, top + core + (high - 2 * core) * py
            if radius > core + 8:  # the buttons around it have to be on the screen too
                middle = min(max(middle[0], left + radius), left + wide - radius), min(max(middle[1], top + radius), top + high - radius)
            self.dress(handle, is_ball=True)
            api = windows_api()
            api.SetWindowPos(handle_of(handle), handle_of(-1), round(middle[0] - x), round(middle[1] - y), 0, 0, 0x0051)  # on top, same size, no focus, visible
            api.SetWindowRgn(handle_of(handle), handle_of(round_region(x, y, radius)), True)

    def dress(self, handle: int, is_ball: bool) -> None:
        api = windows_api()
        style = api.GetWindowLongW(handle_of(handle), -20)
        api.SetWindowLongW(handle_of(handle), -20, style | 0x08000000 if is_ball else style & ~0x08000000)  # a click on the ball leaves the other window active
        if not is_ball:
            api.SetWindowRgn(handle_of(handle), None, True)
            api.SetWindowPos(handle_of(handle), handle_of(-2), 0, 0, 0, 0, 0x0053)
            self.back_on_screen(handle)
            api.ShowWindow(handle_of(handle), 3 if self.kept["was_large"] else 5)

    def back_on_screen(self, handle: int) -> None:
        """The window lies where the ball was, so half of it can be outside."""
        x, y, right, bottom = rectangle(handle)
        left, top, wide, high = pc_windows.free_area(handle)
        x, y = max(left, min(x, left + wide - (right - x))), max(top, min(y, top + high - (bottom - y)))
        windows_api().SetWindowPos(handle_of(handle), None, x, y, 0, 0, 0x0055)

    def drag(self) -> None:
        """The mouse button went down on the ball: it follows the mouse. A click without a move opens the window."""
        handle, api = self.window(), windows_api()
        if not handle or self.state != "ball" or not self.circle:
            return
        start, before, way = pc_windows.cursor(), rectangle(handle), 0.0
        self.is_dragged = True
        while api.GetAsyncKeyState(1) & 0x8000:
            now = pc_windows.cursor()
            way = max(way, math.dist(start, now))
            if way > 5:
                api.SetWindowPos(handle_of(handle), None, before[0] + now[0] - start[0], before[1] + now[1] - start[1], 0, 0, 0x0015)
            time.sleep(0.008)
        self.is_dragged = False
        if way <= 5:
            self.open()
            return
        x, y, *_ = rectangle(handle)
        left, top, wide, high = pc_windows.free_area(handle)
        core, self.was_behind = self.core, False
        self.give_way(handle)
        self.keep(at=[min(1.0, max(0.0, (x + self.circle[0] - left - core) / max(1, wide - 2 * core))), min(1.0, max(0.0, (y + self.circle[1] - top - core) / max(1, high - 2 * core)))])
        self.put()

    core, front_before, found, was_behind, leaves, is_dragged = 0.0, 0, 0, False, 0, False

    def window(self) -> int:
        """Jarvis' own window, 0 if it is closed."""
        api = windows_api()
        if not (self.found and api.IsWindow(handle_of(self.found))):
            self.found = pc_windows.own_window()
        return self.found

    def front(self) -> int:
        return pc_windows.front_window()

    def watch(self) -> None:
        """Another window comes to the front: the ball. The user picks Jarvis in the taskbar: the whole window."""
        while True:
            time.sleep(0.25)
            try:
                self.look()
            except (OSError, RuntimeError, ValueError) as exc:
                print(f"ball: {type(exc).__name__}: {exc}")

    def look(self) -> None:
        handle = self.window()
        if not handle:
            self.state = "big"
            return
        api, front = windows_api(), self.front()
        is_ours = front == handle or front and pc_windows.owner(front) == pc_windows.owner(handle)  # his own file dialog
        if self.state == "big":
            is_left = front and not is_ours and front != self.front_before and pc_windows.class_of(front) not in PASSING
            self.leaves = self.leaves + 1 if is_left or api.IsIconic(handle_of(handle)) else 0
            if self.kept["is_on"] and self.leaves > 1:  # twice in a row: not only on the way to another window
                self.leaves = 0
                self.shrink()
            if is_ours:
                self.front_before = 0
            return
        if front != handle:
            self.was_behind = True
        elif self.was_behind and not api.GetAsyncKeyState(1) & 0x8000:
            self.open()
            return
        with self.hold:
            kind = region_kind(handle)
        if self.circle and kind != 3:  # Edge takes the cut away when it draws its frame anew
            self.put()
        elif not self.circle and kind != 1:
            api.SetWindowRgn(handle_of(handle), handle_of(empty_region()), True)


def windows_api():
    """In real pixels, whatever the scaling of the screen is."""
    import ctypes

    api = pc_windows.user32()
    api.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
    return api


def handle_of(number):
    import ctypes

    return number if number is None else ctypes.c_void_p(number)


def gdi():
    import ctypes

    library = ctypes.WinDLL("gdi32")
    library.CreateRectRgn.restype = library.CreateEllipticRgn.restype = ctypes.c_void_p
    return library


def empty_region() -> int:
    return gdi().CreateRectRgn(0, 0, 0, 0)


def round_region(x: float, y: float, radius: float) -> int:
    return gdi().CreateEllipticRgn(round(x - radius), round(y - radius), round(x + radius) + 1, round(y + radius) + 1)


def region_kind(handle: int) -> int:
    """0: the window is whole, 1: cut to nothing, 2: a plain rectangle, 3: a circle."""
    region = gdi().CreateRectRgn(0, 0, 0, 0)
    kind = windows_api().GetWindowRgn(handle_of(handle), handle_of(region))
    gdi().DeleteObject(handle_of(region))
    return kind


def rectangle(handle: int) -> tuple[int, int, int, int]:
    import ctypes
    from ctypes import wintypes

    box = wintypes.RECT()
    windows_api().GetWindowRect(handle_of(handle), ctypes.byref(box))
    return box.left, box.top, box.right, box.bottom


def page_corner(handle: int, wide: float, high: float) -> tuple[float, float]:
    """Where the page begins inside its window: Edge has a window of its own for it. Else the title bar is what is left over."""
    x, y, right, bottom = rectangle(handle)
    if inner := pc_windows.child(handle, "Chrome_RenderWidgetHostHWND"):
        box = rectangle(inner)
        if abs(box[2] - box[0] - wide) < 4:
            return box[0] - x, box[1] - y
    edge = max(0.0, (right - x - wide) / 2)
    return edge, max(0.0, bottom - y - high - edge)
