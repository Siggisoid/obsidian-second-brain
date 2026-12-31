# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Long jobs: takes orders, lets make.py work on one after the other, and says when one is done."""

import json
import os
import re
import shutil
import subprocess
import threading
import time
from collections import deque
from datetime import date
from pathlib import Path

import pictures
from pc_actions import stop_tree

PACKAGES = ["mcp<2", "requests", "python-dotenv", "pillow", "numpy", "openpyxl", "python-docx", "python-pptx", "fpdf2", "av"]
SHOWN = {".blend", ".html", ".pdf", ".png", ".jpg", ".docx", ".xlsx", ".pptx", ".txt", ".md", ".csv"}  # opening these runs nothing
FILLER = re.compile(r"^(?:bitte|mir|mal|uns|jarvis|kannst|könntest|du|ein|eine|einen|einem|das|die|den|der|baue?|erstelle?|mache?|"
                    r"modelliere?|konstruiere?|programmiere?|schreibe?|entwirf|designe?|generiere?)\b[\s,]*", re.I)


def works_home() -> Path:
    desktop = Path.home() / "Desktop"
    return (desktop if desktop.is_dir() else Path.home()) / "Jarvis Werke"


def title_of(order: str) -> str:
    title, before = re.sub(r"[^\w\s-]", " ", order).strip(), None
    while title != before:
        before, title = title, FILLER.sub("", title)
    title = " ".join(title.split()[:6]).strip(" .-")[:48]
    return title[:1].upper() + title[1:] or "Auftrag"


class Workbench:
    def __init__(self, start, helper, announce):
        """start(args) runs make.py, helper() is "claude", "mind" or "", announce(text, model) reports the end."""
        self.start, self.helper, self.announce = start, helper, announce
        self.waiting: deque[tuple[str, Path]] = deque()
        self.now: dict | None = None
        self.process: subprocess.Popen | None = None
        self.offer = None  # offer(folder, summary): what happens with a finished skill for Jarvis himself (skills.py)
        self.wake = threading.Condition()

    def works(self) -> list[Path]:
        """Finished and unfinished pieces, the newest first."""
        home = works_home()
        folders = [p for p in home.iterdir() if p.is_dir() and p.name != pictures.FOLDER] if home.is_dir() else []
        return sorted(folders, key=lambda p: p.stat().st_mtime, reverse=True)

    def order(self, text: str, improve: bool = False, title: str = "", prepare=None) -> str:
        """prepare(folder) lays something into the new folder before the work begins."""
        with self.wake:
            folder = next(iter(self.works()), None) if improve else None
            if folder:
                text = (f"{text}\n\nThis is about the work that is already in this folder. Look at it first (read_file with an "
                        f"empty name, plan.md, picture.png), then make it really better, or start over in a better way.")
            else:
                name = f"{date.today():%Y-%m-%d} {title or title_of(text)}"
                taken = {p.name for p in self.works()} | {f.name for _, f, _ in self.waiting}
                folder = works_home() / next(n for n in [name, *(f"{name} {i}" for i in range(2, 1000))] if n not in taken)
            self.waiting.append((text, folder, prepare))
            self.wake.notify()
            return "queued" if self.now or len(self.waiting) > 1 else "started"

    def status(self) -> dict | None:
        now = self.now
        if not now:
            return None
        try:
            step = json.loads((now["folder"] / ".status.json").read_text(encoding="utf-8"))["step"]
        except (OSError, ValueError, KeyError):
            step = "Ich fange an"
        return {"title": now["title"], "step": step, "since": now["since"], "waiting": len(self.waiting), "helper": now.get("helper", "")}

    def stop(self) -> bool:
        with self.wake:
            self.waiting.clear()
            if not self.process:
                return False
            self.now["stopped"] = True
            stop_tree(self.process)
            return True

    def run(self) -> None:
        while True:
            with self.wake:
                while not self.waiting:
                    self.wake.wait()
                text, folder, prepare = self.waiting.popleft()
                title = re.sub(r"^\d{4}-\d\d-\d\d ", "", folder.name)
                self.now = {"title": title, "folder": folder, "since": time.time()}
            try:
                folder.mkdir(parents=True, exist_ok=True)
                if prepare:
                    prepare(folder)
                self.do(text, folder, title)
            except Exception as exc:  # one broken order must not end the workbench
                print(f"Workbench: {type(exc).__name__}: {exc}")
                self.announce(f"Sir, bei {title} ist mir etwas dazwischengekommen.", None)
            finally:
                self.now = self.process = None

    def do(self, text: str, folder: Path, title: str) -> None:
        for name in (".result.json", ".status.json"):
            (folder / name).unlink(missing_ok=True)
        helper = self.helper()
        if helper == "claude" and not shutil.which("claude"):
            helper = ""
        self.now["helper"] = helper
        self.process = self.start([str(folder), text, *([f"--{helper}"] if helper else [])])
        if not self.process:
            raise RuntimeError("uv is missing")
        said = ""
        while self.process.poll() is None:
            time.sleep(1)
            try:
                now = json.loads((folder / ".status.json").read_text(encoding="utf-8")).get("say", "")
            except (OSError, ValueError):
                continue
            if now and now != said:
                self.announce(now, None)
            said = now or said
        if self.now.get("stopped"):
            return
        try:
            done = json.loads((folder / ".result.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            done = {"ok": False, "summary": "", "file": ""}
        if done["ok"] and self.offer and ((folder / "skill.json").is_file() or (folder / "wissen.md").is_file() or (folder / "ui").is_dir()):
            return self.offer(folder, done["summary"])
        made = (folder / "model.glb").is_file()
        if done["ok"]:
            said = f"Sir, ich bin fertig. {done['summary']}"
        elif done["summary"]:
            said = f"Sir, {title} ist nichts geworden. {done['summary']}"
        elif made:
            said = f"Sir, {title} ist nicht perfekt geworden, aber ich zeige Ihnen, wie weit ich gekommen bin."
        else:
            said = f"Sir, an {title} bin ich diesmal gescheitert. Soll ich es anders versuchen?"
        self.announce(said, folder.name if made else None)
        if os.name == "nt" and (done["ok"] or made):
            file = folder / (done["file"] or "scene.blend")
            safe = file.is_file() and file.suffix.lower() in SHOWN and file.resolve().is_relative_to(folder.resolve())
            os.startfile(file if safe else folder)
