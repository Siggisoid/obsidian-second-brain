# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Catches answers that claim something was done although no tool ran. Small models do that.

OpenJarvis writes every turn with its tool calls to traces.db before it answers.
"""

import json
import re
import sqlite3
from collections.abc import Callable
from contextlib import closing
from pathlib import Path

DONE = (r"(?:geöffnet|gestartet|geschlossen|gestellt|gesetzt|gemacht|erstellt|gebaut|gemalt|gezeichnet|gespeichert|"
        r"notiert|gelöscht|geschickt|gesendet|eingestellt|angerufen|geändert|verschoben|kopiert|gedrückt|geklickt|"
        r"eingegeben|abgespielt|eingeschaltet|ausgeschaltet|ausgeführt|heruntergefahren|fertiggestellt|erledigt)")
CLAIM = re.compile(
    rf"\bich habe\b(?!.{{0,80}}\bnicht\b)[^.!?]{{0,120}}\b{DONE}\b"
    rf"|\b(?:wurde|wurden|ist|sind|wird)(?: jetzt| nun| gerade)? {DONE}\b"
    r"|^(?:gut, |okay, )?ich (?:öffne|starte|schließe|spiele|stelle|baue|male|zeichne|speichere|rufe|führe|drücke|klicke|"
    r"merke|notiere|lösche|schreibe|setze)\b|^(?:erledigt|fertig)\b", re.I)
NO_ORDER = re.compile(r"\?\s*$|^\s*(?:\[Result of|wer|was|wann|wo|wie|wieso|warum|welche|erzähl|erklär)", re.I)
AGAIN = ("You called no tool, so nothing has happened yet. Call the right tool now. "
         "If there is none, say in one sentence, in my language, that you did not do it.")
NOTHING_DONE = "Das habe ich nicht geschafft, es ist nichts passiert. Sag es bitte noch einmal mit anderen Worten."


def used_tool(database: Path, query: str) -> bool | None:
    """Whether a tool ran in the newest turn with this text. None: not recorded."""
    try:
        with closing(sqlite3.connect(f"{database.as_uri()}?mode=ro", uri=True, timeout=2)) as db:
            turn = db.execute("SELECT trace_id FROM traces WHERE query = ? ORDER BY rowid DESC LIMIT 1", (query,)).fetchone()
            return turn and bool(db.execute(
                "SELECT 1 FROM trace_steps WHERE trace_id = ? AND step_type = 'tool_call' LIMIT 1", turn).fetchone())
    except sqlite3.Error:
        return None


def checked(complete: Callable[[bytes], bytes], body: bytes, database: Path) -> bytes:
    """Answer a chat request with `complete`, once more when the answer claims too much."""
    raw = complete(body)

    def is_false(answer: dict, query: str) -> bool:
        said = re.sub(r"<think>.*?</think>", "", answer["choices"][0]["message"]["content"] or "", flags=re.S)
        return bool(CLAIM.search(said.strip())) and used_tool(database, query) is False

    try:
        request, answer = json.loads(body), json.loads(raw)
        order = request["messages"][-1]["content"]
        if NO_ORDER.search(order) or not is_false(answer, order):
            return raw
    except (KeyError, IndexError, TypeError, ValueError):
        return raw  # nothing this check understands
    message = answer["choices"][0]["message"]
    request["messages"] += [{"role": "assistant", "content": message["content"]}, {"role": "user", "content": AGAIN}]
    try:
        second = json.loads(complete(json.dumps(request).encode()))
        if not is_false(second, AGAIN):
            return json.dumps(second).encode()
    except (OSError, KeyError, IndexError, TypeError, ValueError):
        pass
    message["content"] = NOTHING_DONE
    return json.dumps(answer).encode()
