# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""MCP server that lets Jarvis ask to use this computer.

Jarvis also reads web pages and notes, and text in them can try to give orders.
So these tools do nothing themselves: they hand the action to the Jarvis window
(start.py), which shows it word for word and runs it only after a click there.
They return at once, because OpenJarvis gives up on a tool after 30 seconds and
an approval may take longer; the result comes back as the next chat message.
"""

import json
import os
import platform
import urllib.request
from datetime import datetime, timedelta

from mcp.server.fastmcp import FastMCP

FACE = "http://127.0.0.1:5173"
SYSTEM = {"Darwin": "macOS"}.get(platform.system(), platform.system())
NO_WINDOW = "Not possible: the Jarvis window (start.py) is not running."

mcp = FastMCP("jarvis-pc")


def call_face(path: str, data: dict) -> None:
    request = urllib.request.Request(
        FACE + path, json.dumps(data).encode("utf-8"), {"Content-Type": "application/json"}
    )
    # No proxy: this never leaves the computer.
    urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=10).close()


def propose(tool: str, **args: str) -> str:
    try:
        call_face("/action", {"tool": tool, "args": args})
    except OSError:
        return NO_WINDOW
    return (
        "Waiting for the user's approval in the Jarvis window. It has NOT run yet. Say in one "
        "sentence what you want to do, then stop. The result arrives as the next message."
    )


@mcp.tool(description=(
    f"Run one shell command on the user's {SYSTEM} computer: settings, volume, system "
    "information, processes, moving files. To start an app use pc_open."
    + (' For system information use powershell -Command "...", wmic is gone.' if os.name == "nt" else "")
))
def pc_run(command: str) -> str:
    return propose("pc_run", command=command)


@mcp.tool()
def pc_open(target: str) -> str:
    """Open something on the user's computer. An app: its name as the user says it
    ("Spotify", "Rechner", "Editor", "Einstellungen"). A website: the full address
    ("https://www.youtube.com"). A file or folder: its path."""
    return propose("pc_open", target=target)


@mcp.tool()
def pc_list_files(folder: str) -> str:
    """List a folder on the user's computer, for example "~/Downloads"."""
    return propose("pc_list_files", folder=folder)


@mcp.tool()
def pc_read_file(path: str) -> str:
    """Read a text file on the user's computer. For notes use obsidian_read_note."""
    return propose("pc_read_file", path=path)


@mcp.tool()
def pc_write_file(path: str, content: str) -> str:
    """Write a text file on the user's computer. For notes use obsidian_save_note."""
    return propose("pc_write_file", path=path, content=content)


@mcp.tool()
def jarvis_remind(text: str, in_minutes: float = 0, at: str = "") -> str:
    """Remind the user later: Jarvis says `text` aloud. Give either in_minutes,
    or `at` as local time like 2026-01-31T14:30."""
    try:
        due = datetime.fromisoformat(at) if at else datetime.now() + timedelta(minutes=in_minutes)
        due = due.astimezone()
    except (ValueError, OverflowError) as exc:
        return f"Not saved: {exc}"
    if due < datetime.now().astimezone() - timedelta(minutes=1):
        return "Not saved: that time is in the past."
    try:
        call_face("/remind", {"text": text, "due": due.timestamp()})
    except OSError:
        return NO_WINDOW
    return f"Reminder saved for {due:%Y-%m-%d %H:%M}."


if __name__ == "__main__":
    mcp.run()
