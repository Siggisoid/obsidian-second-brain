# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""The ball: while Jarvis is in the background, only his core stays on the screen, above everything else.

His big window is minimised then. The page (ui/index.html) goes on listening and speaking, draws the core and sends
the pictures here, and a small window of its own shows them: round, with a soft rim, and never larger than the ball.
Beside it stands what he says, and a second sheet holds what the user wants to have written on the screen. The page
draws both too. Clicks go through them.
Windows only.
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
    (r"(?:mach |nimm |lösche? |entfern\w* |blende? )?(?:den |die |das )?(?:text|schrift|notiz|zettel|geschriebene)(?: (?:auf|von|vom|an) (?:dem )?(?:bildschirm|monitor))?(?: wieder)? (?:weg|aus|ausblenden|löschen|entfernen)|lösche? (?:den |die |das )?(?:text|schrift|notiz|zettel)(?: (?:auf|von|vom) (?:dem )?(?:bildschirm|monitor))?|(?:mach |räum )?(?:den )?bildschirm (?:wieder )?(?:frei|leer)", "unwrite", "", "Ist weg, Sir."),
    (r"(?:mach |schalte? )?(?:deine )?untertitel (?:von dir )?(?:aus|weg)|(?:schreib|zeig)\w* (?:nicht mehr|nicht) (?:mit|an|auf)?,? ?was du sagst|(?:hör auf|nicht mehr) mitzuschreiben", "says", "", "Gut, Sir, dann nur noch meine Stimme."),
    (r"(?:mach |schalte? )?deine untertitel (?:wieder )?(?:an|ein)|(?:schreib|zeig|blend)\w* (?:mir )?(?:wieder |immer |bitte )*(?:(?:auf|an) (?:den|dem) (?:bildschirm|monitor) |mit |an |als text )?was du sagst(?: (?:auf|an) (?:den|dem) (?:bildschirm|monitor))?(?: mit)?", "says", "on", "Ab jetzt zum Mitlesen, Sir."),
    (r"(?:mach |stell )?(?:den |die )?(?:text|schrift|untertitel|buchstaben) (?:etwas |viel |noch |ein bisschen )*größer(?: machen)?", "letters", "bigger", "Besser lesbar, Sir?"),
    (r"(?:mach |stell )?(?:den |die )?(?:text|schrift|untertitel|buchstaben) (?:etwas |viel |noch |ein bisschen )*kleiner(?: machen)?", "letters", "smaller", "Sehr wohl, Sir."),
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
    """state is "big" (the whole window), "ball" or "hidden". The page asks for it with news() and sends its pictures of the core to frame()."""

    def __init__(self, file: Path):
        self.file, self.state, self.number = file, "big", 0
        self.changed, self.hold = threading.Condition(), threading.RLock()
        self.pressed: list[str] = []  # what was picked in the menu of the ball, for the page
        self.kept = {"size": USUAL, "at": [0.97, 0.93], "is_on": True, "says": True, "letters": 1.0, "note_at": [0.02, 0.04]}
        self.note, self.sheets, self.windows, self.until = "", {}, {}, 0.0  # sheets: the pictures of "says" and "note", windows: where they are shown
        try:
            self.kept |= json.loads(file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass

    small, found, leaves, front_before = 0, 0, 0, 0  # small: the window of the ball, found: the big one
    shot, grabbed, area, scale, is_aside = None, None, None, 1.0, False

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
        self.repaint()

    def news(self, seen: int, wait: float = 20) -> dict:
        """What the page should do, as soon as it is different from what it has seen. side: how large its picture of the core has to be."""
        with self.changed:
            self.changed.wait_for(lambda: self.number != seen, wait if seen == self.number else 0)
            pressed, self.pressed = self.pressed, []
            return {"number": self.number, "state": self.state, "side": round(self.kept["size"] * self.scale), "pressed": pressed,
                    "says": self.kept["says"], "letters": self.kept["letters"] * self.scale, "note": self.note}

    def frame(self, pixels: bytes) -> None:
        """A picture of the core from the page: a square, four bytes for every point, blue first, already multiplied with the last one."""
        side = math.isqrt(len(pixels) // 4)
        if not 20 <= side <= 2400 or side * side * 4 != len(pixels):
            raise ValueError("not a square picture")
        self.shot = side, pixels
        self.repaint()

    def sheet(self, kind: str, wide: int, pixels: bytes, seconds: float = 0) -> None:
        """A picture with words from the page, like frame(). Empty: nothing is there any more. seconds: it goes away by itself after that, a minimised page has no clock for it."""
        if kind not in {"says", "note"} or pixels and not (0 < wide <= 4000 and len(pixels) % (wide * 4) == 0 and len(pixels) <= 40_000_000):
            raise ValueError("not a sheet")
        picture = (wide, len(pixels) // 4 // wide, pixels) if pixels else None
        self.sheets[kind] = picture
        if picture and seconds:
            def over():
                if self.sheets.get(kind) is picture:
                    self.sheets[kind] = None
                    self.repaint()

            clock = threading.Timer(seconds, over)
            clock.daemon = True
            clock.start()
        self.repaint()

    def write(self, text: str, where: str = "") -> None:
        """Something the user wants to read on the screen until he sends it away. Empty: away with it."""
        if where:
            self.keep(note_at=list(moved((0.02, 0.04), where)))
        self.note = text.strip()[:3000]
        if not self.note:
            self.sheets["note"] = None
        self.tell()

    def letters(self, how: str) -> None:
        self.keep(letters=min(2.5, max(0.6, self.kept["letters"] * (1.25 if how == "bigger" else 0.8))))
        self.tell()

    # What the user can say.

    def open(self) -> bool:
        """The whole window, in front."""
        if not (handle := self.window()):
            return False
        with self.hold:
            self.state = "big"
            self.tell()
            try:
                pc_windows.focus(handle)  # brings a minimised one back as large as it was
                self.front_before = 0
            except RuntimeError:  # Windows keeps another one in front: that is no reason to become the ball again
                self.front_before = pc_windows.front_window()
        return True

    def shrink(self, state: str = "ball") -> bool:
        """The big window gets minimised like any other, so nothing of it can lie over the screen."""
        if not (handle := self.window()):
            return False
        api = pc_windows.user32()
        api.SetThreadDpiAwarenessContext(handle_of(-4))  # in real pixels, whatever the scaling of the screen is
        with self.hold:
            if self.state == "big":
                self.area = pc_windows.free_area(handle)
            self.state = state
            api.ShowWindow(handle_of(handle), 6 if pc_windows.front_window() == handle else 7)  # the keyboard goes to the window behind it, or stays where it is
        self.tell()
        return True

    def close(self) -> None:
        if handle := self.window():
            pc_windows.user32().PostMessageW(handle_of(handle), 0x0010, 0, 0)

    @contextmanager
    def aside(self):
        """Out of the way for a moment, so that the ball is on no screenshot and catches no click of his own."""
        if not self.small or self.state != "ball" and not any(self.sheets.values()):
            yield
            return
        self.is_aside = True
        self.repaint(at_once=True)
        time.sleep(0.04)
        try:
            yield
        finally:
            self.is_aside = False
            self.repaint()

    def move(self, where: str, a_bit: bool = False) -> None:
        self.keep(at=list(moved(tuple(self.kept["at"]), where, a_bit)))
        self.repaint()

    def resize(self, how: str) -> None:
        self.keep(size=resized(self.kept["size"], how))
        self.tell()  # the page sends larger pictures

    # What Windows says.

    def window(self) -> int:
        """Jarvis' own big window, 0 if it is closed."""
        if not (self.found and pc_windows.user32().IsWindow(handle_of(self.found))):
            self.found = pc_windows.own_window()
        return self.found

    def watch(self) -> None:
        """Another window comes to the front: the ball. The user picks Jarvis in the taskbar: the whole window."""
        threading.Thread(target=self.live, daemon=True).start()
        while True:
            time.sleep(0.25)
            try:
                with self.hold:
                    self.look()
            except (OSError, RuntimeError, ValueError) as exc:
                print(f"ball: {type(exc).__name__}: {exc}")

    def look(self) -> None:
        handle = self.window()
        if not handle:
            if self.state != "big":
                self.state = "big"
                self.tell()
            return
        is_small, front = bool(pc_windows.user32().IsIconic(handle_of(handle))), pc_windows.front_window()
        if self.state != "big":
            if not is_small:  # picked in the taskbar
                self.open()
            return
        is_ours = front == handle or front and pc_windows.owner(front) == pc_windows.owner(handle)  # his own file dialog
        is_left = front and not is_ours and front != self.front_before and pc_windows.class_of(front) not in PASSING
        self.leaves = self.leaves + 1 if is_left or is_small else 0
        if is_ours:
            self.front_before = 0
        if self.kept["is_on"] and self.leaves > 1:  # twice in a row: not only on the way to another window
            self.leaves = 0
            self.shrink()

    # The window of the ball. Only the thread of live() touches it, everybody else sends it a message.

    def repaint(self, at_once: bool = False) -> None:
        if self.small:
            api = pc_windows.user32()
            (api.SendMessageW if at_once else api.PostMessageW)(handle_of(self.small), REPAINT, 0, 0)

    def live(self) -> None:
        """A window without a frame that shows the picture as it is, with a soft rim. What is not ball lets every click through."""
        import ctypes
        from ctypes import wintypes

        procedure = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, ctypes.c_void_p, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t)

        class Kind(ctypes.Structure):
            _fields_ = [("style", wintypes.UINT), ("procedure", procedure), ("more", ctypes.c_int * 2), ("instance", ctypes.c_void_p), ("icon", ctypes.c_void_p),
                        ("cursor", ctypes.c_void_p), ("background", ctypes.c_void_p), ("menu", wintypes.LPCWSTR), ("name", wintypes.LPCWSTR)]

        api = self.api = library("user32")
        self.gdi = library("gdi32")

        def heard(handle, message, first, second):
            try:
                if (answer := self.heard(message)) is not None:
                    return answer
            except (OSError, RuntimeError, ValueError) as exc:
                print(f"ball: {type(exc).__name__}: {exc}")
            return api.DefWindowProcW(handle, message, first, second)

        kind = Kind(procedure=procedure(heard), cursor=api.LoadCursorW(None, 32649), name="JarvisBall")  # the hand
        if not api.RegisterClassW(ctypes.byref(kind)):
            return print("ball: Windows does not give it a window")
        self.small = api.CreateWindowExW(0x08080088, "JarvisBall", "Jarvis Kugel", 0x80000000, 0, 0, 1, 1, None, None, None, None)  # layered, topmost, not in the taskbar, never takes the keyboard
        for name in ("says", "note"):  # transparent for the mouse too
            self.windows[name] = api.CreateWindowExW(0x080800A8, "JarvisBall", "Jarvis Text", 0x80000000, 0, 0, 1, 1, None, None, None, None)
        self.repaint()
        message = wintypes.MSG()
        while api.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
            api.DispatchMessageW(ctypes.byref(message))

    def heard(self, message: int) -> int | None:
        """One message of Windows to the ball. None: Windows does the usual."""
        if message == REPAINT:
            self.paint()
        elif message == 0x0021:  # a click leaves the other window active
            return 3
        elif message == 0x007E:  # another screen or another resolution
            self.area = None
            self.paint()
        elif message == 0x0201:
            self.api.SetCapture(self.small)
            self.grabbed = pc_windows.cursor(), rectangle(self.small), 0.0
        elif message == 0x0200 and self.grabbed:
            start, before, way = self.grabbed
            now = pc_windows.cursor()
            self.grabbed = start, before, max(way, math.dist(start, now))
            if self.grabbed[2] > 5:
                self.api.SetWindowPos(self.small, None, before[0] + now[0] - start[0], before[1] + now[1] - start[1], 0, 0, 0x0015)
        elif message == 0x0202 and self.grabbed:
            way, self.grabbed = self.grabbed[2], None
            self.api.ReleaseCapture()
            if way <= 5:  # a click without a move
                threading.Thread(target=self.open, daemon=True).start()
                return 0
            self.area = pc_windows.free_area(self.small)
            x, y, right, _ = rectangle(self.small)
            self.keep(at=share(self.area, right - x, x, y))
            self.paint()
        elif message == 0x0215:  # something else took the mouse away
            self.grabbed = None
        elif message == 0x0205:
            self.menu()
        else:
            return None
        return 0

    def menu(self) -> None:
        """The right mouse button: everything the big window has buttons for."""
        menu, before, (x, y) = self.api.CreatePopupMenu(), pc_windows.front_window(), pc_windows.cursor()
        for number, (label, _) in enumerate(MENU, 1):
            self.api.AppendMenuW(menu, 0 if label else 0x0800, number, label or None)
        self.api.SetForegroundWindow(self.small)  # or a click beside the menu does not close it
        picked = self.api.TrackPopupMenu(menu, 0x0180, x, y, 0, self.small, None)
        self.api.DestroyMenu(menu)
        if before:
            self.api.SetForegroundWindow(before)
        if picked:
            threading.Thread(target=self.pick, args=(MENU[picked - 1][1],), daemon=True).start()

    def pick(self, what: str) -> None:
        if what == "open":
            self.open()
        elif what == "hide":
            self.shrink("hidden")
        elif what in {"bigger", "smaller"}:
            self.resize(what)
        else:
            self.pressed.append(what)
            self.tell()

    def paint(self) -> None:
        api = self.api
        self.paint_sheets()
        if self.state != "ball" or self.is_aside or not self.shot:
            api.ShowWindow(self.small, 0)
            return
        if self.scale != (scale := api.GetDpiForWindow(self.small) / 96):
            self.scale = scale
            self.tell()  # the page sends sharper pictures
        side, pixels = self.shot
        if not self.area:
            self.area = pc_windows.free_area(self.small)
        x, y = rectangle(self.small)[:2] if self.grabbed else corner(self.area, side, self.kept["at"])
        self.put(self.small, x, y, side, side, pixels)

    def paint_sheets(self) -> None:
        for kind, handle in self.windows.items():
            picture = self.sheets.get(kind)
            if not picture or self.is_aside or kind == "says" and self.state == "big":
                self.api.ShowWindow(handle, 0)
                continue
            if not self.area:
                self.area = pc_windows.free_area(self.small)
            wide, high, pixels = picture
            if kind == "note":
                left, top, width, height = self.area
                x, y = left + round(max(0, width - wide) * self.kept["note_at"][0]), top + round(max(0, height - high) * self.kept["note_at"][1])
            else:
                side = self.shot[0] if self.shot else round(self.kept["size"] * self.scale)
                x, y = beside(self.area, side, corner(self.area, side, self.kept["at"]), wide, high)
            self.put(handle, x, y, wide, high, pixels)

    def put(self, handle: int, x: int, y: int, wide: int, high: int, pixels: bytes) -> None:
        """Show a picture in one of his small windows."""
        import ctypes
        from ctypes import wintypes

        api, gdi = self.api, self.gdi
        about = (ctypes.c_int32 * 10)(40, wide, -high, 1 | 32 << 16)  # 32 bits for every point, the first row on top
        screen, bits = api.GetDC(None), ctypes.c_void_p()
        canvas = gdi.CreateCompatibleDC(screen)
        picture = gdi.CreateDIBSection(canvas, about, 0, ctypes.byref(bits), None, 0)
        try:
            if not picture:
                raise OSError("no picture for the ball")
            ctypes.memmove(bits, pixels, len(pixels))
            old = gdi.SelectObject(canvas, picture)
            api.UpdateLayeredWindow(handle, screen, ctypes.byref(wintypes.POINT(x, y)), ctypes.byref(wintypes.SIZE(wide, high)), canvas, ctypes.byref(wintypes.POINT(0, 0)), 0, (ctypes.c_ubyte * 4)(0, 0, 255, 1), 2)
            gdi.SelectObject(canvas, old)
        finally:
            gdi.DeleteObject(picture)
            gdi.DeleteDC(canvas)
            api.ReleaseDC(None, screen)
        if not api.IsWindowVisible(handle):
            api.SetWindowPos(handle, -1, 0, 0, 0, 0, 0x0053)  # on top of everything, without taking the keyboard


REPAINT = 0x8001
MENU = [("Öffnen", "open"), ("Sprechen", "talk"), ("Zuhören an oder aus", "ear"), ("", ""), ("Gedächtnis", "memory"), ("Aufgaben", "tasks"), ("Werke", "works"), ("Verbinden", "connect"), ("Standort an oder aus", "place"),
        ("Handsteuerung an oder aus", "hand"), ("", ""), ("Größer", "bigger"), ("Kleiner", "smaller"), ("Verstecken", "hide"), ("Beenden", "quit")]


def corner(area: tuple[int, int, int, int], side: int, at: list[float]) -> tuple[int, int]:
    """Where the ball begins. It is always whole on the screen."""
    left, top, wide, high = area
    return left + round(max(0, wide - side) * at[0]), top + round(max(0, high - side) * at[1])


def beside(area: tuple[int, int, int, int], side: int, ball: tuple[int, int], wide: int, high: int) -> tuple[int, int]:
    """Where his words stand: next to the ball, on the side with more room, and whole on the screen."""
    left, top, width, height = area
    x = ball[0] - wide - 10 if ball[0] + side / 2 > left + width / 2 else ball[0] + side + 10
    return min(max(left, x), left + max(0, width - wide)), min(max(top, ball[1] + (side - high) // 2), top + max(0, height - high))


def share(area: tuple[int, int, int, int], side: int, x: int, y: int) -> list[float]:
    """The other way round: where it was dropped, as parts of the screen."""
    left, top, wide, high = area
    return [min(1.0, max(0.0, (x - left) / max(1, wide - side))), min(1.0, max(0.0, (y - top) / max(1, high - side)))]


def handle_of(number: int):
    import ctypes

    return ctypes.c_void_p(number)


def library(name: str):
    """In real pixels, whatever the scaling of the screen is, and with whole handles: as plain numbers they would be cut to 32 bits."""
    import ctypes
    from ctypes import c_int, c_void_p, wintypes

    found = ctypes.WinDLL(name)
    word, number = wintypes.LPCWSTR, wintypes.UINT
    for function, answer, *given in {
        "user32": [
            ("SetThreadDpiAwarenessContext", c_void_p, c_void_p), ("DefWindowProcW", ctypes.c_ssize_t, c_void_p, number, ctypes.c_size_t, ctypes.c_ssize_t), ("LoadCursorW", c_void_p, c_void_p, c_void_p),
            ("CreateWindowExW", c_void_p, wintypes.DWORD, word, word, wintypes.DWORD, c_int, c_int, c_int, c_int, c_void_p, c_void_p, c_void_p, c_void_p), ("SetCapture", c_void_p, c_void_p),
            ("SetWindowPos", c_int, c_void_p, c_void_p, c_int, c_int, c_int, c_int, number), ("ShowWindow", c_int, c_void_p, c_int), ("IsWindowVisible", c_int, c_void_p), ("GetDpiForWindow", number, c_void_p),
            ("GetDC", c_void_p, c_void_p), ("ReleaseDC", c_int, c_void_p, c_void_p), ("SetForegroundWindow", c_int, c_void_p), ("CreatePopupMenu", c_void_p), ("DestroyMenu", c_int, c_void_p),
            ("AppendMenuW", c_int, c_void_p, number, ctypes.c_size_t, word), ("TrackPopupMenu", c_int, c_void_p, number, c_int, c_int, c_int, c_void_p, c_void_p),
            ("UpdateLayeredWindow", c_int, c_void_p, c_void_p, c_void_p, c_void_p, c_void_p, c_void_p, wintypes.DWORD, c_void_p, wintypes.DWORD),
        ],
        "gdi32": [
            ("CreateCompatibleDC", c_void_p, c_void_p), ("CreateDIBSection", c_void_p, c_void_p, c_void_p, number, c_void_p, c_void_p, wintypes.DWORD), ("SelectObject", c_void_p, c_void_p, c_void_p),
            ("DeleteObject", c_int, c_void_p), ("DeleteDC", c_int, c_void_p),
        ],
    }[name]:
        getattr(found, function).restype, getattr(found, function).argtypes = answer, given
    if name == "user32":
        found.SetThreadDpiAwarenessContext(-4)
    return found


def rectangle(handle: int) -> tuple[int, int, int, int]:
    import ctypes
    from ctypes import wintypes

    box = wintypes.RECT()
    pc_windows.user32().GetWindowRect(handle_of(handle), ctypes.byref(box))
    return box.left, box.top, box.right, box.bottom
