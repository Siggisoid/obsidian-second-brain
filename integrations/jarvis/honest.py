# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Catches answers that claim something was done although no tool ran, and answers that give
up. Small models do both.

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
GIVES_UP = re.compile(
    r"\b(?:kann|konnte|könnte)\b[^.!?]{0,80}\b(?:nicht|kein\w*)\b|\b(?:nicht möglich|unmöglich|nicht in der lage|keinen zugriff|keine möglichkeit"
    r"|nicht gefunden|nichts gefunden|weiß ich (?:leider )?nicht|text-assistent|sprachmodell)\b|\bhabe? (?:leider )?(?:kein\w*|nicht)\b[^.!?]{0,40}"
    r"\b(?:werkzeug|zugriff|funktion|informationen?|gefunden)\b", re.I)
NO_ORDER = re.compile(r"\?\s*$|^\s*(?:\[Result of|wer|was|wann|wo|wie|wieso|warum|welche|erzähl|erklär)", re.I)
AGAIN = ("You called no tool, so nothing has happened yet. Call the right tool now. "
         "If there is none, say in one sentence, in my language, that you did not do it.")
OTHER_WAY = ("Do not give up yet. You operate this computer, so find another way and do it now, with a tool: pc_open with the full "
             "https:// address if there is no program, web_search to find an address, an answer or how something is done, pc_look and then "
             "pc_click, pc_type or pc_keys to work in a program, pc_run for a command, jarvis_make for anything that has to be made. "
             "One tool failed: take a different one. What I declined stays declined. Only if every way is closed, say in one sentence, in my language, what you tried.")
TRIES = 3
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
    """Answer a chat request with `complete`. An answer that claims too much or gives up goes back, TRIES times at most."""
    raw = complete(body)

    def problem(answer: dict, query: str) -> str | None:
        said = re.sub(r"<think>.*?</think>", "", answer["choices"][0]["message"]["content"] or "", flags=re.S).strip()
        if CLAIM.search(said) and not NO_ORDER.search(query) and used_tool(database, query) is False:
            return AGAIN
        return OTHER_WAY if GIVES_UP.search(said) and not said.endswith("?") else None

    try:
        request, answer = json.loads(body), json.loads(raw)
        order = request["messages"][-1]["content"]
        wrong = None if order.startswith("[Result of") else problem(answer, order)
        tries = 1 if NO_ORDER.search(order) else TRIES  # a question may stay open, after one look
    except (AttributeError, KeyError, IndexError, TypeError, ValueError):
        return raw  # nothing this check understands
    for _ in range(tries):
        if not wrong:
            break
        request["messages"] += [{"role": "assistant", "content": answer["choices"][0]["message"]["content"]},
                                {"role": "user", "content": wrong}]
        try:
            answer = json.loads(complete(json.dumps(request).encode()))
            wrong = problem(answer, wrong)
        except (OSError, KeyError, IndexError, TypeError, ValueError):
            break
    if wrong == AGAIN:
        answer["choices"][0]["message"]["content"] = NOTHING_DONE
    return json.dumps(answer).encode()
