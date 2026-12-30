# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""MCP server that lets Jarvis ask to use this computer.

Jarvis also reads web pages and notes, and text in them can try to give orders.
So these tools do nothing themselves: they hand the action to the Jarvis window
(start.py). That runs what is harmless at once (pc_actions.is_harmless) and shows the
rest word for word until the user allows it. They do not wait for that, because OpenJarvis gives up on a tool after 30 seconds and
an approval may take longer; the result comes back as the next chat message.
"""

import json
import os
import platform
import urllib.error
import urllib.request
from datetime import datetime, timedelta

from mcp.server.fastmcp import FastMCP

FACE = "http://127.0.0.1:5173"
SYSTEM = {"Darwin": "macOS"}.get(platform.system(), platform.system())
NO_WINDOW = "Not possible: the Jarvis window (start.py) is not running."

mcp = FastMCP("jarvis-pc")


def call_face(path: str, data: dict) -> dict:
    request = urllib.request.Request(
        FACE + path, json.dumps(data).encode("utf-8"), {"Content-Type": "application/json"}
    )
    # No proxy: this never leaves the computer.
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=25) as res:
        return json.load(res)


def propose(tool: str, **args: str) -> str:
    try:
        answer = call_face("/action", {"tool": tool, "args": args})
    except urllib.error.HTTPError:
        return f"Not possible: {tool} does not work like this on this computer."
    except OSError:
        return NO_WINDOW
    if "result" in answer:
        return answer["result"]
    return (
        "Waiting for the user's approval in the Jarvis window. It has NOT run yet. Say in one "
        "sentence what you want to do, then stop. The result arrives as the next message."
    )


@mcp.tool()
def pc_media(action: str) -> str:
    """Volume and music on the user's computer. action: "volume_up", "volume_down",
    "volume 30" (sets 30 percent), "mute", "play_pause", "next" or "previous"."""
    return propose("pc_media", action=action)


@mcp.tool()
def pc_window(action: str, name: str) -> str:
    """Control an open window. action: "show" (bring to the front), "minimize",
    "maximize" or "close". name: part of its title, for example "Chrome"."""
    return propose("pc_window", action=action, name=name)


@mcp.tool()
def pc_look() -> str:
    """Read what is on the user's screen right now: the open windows and the text and
    buttons of the front one. Use it before clicking when you do not know the names."""
    return propose("pc_look")


@mcp.tool()
def pc_click(name: str) -> str:
    """Click a button, link, tab or field in the front window. name: its label as
    shown on the screen, for example "Speichern"."""
    return propose("pc_click", name=name)


@mcp.tool()
def pc_type(text: str) -> str:
    """Type text with the keyboard into the front window, where the cursor is."""
    return propose("pc_type", text=text)


@mcp.tool()
def pc_keys(keys: str) -> str:
    """Press one key or shortcut in the front window: "enter", "ctrl+s", "alt+tab", "win+d"."""
    return propose("pc_keys", keys=keys)


@mcp.tool(description=(
    f"Run one shell command on the user's {SYSTEM} computer: settings, system "
    "information, processes, moving files. To start an app use pc_open."
    + (" Shut down in one hour: shutdown /s /t 3600." if os.name == "nt" else "")
    + (' For system information use powershell -Command "...", wmic is gone.' if os.name == "nt" else "")
))
def pc_run(command: str) -> str:
    return propose("pc_run", command=command)


@mcp.tool()
def pc_open(target: str, browser: str = "") -> str:
    """Open something on the user's computer. An app: its name as the user says it
    ("Spotify", "Rechner", "Editor", "Einstellungen"); if it is open already, it comes to the front. A website: the
    full address ("https://www.youtube.com"), with browser="firefox", "chrome", "edge" or "opera gx" if the user names
    one. A file or folder: its path. A page of the Windows
    settings: "ms-settings:bluetooth", "ms-settings:display". No such app: open its website instead."""
    return propose("pc_open", target=target, **({"browser": browser} if browser else {}))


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
def jarvis_remind(text: str, in_minutes: float = 0, at: str = "", call: bool = False) -> str:
    """Remind the user later: Jarvis only says `text` aloud, he does nothing else then.
    call=true also rings the user's phone ("ruf mich in 10 Minuten an").
    To shut the computer down later use pc_run. Give either in_minutes,
    or `at` as local time like 2026-01-31T14:30."""
    try:
        due = datetime.fromisoformat(at) if at else datetime.now() + timedelta(minutes=in_minutes)
        due = due.astimezone()
    except (ValueError, OverflowError) as exc:
        return f"Not saved: {exc}"
    if due < datetime.now().astimezone() - timedelta(minutes=1):
        return "Not saved: that time is in the past."
    try:
        call_face("/remind", {"text": text, "due": due.timestamp(), "call": call})
    except OSError:
        return NO_WINDOW
    return f"Reminder saved for {due:%Y-%m-%d %H:%M}."


@mcp.tool()
def jarvis_make(task: str, improve: bool = False) -> str:
    """Make something that takes longer, alone and in the background, for minutes or hours: 3D objects in Blender (a hand,
    a house with real measurements), programs, games, web pages, documents, tables, calculations. The result opens on the
    user's screen and you tell them when it is done. task: everything the user wants, in full sentences.
    improve=true works on the newest result again ("mach die Hand besser")."""
    try:
        return call_face("/make", {"task": task, "improve": improve})["result"]
    except (OSError, KeyError):
        return NO_WINDOW


@mcp.tool()
def jarvis_call(message: str) -> str:
    """Call the user on their phone right now and tell them `message`. Only the user's own
    number can be called, never anybody else."""
    try:
        call_face("/call", {"text": message})
    except urllib.error.HTTPError:
        return "Not possible: no phone number is set up yet. The user does that under Verbinden in the Jarvis window."
    except OSError:
        return NO_WINDOW
    return "The user's phone rings in a moment."


if __name__ == "__main__":
    mcp.run()
