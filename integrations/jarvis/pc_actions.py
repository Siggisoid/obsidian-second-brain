# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""What Jarvis may do on this computer. start.py calls run_action: at once for what
is_harmless allows, otherwise only after the user approved exactly this action."""

import contextlib
import difflib
import functools
import gzip
import json
import os
import platform
import re
import shutil
import signal
import subprocess
import time
import urllib.request
from collections import deque
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import quote, quote_plus, unquote

import eyes
import games
import mobile
import pc_windows
import quests
from app_match import best_app, norm
from setup_jarvis import openjarvis_home

from commands import SITES

DOMAIN = re.compile(r"(?:[a-z0-9-]+\.)+(?:de|com|org|net|io|ai|tv|eu|at|ch|gg|app|dev|info|shop)")
MAX_OUTPUT = 12_000
RUN_TIMEOUT = 120


def visible(text: str) -> str:
    """Escape invisible and text-reversing characters, so what is shown is what runs."""
    return "".join(c if c.isprintable() or c in "\n\t" else f"\\u{ord(c):04x}" for c in text)


def clip(text: str) -> str:
    return text if len(text) <= MAX_OUTPUT else text[:MAX_OUTPUT] + "\n[truncated]"


def stop_tree(process: subprocess.Popen) -> None:
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(process.pid)], capture_output=True)
    else:
        os.killpg(process.pid, signal.SIGKILL)


def console_encoding() -> str | None:
    """What cmd.exe writes: the code page of the console, not the Windows default."""
    if os.name != "nt":
        return None
    import ctypes

    page = ctypes.windll.kernel32.GetConsoleOutputCP()
    return f"cp{page}" if page else "oem"


def off_timer(command: str) -> str:
    """What a shutdown command that worked means. Windows itself says nothing."""
    if re.search(r"(?i)[/-]a\b", command):
        return "The shutdown is cancelled, the computer stays on."
    wait = re.search(r"(?i)[/-]t (\d+)", command)
    what = "starts again" if re.search(r"(?i)[/-]r\b", command) else "shuts down"
    return f"The computer {what} at {datetime.now() + timedelta(seconds=int(wait[1]) if wait else 30):%H:%M}. pc_run with shutdown /a stops that."


def pc_run(command: str) -> str:
    is_off = os.name == "nt" and re.match(r"(?i)\s*shutdown\b[^&|]*$", command)
    if is_off and not re.search(r"(?i)[/-]a\b", command):  # a second time is refused while the first one waits
        subprocess.run(["shutdown", "/a"], capture_output=True)
    # Small models forget to call PowerShell for its commands.
    command = re.sub(r"(?i)^powershell(?:\.exe)? (?=(?:Get|Set|Start|Stop|New|Remove|Restart|Enable|Disable)-)", "", command)
    is_powershell = os.name == "nt" and re.match(r"(?:[A-Z][a-z]+-[A-Z]\w+|\$|\()", command)
    process = subprocess.Popen(
        ["powershell", "-NoProfile", "-Command", command] if is_powershell else command, shell=not is_powershell, cwd=Path.home(), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT, text=True, errors="replace", start_new_session=os.name != "nt",
        encoding=console_encoding(),
    )
    try:
        output, _ = process.communicate(timeout=RUN_TIMEOUT)
    except subprocess.TimeoutExpired:
        stop_tree(process)
        return f"Stopped after {RUN_TIMEOUT} seconds without finishing."
    return f"exit code {process.returncode}\n{off_timer(command) if is_off and not process.returncode else output}"


@functools.cache  # asking Windows takes a second
def start_menu() -> list[dict]:
    listed = subprocess.run(
        ["powershell", "-NoProfile", "-Command",
         "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json @(Get-StartApps)"],
        capture_output=True, encoding="utf-8", errors="replace", timeout=20,
    )
    return json.loads(listed.stdout or "[]")


def name_target(name: str, answer: str, browser: str = "") -> tuple[dict, str]:
    """What a spoken name opens: an app from the Start menu, else a well-known website, or a
    web address. With a browser only the last two."""
    if name.startswith("https://"):
        return {"target": name, **({"browser": browser} if browser else {})}, answer
    if browser:
        name = next(iter(difflib.get_close_matches(name, SITES, 1, 0.82)), name)
        if name not in SITES and not DOMAIN.fullmatch(name):
            raise ValueError(f"I know no web address for {name}.")
        address = SITES.get(name) or f"https://{name}"
        return {"target": address, "browser": browser}, f"Ich öffne {name.title()} in {browser.title()}."
    if os.name == "nt":
        app = best_app(name, start_menu())
        if not app:  # perhaps installed since
            start_menu.cache_clear()
            app = best_app(name, start_menu())
        if app:
            return {"target": app["Name"]}, f"Ich öffne {app['Name']}."
    if close := difflib.get_close_matches(name, [*SITES, *(norm(a["Name"]) for a in start_menu())] if os.name == "nt" else SITES, 1, 0.82):
        if close[0] != name and len(name) > 5:  # "diskord", "youtub": heard almost right
            return name_target(close[0], answer)
    if name in SITES:
        return {"target": SITES[name]}, f"Ich öffne {name.title()}."
    if DOMAIN.fullmatch(name):
        return {"target": f"https://{name}"}, f"Ich öffne {name}."
    raise ValueError(f"No program is called {name}.")


def spoken_names() -> str:
    """Words the speech recognition should expect; OpenJarvis takes 200 letters, the window puts what was said last before them."""
    # Only names one says every day: the first ones of the alphabet pulled whole sentences towards "Call of Duty".
    here = " ".join(a["Name"] for a in start_menu()).casefold() if os.name == "nt" else ""
    return ", ".join(["Jarvis", "YouTube", *(name for name in ("Spotify", "Discord", "Steam", "Chrome", "Firefox", "Minecraft", "Fortnite", "Roblox") if name.casefold() in here)])


def belongs_to(app: dict, window: dict) -> bool:
    """Is this a window of the app from the Start menu? By its program: titles change with the song or the page."""
    name, key, path = norm(app["Name"]), app["AppID"].casefold(), window["program"].casefold().replace("\\", "/")
    if norm(window["title"]) == name:
        return True
    if "!" in key:  # an app from the Store runs from a folder named after its package
        return f"/{key.split('_')[0]}_" in path
    program, joined = path.rsplit("/", 1)[-1].removesuffix(".exe"), name.replace(" ", "")
    return bool(program) and (program in name.split() or program == joined or len(joined) > 3 and program.startswith(joined)
                              or len(program) > 3 and program in key.replace("\\", "/").rsplit("/", 1)[-1])


LINK = re.compile(r"(?:https?|mailto|spotify|ms-settings|ms-windows-store):", re.I)


def open_on_windows(target: str, is_link: bool) -> str:
    """Returns what happened: a program that is open already only comes to the front."""
    # The Start menu first: it knows Store apps such as Spotify, and is_harmless trusts it.
    if app := None if is_link else best_app(target, start_menu()):
        for window in pc_windows.windows():
            if belongs_to(app, window):
                try:
                    pc_windows.focus(window["handle"])
                    return f"{app['Name']} was open already, it is in front now."
                except RuntimeError:
                    break  # starting it again brings most programs to the front too
        os.startfile(f"shell:AppsFolder\\{app['AppID']}")
        return f"Opened {app['Name']}."
    try:
        os.startfile(target)
    except OSError:
        if not is_link:
            raise FileNotFoundError(NO_SUCH_APP.format(target)) from None
        raise
    return f"Opened {target}."


def pc_open(target: str, browser: str = "") -> str:
    if target.startswith("-"):
        return f"Could not open {target}."
    if browser and os.name == "nt":
        if not target.startswith(("https://", "http://")):
            raise ValueError("With a browser, target has to be a web address starting with https://.")
        try:
            program = pc_windows.browser(browser)
        except (OSError, ValueError) as exc:
            os.startfile(target)
            return f"Opened {target} in the usual browser, because {exc}"
        subprocess.Popen([program, target], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return f"Opened {target} in {browser}."
    path = own_path(target)
    if path.exists():
        target = str(path.resolve())
    is_link = path.exists() or bool(LINK.match(target))
    if os.name == "nt":
        return open_on_windows(target, is_link)
    if platform.system() == "Darwin":  # `open` returns at once and reports unknown apps
        command = ["open", target] if is_link else ["open", "-a", target]
        done = subprocess.run(command, capture_output=True, text=True, timeout=30)
        return f"Opened {target}." if done.returncode == 0 else f"Could not open: {done.stderr}"
    command = ["xdg-open", target] if is_link else [target.lower().replace(" ", "-")]
    if not shutil.which(command[0]):
        return f"Could not open {target}: {command[0]} is not installed."
    subprocess.Popen(
        command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    return f"Opened {target}."


PLACES = ["Desktop", "Documents", "Downloads", "Pictures", "Videos", "Music", "OneDrive"]
SECRET = re.compile(r"pass(?:wor|w|code)|kennw|secret|geheim|token|credential|wallet|recovery|\.(?:env|pem|key|kdbx?|pfx|p12|ppk)$", re.I)
TEXTS = {".txt", ".md", ".csv"}
SHOWN = TEXTS | {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".mp3", ".wav", ".m4a", ".flac", ".mp4", ".mkv", ".mov", ".avi",
                 ".docx", ".xlsx", ".pptx", ".odt", ".ods", ".blend", ".stl", ".glb", ".obj", ".step"}


GERMAN_FOLDERS = {"dokumente": "Documents", "bilder": "Pictures", "musik": "Music", "schreibtisch": "Desktop"}


def own_path(text: str) -> Path:
    """A path as the language model writes it. It does not know the user's name, so C:\\Users\\Somebody means the home folder."""
    if text.lower().startswith("file:"):
        text = unquote(re.sub(r"(?i)^file:/*(?=[a-z]:|/)", "", text))
    path = Path(re.sub(r"(?i)^(?:%userprofile%|\$env:userprofile|\$home)", "~", text)).expanduser()
    parts = re.match(r"(?i)[a-z]:[\\/]users[\\/][^\\/]+[\\/]?(.*)", text)
    path = Path.home() / parts[1].replace("\\", "/") if parts and not path.exists() else path
    if path.is_relative_to(Path.home()) and (below := path.relative_to(Path.home()).parts) and not (Path.home() / below[0]).exists():
        path = Path.home() / GERMAN_FOLDERS.get(below[0].casefold(), below[0]) / Path(*below[1:])  # Windows only shows these names
    return path


def is_own(path: str) -> bool:
    """In the user's visible folders, where programs keep neither keys nor settings."""
    try:
        parts = own_path(path).resolve().relative_to(Path.home().resolve()).parts
    except (OSError, ValueError, RuntimeError):
        return False
    return not any(part.startswith(".") or part.casefold() == "appdata" for part in parts) and not SECRET.search("/".join(parts))


TOOL_FOLDERS = {"node_modules", "appdata", "__pycache__", "site-packages", "venv", "deriveddatacache", "intermediate"}


def pc_find_files(words: str) -> str:
    """The nearest folders first, so what the user put somewhere himself is found before the time is up."""
    wanted, found, until = norm(words).split(), [], time.monotonic() + 4
    folders = deque(Path.home() / place for place in PLACES)
    while folders and time.monotonic() < until:
        try:
            with os.scandir(folders.popleft()) as entries:
                for entry in entries:
                    name = entry.name.casefold()
                    if entry.is_dir(follow_symlinks=False):
                        if name.startswith(".") or name in TOOL_FOLDERS:
                            continue
                        folders.append(entry.path)
                    if hits := sum(w in name for w in wanted) or not wanted:
                        found.append((hits, entry.stat().st_mtime, entry.path))
        except OSError:  # gone, or not ours
            continue
    best = sorted(found, reverse=True)[:25]
    return "\n".join(f"{datetime.fromtimestamp(when):%Y-%m-%d %H:%M} {path}" for hits, when, path in best if hits == best[0][0]) or (
        f"No file or folder here has {words} in its name.")


def pc_list_files(folder: str) -> str:
    entries = sorted(own_path(folder).iterdir(), key=lambda p: p.name.lower())
    return "\n".join(p.name + ("/" if p.is_dir() else f" ({p.stat().st_size // 1024 + 1} KB)") for p in entries) or "(empty)"


seen: dict[Path, str] = {}  # what Jarvis knows of a file, so that he never writes over the rest


def pc_read_file(path: str) -> str:
    with own_path(path).open(encoding="utf-8", errors="replace") as file:
        seen[own_path(path)] = text = file.read(MAX_OUTPUT + 1)
    return text


def pc_write_file(path: str, content: str) -> str:
    target = own_path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    kept = ""
    if target.exists():
        old = target.read_text(encoding="utf-8", errors="replace")
        if seen.get(target) != old and any(line.strip() not in content for line in old.splitlines()):
            seen[target] = old
            raise FileExistsError(f"Not written yet, this is in the file already:\n{clip(old)}\nWrite it again now: all of that text with the change in it. "
                                  "Leave something out only if the user wants it gone.")
        copy = target.with_name(f"{target.name}.{datetime.now():%Y%m%d-%H%M%S}.bak")
        shutil.copy2(target, copy)
        kept = f" The old version is {copy}."
    target.write_text(content, encoding="utf-8")
    seen[target] = content
    return f"Wrote {target}.{kept}"


def pc_move_file(path: str, to: str) -> str:
    source, target = own_path(path), own_path(to)
    if not source.exists():
        raise FileNotFoundError(f"There is no {source}. pc_find_files finds it.")
    if target.is_dir() or not target.suffix and not source.is_dir():  # into a folder, new or not
        target = target / source.name
    if target.exists():
        raise FileExistsError(f"{target} exists already.")
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(source, target)
    return f"{source.name} is now {target}."


def pc_new_folder(path: str) -> str:
    own_path(path).mkdir(parents=True, exist_ok=True)
    return f"There is a folder {own_path(path)} now."


def pc_delete_file(path: str) -> str:
    target = own_path(path).resolve()
    if not target.exists():
        raise FileNotFoundError(f"There is no {target}. pc_find_files finds it.")
    pc_windows.to_recycle_bin(target)
    return f"{target.name} is in the recycle bin."


def pc_restore_file(name: str) -> str:
    return f"Back in its old place: {pc_windows.from_recycle_bin(Path(name).stem)}"


def pc_info() -> str:
    return pc_windows.info()


def pc_media(action: str, app: str = "") -> str:
    if action.lower().startswith("brightness"):
        return pc_windows.brightness(action)
    if app:
        return pc_windows.app_volume(action, app)
    for key in pc_windows.media_keys(action):
        pc_windows.press([key])
    return f"Done: {action}."


def pc_window(action: str, name: str, but: str = "") -> str:
    open_windows = pc_windows.windows()
    if name.casefold() in {"all", "alle", "alles", "*"}:
        spared, unknown = set(), []
        for name in filter(str.strip, re.split(r",| und ", but)):
            try:
                spared.add(pc_windows.find_window(name, open_windows)["handle"])
            except ValueError as exc:
                unknown.append(exc)
        if unknown and not spared:  # rather nothing than too much
            raise unknown[0]
        chosen = [w for w in open_windows if w["handle"] not in spared]
    else:
        chosen = list({w["handle"]: w for w in (pc_windows.find_window(n, open_windows) for n in name.split(",") if n.strip())}.values())
    if not chosen:
        raise ValueError("No such window is open.")
    if action == "show":
        for window in reversed(chosen):
            pc_windows.focus(window["handle"])
    elif action == "close":  # like the X: the program can still ask about unsaved work
        for window in chosen:
            pc_windows.user32().PostMessageW(window["handle"], 0x10, 0, 0)
    elif action in WINDOW_SIZES:
        for window in chosen:
            pc_windows.user32().ShowWindow(window["handle"], WINDOW_SIZES[action])
            pc_windows.no_longer_above(window["handle"])
    elif action in {"side by side", "other screen"} or pc_windows.spot(action, (0, 0, 100, 100)):
        pc_windows.place(chosen, action)
    else:
        raise ValueError(f"Unknown action {action!r}. Use show, {', '.join(WINDOW_SIZES)}, close, side by side, other screen, or a place like left, small top right, 25% bottom left.")
    return f"Done: {action} {'; '.join(w['title'] for w in chosen)}."


def pc_look(window: dict) -> str:
    others = [w["title"] for w in pc_windows.windows() if w["handle"] != window["handle"]]
    items = pc_windows.look(window["handle"])
    names, text = dict.fromkeys(i["name"] for i in items if i["name"]), max((i.get("text") or "" for i in items), key=len, default="")
    return (f"In front: {window['title']}\nBehind it: {'; '.join(others) or 'nothing'}\n" + (f"The text in it:\n{text}\n" if text.strip() else "")
            + "It shows:\n" + "\n".join(names))


BROWSER = re.compile(r"chrome|msedge|firefox|opera|brave|vivaldi|duckduckgo|librewolf|waterfox|zen", re.I)
GAME_PLACE = re.compile(r"(?i)[\\/](?:steamapps[\\/]common|XboxGames|Epic Games|GOG Games|Riot Games|Rockstar Games|EA Games|Ubisoft Game Launcher[\\/]games)[\\/]([^\\/]+)[\\/]")  # where the shops put them
NO_GAME = re.compile(r"(?i)steamwebhelper|^steam\.exe|launcher|UnityHub|Editor|crashreport|^(?:Battle\.net|EADesktop|GalaxyClient|upc)\b")
GAME_PAGE = re.compile(r"(?i)\b(?:games?|spiele?|poki|crazygames|coolmath|itch\.io|kongregate|newgrounds|geometry dash|solit[äa]r|sudoku|tetris|2048|minesweeper|schach|chess|lichess)\b")
GAME_WINDOW = re.compile(r"UnrealWindow|grcWindow|sgaWindow|Cocos2dxWin32|UnityWndClass|SDL_app|GLFW\d*|LWJGL|Valve001|CryENGINE|YYGameMakerYY|Godot Engine|Engine")  # what the usual engines call theirs


class PcHands:
    """What eyes.py looks at and steers on this computer."""

    name, place, opens = "pc", "Windows computer", "a full https address, or the name of a program"
    pause = {"open": 2.5, "wait": 2, "click": 0.8, "double_click": 1.5, "scroll_down": 0.4, "scroll_up": 0.4}

    def __init__(self):
        self.mouse, self.hidden = pc_windows.cursor(), []

    def window(self) -> dict:
        found = pc_windows.windows()
        if not found:
            raise ValueError("no window is open")
        return found[0]

    def front(self) -> str:
        """The title. A game is called like its folder in the shop: in its window some programmers leave the name they work with."""
        window = self.window()
        found = GAME_PLACE.search(window["program"])
        return re.sub(r"(?i)[ _-]*(?:demo|playtest)$", "", found[1]) if found and found[1].casefold() != "launcher" else window["title"]

    def taken(self) -> bool:
        now = pc_windows.cursor()
        return pc_windows.cursor_is_shown() and abs(now[0] - self.mouse[0]) + abs(now[1] - self.mouse[1]) > 60

    def shot(self) -> bytes:
        window = self.window()
        pc_windows.focus(window["handle"])
        self.pixels, width, height, self.area = pc_windows.screen(window["handle"])
        return eyes.png(width, height, self.pixels)

    def sharp(self) -> tuple[bytes, int, int]:
        """The screen in all its points: red, green and blue, width and height."""
        pixels, width, height, self.area = pc_windows.screen(self.window()["handle"], 100_000)
        return pixels, width, height

    def drag(self, start: tuple[int, int], end: tuple[int, int]) -> None:
        left, top, width, height = self.area
        pc_windows.drag(*((left + x * (width - 1) // 1000, top + y * (height - 1) // 1000) for x, y in (start, end)))
        self.mouse = pc_windows.cursor()

    def same(self, _) -> bool:
        """Whether the last step changed next to nothing. A clock or a blinking cursor does not count."""
        now = pc_windows.screen(self.window()["handle"])[0]
        pairs = [abs(a - b) for a, b in zip(self.pixels[::301], now[::301], strict=False)]
        return len(now) == len(self.pixels) and sum(d > 24 for d in pairs) < len(pairs) * 0.002

    def may(self, action: str, label: str, text: str) -> bool:
        if action == "hold":
            action, text = "keys", text.partition(" ")[0]
        args = {"open": {"target": text}, "type": {"text": text}, "keys": {"keys": text}}.get(action, {"name": label})
        if action == "open" and DOMAIN.fullmatch(text.lower()):
            args = {"target": f"https://{text}"}
        if action == "type" and len(text) > 1000:
            return False
        return action in {"wait", "scroll_down", "scroll_up"} or is_harmless({"open": "pc_open", "type": "pc_type", "keys": "pc_keys"}.get(action, "pc_click"), args, self.window())

    def do(self, action: str, x: int, y: int, text: str) -> None:
        if action == "open":
            pc_open(f"https://{text}" if DOMAIN.fullmatch(text.lower()) else text)
        elif action == "type":
            pc_type(text, self.window())
        elif action == "keys":
            pc_keys(text, self.window())
        elif action == "hold":
            key, _, seconds = text.partition(" ")
            pc_windows.press(pc_windows.key_codes(key), min(8.0, float(seconds.replace(",", ".") or 1)))
        elif action.startswith("scroll"):
            pc_windows.scroll(-6 if action == "scroll_down" else 6)
        elif action != "wait":
            left, top, width, height = self.area
            pc_windows.click(left + x * (width - 1) // 1000, top + y * (height - 1) // 1000, action)
        self.mouse = pc_windows.cursor()

    def grab(self) -> None:
        """From here on a game is played live, in the window that is in front."""
        self.game, self.small, self.earlier, self.mouse = self.window(), None, None, pc_windows.cursor()
        # A browser takes ctrl as the first half of a shortcut: with w it closes the game.
        self.keys = {*quests.TAPS} - ({"ctrl"} if re.search(r"Chrome_WidgetWin|Mozilla|DuckDuckGo", self.game["class"]) else set())

    def is_game(self) -> bool:
        window = self.window()
        program = window["program"].replace("\\", "/").rsplit("/", 1)[-1]
        if BROWSER.search(program):
            return bool(GAME_PAGE.search(window["title"])) and "youtube" not in window["title"].casefold()
        if NO_GAME.search(program):
            return False
        return bool(GAME_PLACE.search(window["program"]) or GAME_WINDOW.fullmatch(window["class"])) or not pc_windows.cursor_is_shown() and pc_windows.is_full_screen(window["handle"])

    def points(self) -> bool:
        """Whether there is a mouse pointer to click with."""
        return pc_windows.cursor_is_shown()

    def is_away(self) -> bool:
        return pc_windows.front_window() != self.game["handle"]

    def glance(self, wide: int = 768) -> bytes:
        """A small picture, for looks in quick succession."""
        pixels, width, height, self.area = pc_windows.screen(self.game["handle"], wide, contextlib.nullcontext)
        self.earlier, self.small = self.small, games.small(pixels, width, height)
        return eyes.png(width, height, games.hide(pixels, width, height, self.hidden) if wide <= 768 else pixels)

    def movement(self) -> float:
        """How much of the picture changed between the last two looks, from 0 to 1."""
        return games.changed(self.earlier, self.small) if self.earlier else 1

    def steer(self, keys: dict[str, float]) -> None:
        """These keys go down for their seconds, the others come up."""
        if self.is_away():
            return
        for name in keys.keys() & games.TURNS.keys():
            x, y = games.TURNS[name]
            pc_windows.user32().mouse_event(1, round(x * keys[name] * 600), round(y * keys[name] * 600), 0, 0)
        pc_windows.grip.hold({code: seconds for name, seconds in keys.items() if name in self.keys for code in pc_windows.key_codes(name)}, self.game["handle"])
        self.mouse = pc_windows.cursor()

    def let_go(self) -> None:
        pc_windows.grip.release()


sight: eyes.Eyes | None = None  # start.py puts it in, it knows the model
install = None  # start.py too: install(folder) takes a skill in that Jarvis has built for himself


def install_skill(folder: str) -> str:
    if install is None:
        raise ValueError("only possible while Jarvis' window runs")
    return install(folder)


def pc_see(task: str, on: str = "pc", allowed: str = "") -> str:
    if sight is None:
        raise ValueError("only possible while Jarvis' window runs")
    if on not in {"pc", "android"}:
        raise ValueError("Apple lets no program see or touch the screen of an iPad or iPhone. The user can send a screenshot with the picture button, or jarvis_device opens apps there")
    if on == "pc" and os.name != "nt":
        raise ValueError("pc_see needs Windows")
    return sight.start(task, PcHands() if on == "pc" else mobile.PhoneHands(android()), allowed)


def pc_click(name: str, window: dict) -> str:
    pc_windows.focus(window["handle"])
    try:
        item = pc_windows.pick(name, pc_windows.look(window["handle"]))
    except (ValueError, RuntimeError):  # drawn, not named: games, Blender, many web pages
        hands = PcHands()
        if not sight or not (at := sight.where(name, hands.shot())):
            raise
        hands.do("click", *at, "")
        return f"Clicked {name} in {window['title']}, found by looking."
    pc_windows.click(item["x"], item["y"])
    return f"Clicked {item['name']} in {window['title']}."


def pc_type(text: str, window: dict) -> str:
    pc_windows.focus(window["handle"])
    pc_windows.type_text(text)
    return f"Typed it into {window['title']}. To correct it: pc_keys backspace with times={len(text)}, then pc_type."


LONGEST_HOLD = 600


def pc_keys(keys: str, window: dict, times: str = "1", seconds: str = "") -> str:
    codes, count = pc_windows.key_codes(keys), min(500, max(1, int(times)))
    how_long = max(0.1, min(LONGEST_HOLD, float(seconds.replace(",", ".")))) if seconds else 0
    pc_windows.focus(window["handle"])
    if how_long:
        pc_windows.grip.hold(dict.fromkeys(codes, how_long), window["handle"])
        return f"{keys} is held down in {window['title']} now, for {how_long:g} seconds, or until the user says stop or changes the window."
    for _ in range(count):
        time.sleep(0.05 if count <= 50 else 0.01)
        pc_windows.press(codes, 0.06 if count <= 20 else 0)
    return f"Pressed {keys} {f'{count} times ' if count > 1 else ''}in {window['title']}."


MESSENGERS = {"discord": "ctrl+k", "whatsapp": "ctrl+f"}  # the key that finds a person


def pc_message(app: str, to: str, text: str) -> str:
    """Send a message, but only into the talk that carries this name, or with "open" into the one that is open."""
    to = "" if to == "open" else to
    find = MESSENGERS.get(norm(app))
    if not find:
        raise ValueError(f"This works with {' and '.join(MESSENGERS)}. Elsewhere use pc_open, pc_click, pc_type and pc_keys.")
    pc_open(app)
    for _ in range(20):
        time.sleep(0.5)
        try:
            window = pc_windows.find_window(app, pc_windows.windows())
            break
        except ValueError:
            continue
    else:
        raise RuntimeError(f"{app} did not open.")
    if to:
        pc_keys(find, window)
        time.sleep(0.5)
        pc_type(to, window)
        time.sleep(1.5)
        pc_keys("enter", window)
        time.sleep(1.5)
    title = next((w["title"] for w in pc_windows.windows() if w["handle"] == window["handle"]), "")
    shown = [title, *(i["name"] for i in pc_windows.look(window["handle"]) if i["type"] in {"Edit", "Document"} or "nachricht" in i["name"].casefold())]
    if to and not any(norm(to) in norm(name) for name in shown):
        raise RuntimeError(f"No talk with {to} came up in {app}. Nothing was sent. pc_look shows what is there.")
    pc_type(text, window)
    pc_keys("enter", window)
    return f"Sent to {to or title} in {app}: {text}"


def found_video(what: str, which: int = 1) -> tuple[str, str]:
    """Number and title of a video YouTube finds, the newest first if asked for."""
    newest = re.search(r"\bneu(?:e|es|este[ns]?)\b", what, re.I)
    words = re.sub(r"(?i)\b(?:das |die )?(?:neu(?:e|es|este[ns]?)|video|youtube|von|auf)\b", " ", what) if newest else what
    url = f"https://www.youtube.com/results?search_query={quote_plus(' '.join(words.split()))}{'&sp=CAI%253D' if newest else ''}"
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Cookie": "SOCS=CAI", "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(request, timeout=20) as res:
        page = res.read(10_000_000)
        page = (gzip.decompress(page) if res.headers.get("Content-Encoding") == "gzip" else page).decode("utf-8", "replace")
    hits = re.findall(r'"videoRenderer":\{"videoId":"([\w-]{11})".{0,3000}?"title":\{"runs":\[\{"text":("(?:[^"\\]|\\.)*")', page)
    if len(hits) < which:
        raise ValueError(f"YouTube shows no such video for {what}. Try other words.")
    return hits[which - 1][0], json.loads(hits[which - 1][1])


def pc_play(what: str, app: str = "", which: str = "1") -> str:
    """Play a song, an artist or a video that is named. Spotify if it is there, else YouTube."""
    if app and norm(app) not in {"spotify", "youtube"}:
        raise ValueError("This plays on spotify or youtube. Elsewhere use pc_open, pc_look and pc_click.")

    def on_youtube():
        video, title = found_video(what, int(which))
        pc_open(f"https://www.youtube.com/watch?v={video}")
        return f"Playing on YouTube: {title}"

    if norm(app) == "youtube" or not best_app("spotify", start_menu()):
        return on_youtube()
    pc_open(f"spotify:search:{quote(what[:80])}")
    words, play = norm(what).split(), re.compile(r"(?i)\b(?:play|abspielen|wiedergeben|wiedergabe)\b")
    for _ in range(6):  # the first look only wakes up what Spotify tells about its window
        time.sleep(1.5)
        try:
            window = pc_windows.find_window("spotify", pc_windows.windows())
            items = [i for i in pc_windows.look(window["handle"]) if play.search(i["name"])]
        except (ValueError, RuntimeError):  # still starting
            continue
        if best := max(items, key=lambda i: sum(w in norm(i["name"]) for w in words), default=None):
            pc_windows.focus(window["handle"])
            pc_windows.click(best["x"], best["y"])
            return f"Playing on Spotify: {what}"
    return f"Spotify showed no play button. {on_youtube()}"


def android() -> dict | None:
    try:
        return json.loads((openjarvis_home() / "connect.json").read_text(encoding="utf-8")).get("android")
    except (OSError, ValueError):
        return None


def steer_device(action: str, what: str, on: str) -> str:
    return mobile.device(action, what, on, android)


NO_SUCH_APP = ("There is no app or file called {}. Do not give up: is it a website? Then call pc_open with its full address, "
               "starting with https://. You do not know the address: find it with web_search. Files: pc_list_files shows what is there.")
MAX_FREE_URL = 200
RISKY_WINDOW = re.compile(  # typing here runs programs
    r"ConsoleWindowClass|CASCADIA|#32770|PowerShell|Eingabeaufforderung|Terminal|Visual Studio Code|Registrierungs", re.I)
RISKY_LABEL = pc_windows.RISKY_LABEL
OPTIONAL = {"pc_open": {"browser"}, "pc_media": {"app"}, "pc_window": {"but"}, "pc_keys": {"times", "seconds"}, "pc_see": {"allowed"}, "pc_play": {"app", "which"}}
WINDOW_SIZES = {"minimize": 6, "maximize": 3, "restore": 9}
# These act on the window in front. It is fixed when Jarvis asks, so that what the
# user approves is also where it happens.
IN_WINDOW = {"pc_look", "pc_click", "pc_type", "pc_keys"}
WINDOWS_ONLY = IN_WINDOW | {"pc_media", "pc_window", "pc_info", "pc_delete_file", "pc_restore_file", "pc_message", "pc_play"}
ACTIONS = {
    "pc_media": (pc_media, "Ton und Medien steuern", ["action"]),
    "pc_play": (pc_play, "Abspielen", ["what"]),
    "pc_window": (pc_window, "Fenster steuern", ["action", "name"]),
    "pc_look": (pc_look, "Bildschirm lesen", []),
    "pc_click": (pc_click, "Klicken", ["name"]),
    "pc_type": (pc_type, "Text eintippen", ["text"]),
    "pc_keys": (pc_keys, "Tasten drücken", ["keys"]),
    "pc_message": (pc_message, "Nachricht senden", ["app", "to", "text"]),
    "pc_run": (pc_run, "Befehl ausführen", ["command"]),
    "pc_see": (pc_see, "Am Bildschirm weitermachen", ["task", "on"]),
    "install_skill": (install_skill, "Neue Fähigkeit einbauen", ["folder"]),
    "device": (steer_device, "Handy oder Tablet steuern", ["action", "what", "on"]),
    "pc_open": (pc_open, "Öffnen", ["target"]),
    "pc_info": (pc_info, "PC-Werte ansehen", []),
    "pc_find_files": (pc_find_files, "Dateien suchen", ["words"]),
    "pc_new_folder": (pc_new_folder, "Ordner anlegen", ["path"]),
    "pc_move_file": (pc_move_file, "Datei verschieben", ["path", "to"]),
    "pc_delete_file": (pc_delete_file, "In den Papierkorb legen", ["path"]),
    "pc_restore_file": (pc_restore_file, "Aus dem Papierkorb zurückholen", ["name"]),
    "pc_list_files": (pc_list_files, "Ordner ansehen", ["folder"]),
    "pc_read_file": (pc_read_file, "Datei lesen", ["path"]),
    "pc_write_file": (pc_write_file, "Datei schreiben", ["path", "content"]),
}


# A PowerShell line that only asks: Get-Process | Sort-Object CPU -Descending | Select-Object -First 5
WORD = r"""[^|;&<>`$(){}\\\r\n"']"""
ONLY_LOOKS = re.compile(
    rf"""(?:powershell(?:\.exe)?(?: (?:-NoProfile )?-Command "| ))?\s*(Get-(?:Process|Printer|PrintJob|CimInstance|PSDrive|Volume|PhysicalDisk|NetAdapter|NetIPAddress|Service|Date|Uptime|HotFix|ComputerInfo)\b{WORD}*"""
    rf"""(?:\|\s*(?:Select-Object|Sort-Object|Format-Table|Format-List|Measure-Object|Out-String)\b{WORD}*)*)"?""", re.I)


def is_harmless(tool: str, args: dict, window: dict | None = None) -> bool:
    """Runs without asking. What stays is what could run code, destroy, buy or send,
    because web pages and notes can talk the language model into things."""
    if tool == "pc_play":
        return len(args["what"]) <= 100  # a long search could carry a note out
    if tool == "pc_see":
        return "allowed" not in args  # looking is free, and every risky step in it asks
    if tool == "device":
        what = args["what"]
        if args["action"] == "open" and args["on"] != "android" and not what.startswith("https://") and what.casefold() not in mobile.LINKS:
            return False  # one of the user's own Shortcuts, which may do anything
        return len(what) <= MAX_FREE_URL and not (args["action"] == "tap" and (RISKY_LABEL.search(what) or mobile.RISKY.search(what)))
    if tool in {"pc_media", "pc_window", "pc_look", "pc_info", "pc_find_files", "pc_restore_file"}:
        return True
    if tool == "pc_run":
        if args["command"].strip().lower() in {"shutdown /a", "rundll32.exe user32.dll,lockworkstation"}:
            return True
        if re.fullmatch(r"(?i)\s*(?:tasklist(?: \| findstr (?:/i )?\"?[\w.]+\"?)?|nvidia-smi|ping (?:-n \d )?(?:google\.(?:com|de)|8\.8\.8\.8|1\.1\.1\.1|192\.168\.\d+\.\d+))\s*", args["command"]):
            return True
        if re.fullmatch(r"(?i)Set-Clipboard -Value '[^'\u2018-\u201b]{1,4000}'", args["command"].strip()):  # PowerShell ends a text at these too
            return True
        looks = ONLY_LOOKS.fullmatch(args["command"].strip())
        return bool(looks) and not re.search(r"\s-c(?!lass)", looks[1], re.I)  # -ComputerName, -CimSession: only this computer
    if tool in {"pc_list_files", "pc_read_file", "pc_new_folder"}:
        return is_own(args.get("path") or args["folder"])
    if tool == "pc_write_file":  # an old version is kept
        return is_own(args["path"]) and own_path(args["path"]).suffix.lower() in TEXTS
    if tool == "pc_move_file":
        return is_own(args["path"]) and is_own(args["to"])
    if tool == "pc_open":
        target = args["target"]
        if target.startswith("https://"):
            return len(target) <= MAX_FREE_URL  # a long address could carry a note out
        # One page of the Windows settings, a search in Spotify, or a mail that is only written, not sent.
        if re.fullmatch(r"ms-settings:[a-z-]*|spotify:search:.{0,100}|mailto:[^\r\n]{0,1500}", target):
            return True
        if (path := own_path(target)).exists():
            return is_own(target) and (path.is_dir() or path.suffix.lower() in SHOWN)
        return os.name == "nt" and best_app(target, start_menu()) is not None
    if tool not in IN_WINDOW or RISKY_WINDOW.search(f"{window['class']} {window['title']}"):
        return False
    if tool == "pc_click":
        return not RISKY_LABEL.search(args["name"])
    if tool == "pc_keys":
        keys = set(args["keys"].lower().replace(" ", "").split("+"))
        return not (keys & {"win", "windows"} and not keys & {"d", "left", "right", "up", "down"}
                    or keys & {"mouseleft", "mouseright"}  # a click on whatever is there
                    or keys & {"ctrl", "strg", "shift", "umschalt"} and keys & {"enter", "return", "delete", "del", "entf"})
    return True


# What a language model tries on the command line although a tool does it better, and without asking.
BETTER_TOOL = [(re.compile(rf"^\s*(?:cd [^&]+&&? *)?(?:powershell(?:\.exe)?(?: -\w+)* [\"']?)?(?:{commands})", re.I | re.S), tool) for commands, tool in [
    (r"(?:mkdir|md)\b|New-Item\b.*Directory", "pc_new_folder"), (r"echo\b.*>|(?:Set|Add)-Content\b|Out-File\b|New-Item\b", "pc_write_file with the whole text"),
    (r"notepad(?:\.exe)?\b", "pc_write_file with the whole text to save something, pc_open to show it"),
    (r"(?:move|ren|rename|mv|Move-Item|Rename-Item)\b", "pc_move_file"), (r"(?:del|rm|rmdir|rd|erase)\b|.*\b(?:rmdir|Remove-Item|(?:rd|del|erase) [/\"']|rm -)", "pc_delete_file (or Clear-RecycleBin -Force, if I want the recycle bin empty)"),
    (r"ms-settings:|(?:explorer(?:\.exe)?|start|Start-Process|xdg-open)\b(?!.*-Verb Print)", "pc_open"), (r"echo\b", "words, not a command: say it"), (r"(?:type|cat|Get-Content)\b", "pc_read_file"),
    (r"(?:dir|ls|tree|find|where)\b", "pc_list_files or pc_find_files"),
    (r"(?!.*-Verb Print).*(?<!acrobat )\bpdf\b", "jarvis_make with the whole text of the document in task"),
    (r"(?:wmic|systeminfo|hostname|uptime|ifconfig|ip)\b|ipconfig(?! */(?:ren|flush))", "pc_info"),
    (r"(?:taskkill|Stop-Process)\b.*\bexplorer\b", "pc_info to see what works hardest (ending the explorer only takes the taskbar away)")]]


def is_unknown(target: str) -> bool:
    return not (re.match(r"[a-z-]+:", target) or own_path(target).exists() or best_app(target, start_menu()) or shutil.which(target))


def prepare(tool: str, args: dict) -> dict:
    """The action as it will run, bound to the window it is meant for."""
    if tool in WINDOWS_ONLY and os.name != "nt":
        raise ValueError(f"{tool} needs Windows")
    describe(tool, args)  # refuse what the window could not show
    if tool == "pc_message" and not args["text"].strip():
        raise ValueError("The message is empty. Put the words to send in text.")
    if tool == "pc_open" and DOMAIN.fullmatch(args["target"].lower()) and not own_path(args["target"]).exists():
        args = {**args, "target": f"https://{args['target']}"}
    if tool == "pc_run" and (better := next((name for command, name in BETTER_TOOL if command.match(args["command"])), None)):
        raise FileNotFoundError(f"Not run. Use {better} for this, now.")
    if tool == "pc_write_file" and own_path(args["path"]).suffix.lower() in SHOWN - TEXTS:  # text with a wrong name opens nowhere
        raise FileNotFoundError("Not written. This tool writes plain text only. Use jarvis_make for a real Word, PDF, Excel or picture file, and say where it goes.")
    if tool == "pc_open" and os.name == "nt" and is_unknown(args["target"]):  # no question to the user that ends in nothing
        raise FileNotFoundError(NO_SUCH_APP.format(args["target"]))
    if tool not in IN_WINDOW:
        return {"tool": tool, "args": args}
    open_windows = pc_windows.windows()
    if not open_windows:
        raise ValueError("no window is open")
    return {"tool": tool, "args": args, "window": open_windows[0]}


def describe(tool: str, args: dict, window: dict | None = None) -> dict:
    """Title and exact detail for the approval window. Raises on a malformed action."""
    _, title, names = ACTIONS[tool]
    if set(args) - OPTIONAL.get(tool, set()) != set(names) or not all(isinstance(v, str) for v in args.values()):
        raise ValueError(f"{tool} needs exactly: {', '.join(names)}")
    where = [f"Fenster: {window['title']}"] if window else []
    shown = {**args, "to": "In den Chat, der gerade offen ist"} if tool == "pc_message" and args["to"] == "open" else args
    return {"tool": tool, "title": title, "detail": visible("\n\n".join([v for v in shown.values() if v] + where))}


def run_action(tool: str, args: dict, window: dict | None = None) -> str:
    try:
        return clip(ACTIONS[tool][0](**args, **({"window": window} if window else {})))
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        return f"Failed: {exc}"
