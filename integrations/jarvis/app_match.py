# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Which Start menu app a spoken name means: one clear match or none at all."""

import re
from difflib import SequenceMatcher

JUNK = re.compile(r"uninstall|deinstall|entfernen|read ?me|liesmich|hilfe|\bhelp\b|web ?site|webseite|"
                  r"homepage|im web|handbuch|manual|documentation|dokumentation|release notes|lizenz|license", re.I)
JUNK_ID = re.compile(r"^https?:|\.(url|txt|html?|chm|pdf)$", re.I)
# Per group: spoken words, which are also candidate app names in order of preference.
ALIASES = [
    ["browser", "google chrome", "firefox", "brave", "opera gx browser", "opera", "microsoft edge"],
    ["explorer", "dateien", "datei explorer", "file explorer"],
    ["rechner", "calculator", "taschenrechner"], ["editor", "notepad"],
    ["task manager", "taskmanager", "taskmgr", "task manager leistung"], ["paint", "mspaint"], ["eingabeaufforderung", "cmd", "command prompt"],
    ["systemsteuerung", "control panel", "control"],
    ["fortnite", "epic games launcher"], ["minecraft", "minecraft launcher"],  # games that only their launcher starts
    ["einstellungen", "settings"], ["word", "microsoft word"],
    ["vs code", "vscode", "visual studio code"]]

def norm(text):
    return " ".join(re.findall(r"[\w+]+", text.casefold()))

def best_app(name: str, apps: list[dict]) -> dict | None:
    wanted = norm(name.removesuffix(".exe"))
    found = {}
    for app in apps:
        if not JUNK.search(app["Name"]) and not JUNK_ID.search(app["AppID"]):
            found.setdefault(norm(app["Name"]), app)
    if wanted in found:
        return found[wanted]
    for group in ALIASES:
        if wanted in group:
            if hit := next((found[n] for n in group if n in found), None):
                return hit
    hits = [n for n in found if f" {wanted} " in f" {n} "]
    if hits or len(wanted) < 4:
        return found[hits[0]] if len(hits) == 1 else None
    heard = wanted.replace(" ", "")
    scores = []
    for n in found:
        words = n.split()
        # Compare with leading words too ("Epik Games" -> "Epic Games Launcher"). Same first letter only.
        heads = ["".join(words[:i]) for i in range(1, len(words) + 1)]
        scores.append((max(SequenceMatcher(None, heard, h).ratio() for h in heads if h[0] == heard[0])
                       if n[:1] == heard[:1] else 0, n))
    scores.sort(key=lambda s: (-s[0], len(s[1])))  # ties: "Steam" before "Steam Support Center"
    top, n = scores[0] if scores else (0, "")
    second = max((s for s, other in scores[1:] if not other.startswith(n + " ")), default=0)
    return found[n] if top >= 0.78 and top - second >= 0.08 else None
