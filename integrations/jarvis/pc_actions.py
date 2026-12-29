# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""What Jarvis may do on this computer. start.py calls run_action, and only
after the user approved exactly this action in the Jarvis window."""

import json
import os
import platform
import shutil
import signal
import subprocess
from datetime import datetime
from pathlib import Path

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


def open_on_windows(target: str) -> None:
    try:
        os.startfile(target)
    except OSError:  # Store apps such as Spotify are only known to the Start menu
        listed = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json @(Get-StartApps)"],
            capture_output=True, encoding="utf-8", errors="replace", timeout=30,
        )
        app = start_menu_app(target, json.loads(listed.stdout or "[]"))
        if not app:
            raise FileNotFoundError(
                f"There is no app called {target}. For a website call pc_open again with its "
                "full address, starting with https://."
            ) from None
        os.startfile(app)


def pc_open(target: str) -> str:
    if target.startswith("-"):
        return f"Could not open {target}."
    path = Path(target).expanduser()
    if path.exists():
        target = str(path.resolve())
    is_link = path.exists() or target.startswith(("http://", "https://"))
    if os.name == "nt":
        open_on_windows(target)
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


ACTIONS = {
    "pc_run": (pc_run, "Befehl ausführen", ["command"]),
    "pc_open": (pc_open, "Öffnen", ["target"]),
    "pc_list_files": (pc_list_files, "Ordner ansehen", ["folder"]),
    "pc_read_file": (pc_read_file, "Datei lesen", ["path"]),
    "pc_write_file": (pc_write_file, "Datei schreiben", ["path", "content"]),
}


def describe(tool: str, args: dict) -> dict:
    """Title and exact detail for the approval window. Raises on a malformed action."""
    _, title, names = ACTIONS[tool]
    if set(args) != set(names) or not all(isinstance(args[n], str) for n in names):
        raise ValueError(f"{tool} needs exactly: {', '.join(names)}")
    return {"title": title, "detail": visible("\n\n".join(args[n] for n in names))}


def run_action(tool: str, args: dict) -> str:
    try:
        return clip(ACTIONS[tool][0](**args))
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as exc:
        return f"Failed: {exc}"
