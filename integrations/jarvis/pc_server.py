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
from typing_extensions import NotRequired, TypedDict

FACE = "http://127.0.0.1:5173"
SYSTEM = {"Darwin": "macOS"}.get(platform.system(), platform.system())
NO_WINDOW = "Not possible: the Jarvis window (start.py) is not running."

mcp = FastMCP("jarvis-pc")


class Part(TypedDict):
    """position: centre [x, y, z] in metres, y is up. size: full [width, height, depth].
    rotation: degrees around [x, y, z]. shape: cube, sphere, cylinder, cone, pyramid or torus."""
    shape: str
    color: str
    position: list[float]
    size: list[float]
    rotation: NotRequired[list[float]]


class Stroke(TypedDict):
    points: list[list[float]]
    color: str
    width: NotRequired[float]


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


def in_world(action: str, **args) -> str:
    try:
        return call_face("/world", {"action": action, "args": {k: v for k, v in args.items() if v}})["result"]
    except (OSError, KeyError):
        return NO_WINDOW


@mcp.tool()
def world_build(name: str, parts: list[Part] | None = None) -> str:
    """Build a 3D object in Jarvis' workshop. Finished plans, give only the name: haus, auto, baum,
    tannenbaum, palme, blume, pilz, roboter, rakete, flugzeug, schiff, fahrrad, schneemann, tisch,
    stuhl, sofa, bett, lampe, katze, hund, burg, leuchtturm, schwert, krone. Everything else needs
    8 to 25 parts, from the bottom to the top. The ground is y=0, nothing lies below it. A part on
    the ground has the centre y = height / 2, a part on another one y = its top + height / 2.
    Every part touches another, left and right mirror each other in x."""
    return in_world("build", name=name, parts=[dict(p) for p in parts or []])


@mcp.tool()
def world_change(action: str, name: str = "", value: str = "") -> str:
    """Change a 3D object in the workshop. action: "color" (value: a colour), "material" (value:
    glanz, matt, metall, glas), "size" (value: a factor, 1.5 is larger), "rotate" (value: degrees),
    "move" (value: links, rechts, oben, unten, vorne, hinten), "copy", "delete", "clear", "undo" or
    "export" (a file for Blender). name: which object, empty for the selected one."""
    return in_world("change", action=action, name=name, value=value)


@mcp.tool()
def world_draw(motif: str = "", strokes: list[Stroke] | None = None) -> str:
    """Draw a picture for the user. Finished motifs: herz, stern, smiley, sonne,
    mond, blume, baum, regenbogen, haus, auto, fisch, katze.
    Everything else needs strokes: lines through points in a field of 100 x 100, y goes down."""
    return in_world("draw", text=motif, strokes=[dict(s) for s in strokes or []])


@mcp.tool()
def world_map(place: str = "", start: str = "", destination: str = "", by: str = "auto") -> str:
    """Show Google Maps to the user: a place, or the route from start to destination.
    by: "auto", "bahn", "fuss" or "rad"."""
    return in_world("map", place=place, to=destination, by=by, **{"from": start})


@mcp.tool()
def world_show(topic: str) -> str:
    """Show the user a picture of something with a short explanation from Wikipedia."""
    return in_world("show", topic=topic)


@mcp.tool()
def world_open(app: str = "") -> str:
    """Open an app of the workshop: studio (3D), draw, map, show, music, notes, timer, photos,
    gestures or settings. Without a name: tells what is open there and which objects exist."""
    return in_world("open", app=app) if app else in_world("list")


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
