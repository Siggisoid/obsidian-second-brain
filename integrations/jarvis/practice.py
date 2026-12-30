# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""A training ground: Jarvis with his real mind, on a pretended computer.

    uv run integrations/jarvis/practice.py <folder> <orders.json> <answers.jsonl> [model]

orders.json is [{"id": "a1", "turns": ["Öffne Spotify", "Mach lauter"]}]. The answers say what he
replied, how long it took and what he did. Nothing is started, clicked, typed, written or run on
this computer, and the vault is an invented one: everything lives in <folder>. The Start menu and
the web search are real. Jarvis himself must not be running, both use the same ports.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from http.server import ThreadingHTTPServer
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ROOT, ORDERS, ANSWERS = (Path(a).resolve() for a in sys.argv[1:4])
MODEL = sys.argv[4] if len(sys.argv) > 4 else "qwen3.5:4b"
VAULT, USER = ROOT / "vault", ROOT / "user"
os.environ["OPENJARVIS_HOME"] = str(ROOT / "home")
os.environ["OBSIDIAN_VAULT_PATH"] = str(VAULT)

import pc_actions  # noqa: E402
import pc_windows  # noqa: E402
import start  # noqa: E402

SHOWS = {
    "editor": "Datei|Bearbeiten|Ansicht|Textfeld|Schließen",
    "discord": "Freunde|Nachricht senden an #allgemein|Lukas|Mia|Einstellungen|Stummschalten|Anrufen",
    "youtube": "Suchen|Startseite|Abos|Wiedergabe (k)|Vollbild (f)|Lofi Beats zum Lernen|Minecraft Folge 12|Werbung überspringen",
    "spotify": "Suche|Start|Bibliothek|Play|Weiter|Zurück|Zufallswiedergabe|Lieblingssongs|Deep Focus",
    "einstellungen": "System|Bluetooth und Geräte|Netzwerk und Internet|Personalisierung|Apps|Windows Update|Bluetooth|Nachtmodus|Helligkeit",
    "": "Adress- und Suchleiste|Zurück|Neu laden|Suchen|Einstellungen|Anmelden|Alle akzeptieren|Herunterladen",
}
SHELL = {  # what a command pretends to print: the first word found in it
    "psdrive": "Name Used(GB) Free(GB)\nC 779 152", "volume": "C 152 GB free of 931 GB", "logicaldisk": "C: 163208757248 999653638144",
    "ipconfig": "IPv4-Adresse: 192.168.178.40", "ipaddress": "192.168.178.40", "get-process": "chrome 1800 MB\nDiscord 600 MB",
    "uptime": "29.12.2026 18:02", "computerinfo": "Windows 11 Pro, AMD Ryzen 7 5700X, 32 GB RAM", "videocontroller": "NVIDIA GeForce RTX 5070 Ti",
    "nvidia-smi": "NVIDIA GeForce RTX 5070 Ti, 45 C, 12 %", "processor": "AMD Ryzen 7 5700X", "memory": "32 GB, 19 GB free",
}
NOTES = {
    "People/Mia.md": ("person", "Mia ist die Schwester von Alex.\n\nMia hat am 14. Februar Geburtstag. Sie mag Sushi und Katzen."),
    "People/Lukas.md": ("person", "Lukas ist der beste Freund von Alex.\n\nLukas spielt gern Fortnite. Alex schuldet ihm 15 Euro."),
    "Projects/Baumhaus.md": ("project", "Projekt Baumhaus von Alex.\n\nZiel: ein Baumhaus im Garten bis Mai 2027. Budget 400 Euro.\n\n"
                                        "- [ ] Holz kaufen\n- [ ] Plan zeichnen"),
}
did: list[dict] = []
windows: list[dict] = []


def note(**what) -> None:
    did.append(what)


def window(title: str, program: str, kind: str = "Chrome_WidgetWin_1") -> dict:
    return {"handle": time.perf_counter_ns(), "title": title, "class": kind, "program": rf"C:\Program Files\App\{program}"}


def find(handle: int) -> dict:
    return next(w for w in windows if w["handle"] == handle)


def startfile(target, *_) -> None:
    target = str(target)
    if target.startswith("shell:AppsFolder\\"):
        name = next(a["Name"] for a in pc_actions.start_menu() if a["AppID"] == target.split("\\", 1)[1])
        new = window(name, name.replace(" ", "") + ".exe")
    elif target.startswith(("http://", "https://")):
        new = window(re.sub(r"https?://(www\.)?", "", target)[:60] + " - Google Chrome", "chrome.exe")
    elif target.startswith("ms-settings:"):
        new = window("Einstellungen", "SystemSettings.exe", "ApplicationFrameWindow")
    elif Path(target).exists():
        new = window(Path(target).name, "explorer.exe", "CabinetWClass")
    else:
        raise FileNotFoundError(target)
    note(started=target)
    windows.insert(0, new)


def focus(handle: int) -> None:
    front = find(handle)
    windows.remove(front)
    windows.insert(0, front)
    note(front=front["title"])


def look(handle: int) -> list[dict]:
    title = find(handle)["title"].casefold()
    shown = next(names for word, names in SHOWS.items() if word in title)
    return [{"name": name, "type": "Button", "x": 1, "y": 1} for name in shown.split("|")]


class Pretended:
    """A module with some of its functions replaced."""

    def __init__(self, module, **replaced):
        self.__dict__.update(replaced)
        self.module = module

    def __getattr__(self, name):
        return getattr(self.module, name)


class User32:
    def PostMessageW(self, handle, *_):  # noqa: N802
        gone = find(handle)
        windows.remove(gone)
        note(closed=gone["title"])

    def ShowWindow(self, handle, size):  # noqa: N802
        note(sized=find(handle)["title"], to=size)


def browse(args, **_) -> None:
    note(browser=args)
    windows.insert(0, window(f"{args[-1]} - {Path(args[0]).stem.title()}", Path(args[0]).name))


def shell(command: str) -> str:
    note(ran=command)
    return "exit code 0\n" + next((said for word, said in SHELL.items() if word in command.casefold()), "")


def in_folder(path: str) -> str:
    """The same place inside the pretended home folder."""
    rest = re.sub(r"(?i)^(~|%userprofile%|\$env:userprofile|\$home|[a-z]:[\\/]users[\\/][^\\/]+|[a-z]:)", "", str(path)).lstrip("\\/")
    place = (USER / rest).resolve()
    if not place.is_relative_to(USER):
        raise PermissionError("Access denied")
    return str(place)


def in_home(tool: str, name: str):
    action, title, names = pc_actions.ACTIONS[tool]

    def pretended(**args):
        is_path = tool != "pc_open" or re.search(r"[\\/]", args[name]) and not re.match(r"[a-z-]+:(//|[a-z])", args[name])
        return action(**{**args, name: in_folder(args[name])} if is_path else args).replace(str(USER), r"C:\Users\Alex")

    pc_actions.ACTIONS[tool] = (pretended, title, names)


def pretend() -> None:
    menu = pc_actions.start_menu()
    pc_actions.start_menu = lambda: menu
    pc_actions.start_menu.cache_clear = lambda: None
    pc_actions.os = Pretended(os, startfile=startfile)
    pc_actions.subprocess = Pretended(subprocess, Popen=browse)
    pc_windows.windows = lambda: list(windows)
    pc_windows.focus, pc_windows.look, pc_windows.user32 = focus, look, User32
    pc_windows.type_text = lambda text: note(typed=text)
    pc_windows.press = lambda codes: note(pressed=codes)
    pc_windows.click = lambda x, y: None
    pc_actions.ACTIONS["pc_run"] = (shell, *pc_actions.ACTIONS["pc_run"][1:])
    for tool, name in (("pc_open", "target"), ("pc_list_files", "folder"), ("pc_read_file", "path"), ("pc_write_file", "path")):
        in_home(tool, name)
    real = pc_actions.run_action

    def run_action(tool, args, window=None):
        result = real(tool, args, window)
        note(tool=tool, args=args, result=result[:300])
        return result

    start.run_action = run_action
    start.bench.order = lambda text, improve=False: note(make=text, improve=improve) or "started"
    start.bench.works = lambda: [USER / "2026-12-29 3D-Hand"]


def prepare_folder() -> None:
    if not VAULT.exists():
        subprocess.run([sys.executable, REPO / "scripts" / "bootstrap_vault.py", "--path", VAULT, "--name", "Alex Beispiel"],
                       check=True, capture_output=True)
        for name, (kind, text) in NOTES.items():
            (VAULT / name).write_text(f"---\ntype: {kind}\ndate: 2026-12-01\ntags: [{kind}]\nai-first: true\n---\n"
                                      f"## For future agent\n{text}\n", encoding="utf-8")
    for name, text in {"Desktop/einkaufsliste.txt": "Milch\nEier\n", "Documents/hausaufgaben.txt": "Mathe: Seite 42, Aufgabe 3 bis 5, bis Freitag.\n",
                       "Pictures/urlaub1.jpg": "", "Downloads/rechnung.pdf": ""}.items():
        (USER / name).parent.mkdir(parents=True, exist_ok=True)
        (USER / name).write_text(text, encoding="utf-8")
    shutil.rmtree(ROOT / "home" / "personas", ignore_errors=True)  # always today's persona
    subprocess.run([sys.executable, Path(__file__).with_name("setup_jarvis.py"), "--vault", VAULT], check=True, stdout=subprocess.DEVNULL)
    subprocess.run([shutil.which("jarvis"), "config", "set", "intelligence.default_model", MODEL], check=True, stdout=subprocess.DEVNULL)


def talk(order: dict) -> dict:
    windows[:] = [window("Neuer Tab - Google Chrome", "chrome.exe"), window("Unbenannt - Editor", "Notepad.exe", "Notepad"),
                  window("Freunde - Discord", "Discord.exe")]
    start.waiting.clear()
    turns, left = [], list(order["turns"])
    while left and len(turns) < 15:
        text, began = left.pop(0), time.time()
        did.clear()
        answer = start.converse(order["id"], text)
        turns.append({"you": text, "jarvis": answer, "seconds": round(time.time() - began, 1), "did": list(did)})
        if answer.endswith("Ja oder nein?") and not (left and start.remote.verdict(left[0]) is not None):
            left.insert(0, "Ja")
    start.talks.pop(order["id"], None)
    start.asked.pop(order["id"], None)
    return {"id": order["id"], "turns": turns}


def main() -> None:
    orders = json.loads(ORDERS.read_text(encoding="utf-8"))
    ui = ThreadingHTTPServer(("127.0.0.1", start.UI_PORT), start.Face)
    prepare_folder()
    pretend()
    threading.Thread(target=ui.serve_forever, daemon=True).start()
    start.start_ollama()
    with (ROOT / "server.log").open("w") as log:
        server = subprocess.Popen([shutil.which("jarvis"), "serve", "--host", "127.0.0.1", "--port", str(start.API_PORT)],
                                  env={"JARVIS_NUM_CTX": "32768", **os.environ}, stdout=log, stderr=subprocess.STDOUT,
                                  start_new_session=os.name != "nt")
        try:
            start.warm_up()
            for order in orders:
                with ANSWERS.open("a", encoding="utf-8") as file:
                    file.write(json.dumps(talk(order), ensure_ascii=False) + "\n")
        finally:
            pc_actions.stop_tree(server)


if __name__ == "__main__":
    main()
