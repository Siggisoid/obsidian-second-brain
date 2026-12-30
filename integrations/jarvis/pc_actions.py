# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""What Jarvis may do on this computer. start.py calls run_action: at once for what
is_harmless allows, otherwise only after the user approved exactly this action."""

import functools
import json
import os
import platform
import re
import shutil
import signal
import subprocess
import time
from datetime import datetime
from pathlib import Path

import pc_windows
from app_match import JUNK, best_app, norm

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


def pc_run(command: str) -> str:
    process = subprocess.Popen(
        command, shell=True, cwd=Path.home(), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT, text=True, errors="replace", start_new_session=os.name != "nt",
        encoding=console_encoding(),
    )
    try:
        output, _ = process.communicate(timeout=RUN_TIMEOUT)
    except subprocess.TimeoutExpired:
        stop_tree(process)
        return f"Stopped after {RUN_TIMEOUT} seconds without finishing."
    return f"exit code {process.returncode}\n{output}"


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
        return {"target": name}, answer
    if browser:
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
    if name in SITES:
        return {"target": SITES[name]}, f"Ich öffne {name.title()}."
    if DOMAIN.fullmatch(name):
        return {"target": f"https://{name}"}, f"Ich öffne {name}."
    raise ValueError(f"No program is called {name}.")


def spoken_names() -> str:
    """Words the speech recognition should expect; OpenJarvis takes 200 letters."""
    names = [a["Name"] for a in start_menu() if not JUNK.search(a["Name"])] if os.name == "nt" else []
    system = re.compile(r"windows|microsoft|treiber|driver|tool|setup|config|\d", re.I)
    names = [n for n in names if len(n) < 20 and len(n.split()) < 4 and not system.search(n)]
    hint = "Jarvis, öffne, schließe, lauter, leiser, YouTube"
    for name in names:
        if len(hint) + len(name) + 2 <= 200:
            hint += f", {name}"
    return hint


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
        subprocess.Popen([pc_windows.browser(browser), target], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL)
        return f"Opened {target} in {browser}."
    path = Path(target).expanduser()
    if path.exists():
        target = str(path.resolve())
    is_link = path.exists() or target.startswith(("http://", "https://"))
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


def pc_list_files(folder: str) -> str:
    entries = sorted(Path(folder).expanduser().iterdir(), key=lambda p: p.name.lower())
    return "\n".join(p.name + ("/" if p.is_dir() else "") for p in entries) or "(empty)"


def pc_read_file(path: str) -> str:
    with Path(path).expanduser().open(encoding="utf-8", errors="replace") as file:
        return file.read(MAX_OUTPUT + 1)


def pc_write_file(path: str, content: str) -> str:
    target = Path(path).expanduser()
    target.parent.mkdir(parents=True, exist_ok=True)
    kept = ""
    if target.exists():
        copy = target.with_name(f"{target.name}.{datetime.now():%Y%m%d-%H%M%S}.bak")
        shutil.copy2(target, copy)
        kept = f" The old version is {copy}."
    target.write_text(content, encoding="utf-8")
    return f"Wrote {target}.{kept}"


def pc_media(action: str) -> str:
    for key in pc_windows.media_keys(action):
        pc_windows.press([key])
    return f"Done: {action}."


def pc_window(action: str, name: str) -> str:
    open_windows = pc_windows.windows()
    window = pc_windows.find_window(name, open_windows)
    if action == "show":
        pc_windows.focus(window["handle"])
    elif action == "close":  # like the X: the program can still ask about unsaved work
        pc_windows.user32().PostMessageW(window["handle"], 0x10, 0, 0)
    elif action in WINDOW_SIZES:
        pc_windows.user32().ShowWindow(window["handle"], WINDOW_SIZES[action])
    else:
        raise ValueError(f"Unknown action {action!r}. Use show, minimize, maximize or close.")
    return f"Done: {action} {window['title']}."


def pc_look(window: dict) -> str:
    others = [w["title"] for w in pc_windows.windows() if w["handle"] != window["handle"]]
    names = dict.fromkeys(i["name"] for i in pc_windows.look(window["handle"]))
    return f"In front: {window['title']}\nBehind it: {'; '.join(others) or 'nothing'}\nIt shows:\n" + "\n".join(names)


def pc_click(name: str, window: dict) -> str:
    pc_windows.focus(window["handle"])
    item = pc_windows.pick(name, pc_windows.look(window["handle"]))
    pc_windows.click(item["x"], item["y"])
    return f"Clicked {item['name']} in {window['title']}."


def pc_type(text: str, window: dict) -> str:
    pc_windows.focus(window["handle"])
    pc_windows.type_text(text)
    return f"Typed it into {window['title']}."


def pc_keys(keys: str, window: dict) -> str:
    codes = pc_windows.key_codes(keys)
    pc_windows.focus(window["handle"])
    time.sleep(0.05)
    pc_windows.press(codes)
    return f"Pressed {keys} in {window['title']}."


NO_SUCH_APP = ("There is no app or file called {}. Do not give up: is it a website? Then call pc_open with its full address, "
               "starting with https://. You do not know the address: find it with web_search. Files: pc_list_files shows what is there.")
MAX_FREE_URL = 200
RISKY_WINDOW = re.compile(  # typing here runs programs
    r"ConsoleWindowClass|CASCADIA|#32770|PowerShell|Eingabeaufforderung|Terminal|Visual Studio Code|Registrierungs", re.I)
RISKY_LABEL = re.compile(
    r"kauf|bezahl|bestell|send|löschen|entfern|überweis|abonnier|deinstall|format|buy|pay|order|delete|remove|erlauben", re.I)
OPTIONAL = {"pc_open": {"browser"}}
WINDOW_SIZES = {"minimize": 6, "maximize": 3}
# These act on the window in front. It is fixed when Jarvis asks, so that what the
# user approves is also where it happens.
IN_WINDOW = {"pc_look", "pc_click", "pc_type", "pc_keys"}
WINDOWS_ONLY = IN_WINDOW | {"pc_media", "pc_window"}
ACTIONS = {
    "pc_media": (pc_media, "Ton und Medien steuern", ["action"]),
    "pc_window": (pc_window, "Fenster steuern", ["action", "name"]),
    "pc_look": (pc_look, "Bildschirm lesen", []),
    "pc_click": (pc_click, "Klicken", ["name"]),
    "pc_type": (pc_type, "Text eintippen", ["text"]),
    "pc_keys": (pc_keys, "Tasten drücken", ["keys"]),
    "pc_run": (pc_run, "Befehl ausführen", ["command"]),
    "pc_open": (pc_open, "Öffnen", ["target"]),
    "pc_list_files": (pc_list_files, "Ordner ansehen", ["folder"]),
    "pc_read_file": (pc_read_file, "Datei lesen", ["path"]),
    "pc_write_file": (pc_write_file, "Datei schreiben", ["path", "content"]),
}


def is_harmless(tool: str, args: dict, window: dict | None = None) -> bool:
    """Runs without asking. What stays is what could run code, destroy, buy or send,
    because web pages and notes can talk the language model into things."""
    if tool in {"pc_media", "pc_window", "pc_look"}:
        return True
    if tool == "pc_open":
        target = args["target"]
        if target.startswith("https://"):
            return len(target) <= MAX_FREE_URL  # a long address could carry a note out
        if re.fullmatch(r"ms-settings:[a-z-]*", target):  # one page of the Windows settings
            return True
        return os.name == "nt" and not Path(target).exists() and best_app(target, start_menu()) is not None
    if tool not in IN_WINDOW or RISKY_WINDOW.search(f"{window['class']} {window['title']}"):
        return False
    if tool == "pc_click":
        return not RISKY_LABEL.search(args["name"])
    if tool == "pc_keys":
        keys = set(args["keys"].lower().replace(" ", "").split("+"))
        return not (keys & {"win", "windows"} and not keys & {"d", "left", "right", "up", "down"}
                    or keys & {"ctrl", "strg", "shift", "umschalt"} and keys & {"enter", "return", "delete", "del", "entf"})
    return True


def is_unknown(target: str) -> bool:
    return not (re.match(r"[a-z-]+:", target) or Path(target).expanduser().exists() or best_app(target, start_menu()) or shutil.which(target))


def prepare(tool: str, args: dict) -> dict:
    """The action as it will run, bound to the window it is meant for."""
    if tool in WINDOWS_ONLY and os.name != "nt":
        raise ValueError(f"{tool} needs Windows")
    describe(tool, args)  # refuse what the window could not show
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
    return {"tool": tool, "title": title, "detail": visible("\n\n".join([v for v in args.values() if v] + where))}


def run_action(tool: str, args: dict, window: dict | None = None) -> str:
    try:
        return clip(ACTIONS[tool][0](**args, **({"window": window} if window else {})))
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        return f"Failed: {exc}"
