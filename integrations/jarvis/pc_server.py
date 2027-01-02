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
import re
import urllib.error
import urllib.request
from datetime import datetime, timedelta

from mcp.server.fastmcp import FastMCP

from commands import DAYS, SPOKEN_DATE, spoken_day, told

FACE = "http://127.0.0.1:5173"
SYSTEM = {"Darwin": "macOS"}.get(platform.system(), platform.system())
NO_WINDOW = "Not possible: the Jarvis window (start.py) is not running."

mcp = FastMCP("jarvis-pc")


def call_face(path: str, data: dict, timeout: int = 25) -> dict:
    request = urllib.request.Request(
        FACE + path, json.dumps(data).encode("utf-8"), {"Content-Type": "application/json"}
    )
    # No proxy: this never leaves the computer.
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=timeout) as res:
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
def pc_media(action: str, app: str = "") -> str:
    """Volume, music and the light of the screen. action: "volume_up", "volume_down", "volume 30" (sets 30 percent),
    "mute" (again: sound on), "play_pause", "next", "previous" ("das Lied davor"), "brightness_up", "brightness_down" or "brightness 40".
    After "play_pause" the music stands still, the same again lets it play on. app: only when the user wants one single program louder or quieter ("Discord", "Spotify")."""
    return propose("pc_media", action=action, **({"app": app} if app else {}))


@mcp.tool()
def pc_play(what: str, app: str = "", which: int = 1) -> str:
    """Play a certain song, artist, playlist, kind of music or video: finds it and starts it. what: "Blinding Lights The Weeknd",
    "ruhige Musik zum Lernen", "neuestes Video von Kurzgesagt". app: "spotify" for music, "youtube" for videos. which: 2 for the second hit ("Nimm das zweite").
    Only pause or go on with what is already there: pc_media. Not for games ("Mach Fortnite an"): pc_open."""
    return propose("pc_play", what=what, **({"app": app} if app else {}), **({"which": str(which)} if which > 1 else {}))


@mcp.tool()
def pc_window(action: str, name: str, but: str = "") -> str:
    """Control open windows. action: "show" (bring to the front), "minimize", "restore", "maximize", "close", "side by side"
    (all of them next to each other), "other screen", or a place: "left", "right", "top", "bottom" (half of the screen), "top right"
    (a quarter), "middle". For a small window say how large: "tiny", "small", "medium", "large" or a number, like
    "small top right" or "25% bottom left". A small one stays above everything else, also above a game: take that for
    "klein in die Ecke". Never take half of the screen when the user says small or corner.
    name: part of the title or the program ("Chrome"), several with commas ("Chrome,Editor"), or "all".
    but: with name="all", what stays as it is ("Discord,Spotify"). Show the desktop: action="minimize", name="all"."""
    return propose("pc_window", action=action, name=name, **({"but": but} if but else {}))


@mcp.tool()
def pc_look() -> str:
    """Read what is on the user's screen right now: the open windows and the text and
    buttons of the front one. Use it before clicking when you do not know the names."""
    return propose("pc_look")


@mcp.tool()
def pc_see(task: str, on: str = "pc") -> str:
    """See the screen as it looks (screenshots) and work on it with mouse and keyboard until the task is done: what is on the screen, clicking through a program or
    website, comparing and researching on several pages, showing the user something at the right spot, filling in forms, anything pc_look and pc_click cannot do.
    task: the whole goal in the user's words with all details, not single clicks. on: "pc", or "android" for the phone."""
    return propose("pc_see", task=task, on=on)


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
def pc_keys(keys: str, times: int = 1, seconds: float = 0) -> str:
    """Press one key or shortcut in the front window, `times` times, or hold it down for `seconds` (600 at most, "until I say stop": 600). Everywhere: "enter", "ctrl+s" save, "ctrl+z" undo,
    "ctrl+c", "ctrl+v", "ctrl+a". Browser: "ctrl+w" closes the tab, "ctrl+tab" next tab, "ctrl+f" find, "alt+left" back,
    "f5" reload, "pagedown" scroll. "Steuerung S" is "ctrl+s". Spotify: "ctrl+s" shuffle, "ctrl+r" repeat. YouTube: "k" pause and play, "f" full screen on and off, ">" faster, "<" slower, "l" 10 seconds forward (two minutes: times=12), "j" 10 seconds back, "m" mute."""
    return propose("pc_keys", keys=keys, **({"times": str(times)} if times != 1 else {}), **({"seconds": str(seconds)} if seconds else {}))


@mcp.tool(description=(
    f"Run one shell command on the user's {SYSTEM} computer, for what no other tool here can do. To start an app use pc_open, "
    "for facts about the computer pc_info, for files the pc_..._file tools."
    + (" Shut down in one hour: shutdown /s /t 3600, not after all: shutdown /a, restart: shutdown /r /t 60. "
       "Print a file: powershell Start-Process 'full path' -Verb Print. "
       "Energy saving: rundll32.exe powrprof.dll,SetSuspendState 0,1,0. End a program that hangs: "
       "taskkill /f /im name.exe. Install a program: winget install --accept-source-agreements --accept-package-agreements NAME. "
       "This is Windows: no ls, grep, ps or wmic." if os.name == "nt" else "")
))
def pc_run(command: str) -> str:
    return propose("pc_run", command=command)


@mcp.tool()
def pc_open(target: str, browser: str = "") -> str:
    """Open something on the user's computer. An app: its name as the user says it
    ("Spotify", "Rechner", "Editor", "Einstellungen"); if it is open already, it comes to the front. A website: the
    full address ("https://www.youtube.com"), with browser="firefox", "chrome", "edge" or "opera gx" if the user names
    one. A file or folder: its path. A page of the Windows
    settings: "ms-settings:bluetooth", "ms-settings:display", "ms-settings:nightlight", ":colors" (dark mode),
    ":personalization-background", ":easeofaccess-mousepointer", ":easeofaccess-display" (size of everything), ":sound", ":privacy-microphone",
    ":network-status", ":printers", ":windowsupdate", ":powersleep". Music and videos: pc_play.
    A mail to write: "mailto:?subject=...&body=...", the user sends it. No such app: open its website instead."""
    return propose("pc_open", target=target, **({"browser": browser} if browser else {}))


@mcp.tool()
def pc_message(app: str, to: str, text: str) -> str:
    """Send a message to somebody from the user's own account ("Schreib Lukas auf Discord, dass ..."). app: "Discord" or
    "WhatsApp". to: the name of the person or group; "open" only if the user wants it in the chat that is open right now. text: the message, worded as the user would write it, in the first person, without "Sir" ("mit nem Herz dahinter": put the heart there, not the words).
    What is sent stays sent: this tool cannot delete a message. Not for mails."""
    text = re.sub(r",? \bSir\b", "", text)  # that is for the user, not for his friends
    if not to.strip():
        return "Not sent: to is missing. Take the name from the talk, or \"open\" if the user means the chat that is open."
    return propose("pc_message", app=app, to=to, text=text)


@mcp.tool()
def pc_info() -> str:
    """Facts about this computer right now: free disk space, processor, memory and its slots, graphics card and its
    temperature, mainboard and BIOS, IP address, Wi-Fi, printers, running time, and which programs slow it down
    ("Warum ist der PC so lahm?", "Kennt der PC den Drucker?")."""
    return propose("pc_info")


@mcp.tool()
def pc_find_files(words: str) -> str:
    """Find files and folders of the user by words in their name, newest first. words: one or two words ("vulkan"), a type
    ("jpg"), or "" for the newest files of all."""
    return propose("pc_find_files", words=words)


@mcp.tool()
def pc_move_file(path: str, to: str) -> str:
    """Move or rename a file or folder. to: the new path, or the folder it goes into, which is made if it is new
    ("~/Desktop/Schule")."""
    return propose("pc_move_file", path=path, to=to)


@mcp.tool()
def pc_new_folder(path: str) -> str:
    """Make a folder ("~/Desktop/Schule")."""
    return propose("pc_new_folder", path=path)


@mcp.tool()
def pc_delete_file(path: str) -> str:
    """Put a file or folder into the recycle bin."""
    return propose("pc_delete_file", path=path)


@mcp.tool()
def pc_restore_file(name: str) -> str:
    """Bring a deleted file back from the recycle bin to where it was ("doch nicht löschen", "hol die Datei zurück")."""
    return propose("pc_restore_file", name=name)


@mcp.tool()
def pc_list_files(folder: str) -> str:
    """List a folder on the user's computer, for example "~/Downloads"."""
    return propose("pc_list_files", folder=folder)


@mcp.tool()
def pc_read_file(path: str) -> str:
    """Read a text file on the user's computer, for example "~/Desktop/einkaufsliste.txt". For notes use obsidian_read_note."""
    return propose("pc_read_file", path=path)


@mcp.tool()
def pc_write_file(path: str, content: str) -> str:
    """Write a text file on the user's computer. content is the whole new text, so read a file first to add something to it.
    For notes use obsidian_save_note."""
    return propose("pc_write_file", path=path, content=content)


@mcp.tool()
def jarvis_remind(text: str, in_minutes: float = 0, at: str = "", call: bool = False, repeat: str = "") -> str:
    """Remind the user later: Jarvis only says `text` aloud, he does nothing else then.
    call=true also rings the user's phone ("ruf mich in 10 Minuten an").
    repeat: "daily" or "weekly" ("jeden Montag") if it shall come again and again. To shut the computer down later use pc_run. Give either in_minutes,
    or `at` as local time like 2026-01-31T14:30."""
    if re.search(r"(?i)herunterfahr|runterfahr|f[aä]hr\w*\b.*\brunter|ausschalt|shut ?down|neu ?start", text):
        return "Not saved: a reminder only speaks, it switches nothing off. Use pc_run with shutdown /s /t SECONDS, or shutdown /r /t SECONDS to restart, now."
    if not at and in_minutes <= 0:
        try:
            saved = call_face("/remind", {"text": text, "due": None, "call": call, "repeat": repeat})
        except (OSError, KeyError):
            return NO_WINDOW
        if saved["due"]:
            return told_reminder(saved)
        return f"Not saved: when? Give at or in_minutes. To rename one or move it, cancel it with jarvis_reminders and call this with its time again. {jarvis_reminders()}\nFor a birthday or another known day obsidian_search finds the date, then at=that day, 09:00. To remember a fact, write it into the notes: obsidian_search, then obsidian_update_note."
    try:
        due = datetime.fromisoformat(at) if at else datetime.now() + timedelta(minutes=in_minutes)
        due = due.astimezone()
    except (ValueError, OverflowError) as exc:
        return f"Not saved: {exc}"
    if not at and (hit := SPOKEN_DATE.search(text)) and (day := spoken_day(hit, datetime.now())) and day.date() != due.date():
        return f"Not saved: your text names {told(day)}, but in_minutes counts from now. Give the right time with at=."
    if due < datetime.now().astimezone() - timedelta(minutes=1):
        return "Not saved: that time is in the past."
    try:
        return told_reminder(call_face("/remind", {"text": text, "due": due.timestamp(), "call": call, "repeat": repeat}))
    except (OSError, KeyError):
        return NO_WINDOW


def told_reminder(saved: dict) -> str:
    due = datetime.fromtimestamp(saved["due"])
    again = f", then again {saved['repeat']}" if saved.get("repeat") else ""
    again += ", instead of the one before" if saved.get("instead") else ""
    return f"Reminder saved for {told(due)}, {due:%H:%M}{again}. The time to tell the user is {due:%H:%M}, it is already worked out, add nothing."


@mcp.tool()
def jarvis_date(date: str = "", plus_days: int = 0) -> str:
    """The calendar: the weekday of a date and how many days, weeks, weekends and nights it is until then. date: like
    2027-02-14, "" for today. plus_days: that many days later, negative for earlier ("eine Woche vorher": -7)."""
    try:
        when = (datetime.fromisoformat(date) if date else datetime.now()) + timedelta(days=plus_days)
    except (ValueError, OverflowError) as exc:
        return f"Not a date: {exc}"
    now, days = datetime.now(), (when.date() - datetime.now().date()).days
    saturdays = sum((now + timedelta(days=i)).weekday() == 5 for i in range(1, min(days, 40000) + 1))
    return (f"{told(when)}. Until then: {days} days or nights, that is {days // 7} weeks and {days % 7} days, {saturdays} weekends. "
            f"Now it is {now:%H:%M}, {told(now)}. "
            "The next days: " + ", ".join(f"{DAYS[(now + timedelta(days=i)).weekday()]} {now + timedelta(days=i):%d.%m.}" for i in range(1, 8)) + ".")


@mcp.tool()
def jarvis_reminders(cancel: str = "") -> str:
    """The reminders that are set, with their times. cancel: words from the reminder that is not wanted any more, or "all".
    To change one, cancel it and set a new one with jarvis_remind."""
    try:
        return call_face("/reminders", {"cancel": cancel})["result"]
    except (OSError, KeyError):
        return NO_WINDOW


@mcp.tool()
def jarvis_make(task: str, improve: bool = False) -> str:
    """Make something that takes longer, alone and in the background, for minutes or hours: 3D objects in Blender (a hand,
    a house with real measurements), programs, games, web pages, documents, tables, calculations. The result opens on the
    user's screen and you tell them when it is done. task: everything the user wants, in full sentences.
    improve=true changes the newest result, or the one you are working on (any wish about it, passed on in the user's words)."""
    if re.match(r"(?i)(?:start\w*|öffne\w*|spiele?|open|play)\b", task):
        return "Not started: this makes new things. To open a program or game use pc_open, for music and videos pc_play."
    try:
        return call_face("/make", {"task": task, "improve": improve})["result"]
    except (OSError, KeyError):
        return NO_WINDOW


@mcp.tool()
def jarvis_send(text: str, file: str = "") -> str:
    """Send something to the user's OWN phone and tablet: a text, and with `file` a picture or document from this computer
    ("Schick mir die Einkaufsliste aufs Handy"). For messages to other people use pc_message."""
    try:
        return call_face("/send", {"text": text, "file": file}, timeout=110)["result"]
    except (OSError, KeyError):
        return NO_WINDOW


@mcp.tool()
def jarvis_show(what: str) -> str:
    """Show pictures of something in the talk: a place, an animal, a person, a thing ("Zeig mir ein Bild vom Eiffelturm", "Wie sieht ein Tapir aus?").
    Also use it on your own when a picture explains more than words. what: its name, one to four words."""
    return shown("pictures", what)


@mcp.tool()
def jarvis_way(to: str, how: str = "foot", when: str = "", arrive: bool = False) -> str:
    """The way from where the user is right now, on a map and step by step. to: an address, a place or a kind of place ("Hauptbahnhof",
    "nächste Apotheke", "Nummer 2" of the places on the map). how: "foot", "bike", "car" or "transit" (bus and train, with the delays of right now).
    Only for transit, when: another time than now, "2026-12-31T08:00"; arrive: true if the user has to BE there then."""
    return shown("way", to, how, when=when, arrive=arrive)


@mcp.tool()
def jarvis_departures(stop: str = "", kind: str = "") -> str:
    """The next buses and trains with their delays. stop: a station or stop, or empty for the ones around the user. kind: "Bus", "Tram", "U-Bahn", "S-Bahn", "Zug" or empty."""
    return shown("departures", stop, kind)


@mcp.tool()
def jarvis_map(what: str = "", view: str = "") -> str:
    """The big map next to the talk. Only you can move it, the user tells you how. what: a place, an address, a city, "Restaurants in der Nähe" (with distance and
    opening hours), one of the devices ("iPad", "Handy"), or empty for where the user is. view, for the map that is open: "closer", "farther", "satellite", "map",
    "3d", "flat", "turn", "whole" (the whole way), "follow" (stay with the user) or "close"."""
    return shown("map", what, view)


@mcp.tool()
def jarvis_self(what: str, how: str) -> str:
    """Yourself. what: "window" (how: "geh nach oben links", "mach dich größer", "werde zur Kugel", "öffne dich", "versteck dich"), "color" (how: "blau", "normale Farbe"), "learn" (a new ability,
    decoration or panel for your own window, how: what it shall do, all details), "know" (read up on a topic and remember it, how: the topic), "manner" (how you behave or talk from now on, how: "antworte kürzer"),
    "shape" (the shape of your brain, your core or all of you, anything at all, how: "Mach dein Gehirn zu einem Drachen", "Mach dein Gehirn wieder normal"), "change" (anything else about yourself: movement, effects, buttons, how your window works; you rewrite your own program, how: the whole wish), "look" (colours, sizes, what is visible in your window, how: what shall change), "skill" (how: "Lichterkette aus", "Gewohnheitstracker an", "Video zu GIF"), "routine" (how: "Wenn ich sage ..., dann öffne ... und ...")."""
    return himself(what, how)


@mcp.tool()
def jarvis_picture(prompt: str, film: bool = False) -> str:
    """Paint a new picture, or film=true: a short film. Also from the photo or picture the user means with "daraus", or the last picture once more with changes. prompt: everything the user wants, in full sentences.
    A picture that exists already: jarvis_show. Never real people."""
    return himself("film" if film else "picture", prompt)


@mcp.tool()
def jarvis_know(question: str, mail: bool = False) -> str:
    """Quick facts: "Wetter morgen in Berlin", "Nachrichten", "50 Dollar in Euro", "Bundesliga Tabelle", "Radio 1LIVE", "Radio aus", "wie spät ist es in Tokio", "wie lange bis Ostern". mail=true: the user's newest mails."""
    return himself("mail" if mail else "fact", question)


def himself(what: str, how: str) -> str:
    try:
        return call_face("/do", {"what": what, "how": how})["result"]
    except (OSError, KeyError):
        return NO_WINDOW


def shown(kind: str, what: str, how: str = "", **more) -> str:
    try:
        return call_face("/show", {"kind": kind, "what": what, "how": how, **more})["result"]
    except (OSError, KeyError):
        return NO_WINDOW


@mcp.tool()
def jarvis_device(action: str, what: str = "", on: str = "android") -> str:
    """Steer the user's OTHER devices, never this computer. on: "android" or "ipad" (also iPhone). action: "open" an app or address, "tap" what is called `what`,
    "type" the text `what`, "look" reads the screen, "back", "home", "enter", "scroll_down", "scroll_up", "volume_up", "volume_down", "play_pause", "next", "previous", "lock", "wake",
    "alarm" (what: "07:30 Aufstehen", within 24 hours), "timer" (what: seconds), "volume" (what: 0 to 100), "torch" (what: "on" or "off"), "battery", "notifications" (what: empty, or only from this person or app),
    "call" (what: a contact or number; the user presses the green button), "music" (what: song or artist).
    Anything longer inside an app (writing to somebody, settings, searching): pc_see with on="android", it goes on until it is done. iPad and iPhone only know "open": an app, an address, or one of the user's own Shortcuts by its name."""
    return propose("device", action=action, what=what, on=on)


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
