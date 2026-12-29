# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""What Jarvis may do on this computer. start.py calls run_action: at once for what
is_harmless allows, otherwise only after the user approved exactly this action."""

import json
import os
import platform
import shutil
import signal
import subprocess
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urlsplit

import pc_windows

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


def start_menu_app(name: str, apps: list[dict]) -> str | None:
    """The launch target of the Start menu app called `name`, exact match first."""
    wanted = name.casefold()
    hits = [a for a in apps if wanted in a["Name"].casefold()]
    hits.sort(key=lambda a: (a["Name"].casefold() != wanted, len(a["Name"])))
    return f"shell:AppsFolder\\{hits[0]['AppID']}" if hits else None


def start_menu() -> list[dict]:
    listed = subprocess.run(
        ["powershell", "-NoProfile", "-Command",
         "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json @(Get-StartApps)"],
        capture_output=True, encoding="utf-8", errors="replace", timeout=20,
    )
    return json.loads(listed.stdout or "[]")


def open_on_windows(target: str, is_link: bool) -> None:
    # The Start menu first: it knows Store apps such as Spotify, and is_harmless trusts it.
    if app := None if is_link else start_menu_app(target, start_menu()):
        os.startfile(app)
        return
    try:
        os.startfile(target)
    except OSError:
        if not is_link:
            raise FileNotFoundError(
                f"There is no app called {target}. For a website call pc_open again with its "
                "full address, starting with https://."
            ) from None
        raise


def pc_open(target: str) -> str:
    if target.startswith("-"):
        return f"Could not open {target}."
    path = Path(target).expanduser()
    if path.exists():
        target = str(path.resolve())
    is_link = path.exists() or target.startswith(("http://", "https://"))
    if os.name == "nt":
        open_on_windows(target, is_link)
        return f"Opened {target}."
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


def is_harmless(tool: str, args: dict) -> bool:
    """Runs without asking: it changes no data and tells nobody anything."""
    if tool == "pc_media":
        return True
    if tool == "pc_window":
        return args["action"] in {"show", *WINDOW_SIZES}
    if tool != "pc_open":
        return False
    url = urlsplit(args["target"])
    if url.scheme == "https":  # a longer address could carry data out
        return not (url.path.strip("/") or url.query or url.fragment or url.username or url.port)
    # Only a plain app name: a path or a file could be anything.
    if os.name != "nt" or not args["target"].replace(" ", "").isalnum() or Path(args["target"]).exists():
        return False
    return start_menu_app(args["target"], start_menu()) is not None


def prepare(tool: str, args: dict) -> dict:
    """The action as it will run, bound to the window it is meant for."""
    if tool in WINDOWS_ONLY and os.name != "nt":
        raise ValueError(f"{tool} needs Windows")
    describe(tool, args)  # refuse what the window could not show
    if tool not in IN_WINDOW:
        return {"tool": tool, "args": args}
    open_windows = pc_windows.windows()
    if not open_windows:
        raise ValueError("no window is open")
    return {"tool": tool, "args": args, "window": open_windows[0]}


def describe(tool: str, args: dict, window: dict | None = None) -> dict:
    """Title and exact detail for the approval window. Raises on a malformed action."""
    _, title, names = ACTIONS[tool]
    if set(args) != set(names) or not all(isinstance(args[n], str) for n in names):
        raise ValueError(f"{tool} needs exactly: {', '.join(names)}")
    where = [f"Fenster: {window['title']}"] if window else []
    return {"tool": tool, "title": title, "detail": visible("\n\n".join([args[n] for n in names] + where))}


def run_action(tool: str, args: dict, window: dict | None = None) -> str:
    try:
        return clip(ACTIONS[tool][0](**args, **({"window": window} if window else {})))
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        return f"Failed: {exc}"
