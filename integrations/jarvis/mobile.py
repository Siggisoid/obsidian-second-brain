# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""The user's other devices: Android by adb, iPhone and iPad by links.

Android can be steered for real (Google's debugging bridge, over the cable or Wi-Fi; the phone
itself asks its owner first). Apple lets no computer do that. What works there: Jarvis' window
on the device opens an app, or runs one of the user's own Shortcuts, which can do most of the rest.
"""

import os
import re
import shlex
import shutil
import struct
import subprocess
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from urllib.parse import quote

import pc_windows
from setup_jarvis import openjarvis_home

LINKS = {  # what opens an app on iPhone and iPad
    "youtube": "youtube://", "spotify": "spotify://", "whatsapp": "whatsapp://", "instagram": "instagram://", "discord": "discord://", "telegram": "tg://",
    "netflix": "nflx://", "karten": "maps://", "google maps": "comgooglemaps://", "musik": "music://", "kalender": "calshow://", "fotos": "photos-redirect://", "mail": "message://",
    "notizen": "mobilenotes://", "kurzbefehle": "shortcuts://", "facetime": "facetime://", "nachrichten": "sms://", "snapchat": "snapchat://", "app store": "itms-apps://",
}
PACKAGES = {"einstellungen": "com.android.settings", "play store": "com.android.vending", "karten": "com.google.android.apps.maps", "google maps": "com.google.android.apps.maps",
            "fotos": "com.google.android.apps.photos", "galerie": "gallery", "kamera": "camera", "telefon": "dialer", "kontakte": "contacts", "nachrichten": "messaging",
            "rechner": "calculator", "taschenrechner": "calculator", "uhr": "clock", "kalender": "calendar", "gmail": "com.google.android.gm", "mail": "com.google.android.gm",
            "musik": "music", "dateien": "files", "browser": "chrome", "tiktok": "musically"}
KEYS = {"back": "4", "home": "3", "recent": "187", "enter": "66", "volume_up": "24", "volume_down": "25", "play_pause": "85", "next": "87", "lock": "223", "wake": "224"}
SWIPES = {"scroll_down": "500 1500 500 500 300", "scroll_up": "500 500 500 1500 300"}
ACTIONS = {"open", "tap", "type", "look", *KEYS, *SWIPES}
NOT_THERE = "no Android phone is connected. The user does that once in the Jarvis window on the PC, under Verbinden, Android"


def show_link(title: str, url: str) -> None:
    """start.py puts its own in: a button in the window on the phone or tablet."""


def program() -> str:
    places = [openjarvis_home() / "platform-tools" / "adb.exe", Path("C:/LDPlayer/LDPlayer9/adb.exe"), Path.home() / "AppData/Local/Android/Sdk/platform-tools/adb.exe"]
    found = shutil.which("adb") or next((str(p) for p in places if p.is_file()), None)
    if not found:
        raise ValueError("Mir fehlt das Programm adb von Google. Lade die Platform-Tools herunter und entpacke sie nach .openjarvis in deinem Benutzerordner.")
    return found


def adb(*args: str, timeout: int = 20) -> str:
    done = subprocess.run([program(), *args], capture_output=True, text=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL, timeout=timeout,
                          creationflags=0x08000000 if os.name == "nt" else 0)
    return done.stdout + done.stderr


def devices() -> dict[str, str]:
    """Every device adb sees and its state; real ones before emulators."""
    seen = dict(re.findall(r"^(\S+)\t(\w+)", adb("devices"), re.M))
    return dict(sorted(seen.items(), key=lambda d: d[0].startswith(("emulator-", "127.0.0.1"))))


def android_account(given: dict) -> dict:
    """Connect a phone: by its pairing code, or by the cable once and by Wi-Fi from then on."""
    address, code = str(given.get("address", "")).strip(), re.sub(r"\D", "", str(given.get("code", "")))
    if address or code:
        if not re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}", address) or len(code) != 6:
            raise ValueError("Die Adresse sieht aus wie 192.168.178.20:37123, der Code hat 6 Ziffern. Beides zeigt das Handy unter Kopplungscode.")
        if "Successfully" not in adb("pair", address, code):
            raise ValueError("Das Handy hat den Code nicht angenommen. Tipp dort noch einmal auf Kopplungscode, er gilt nur kurz.")
        host = address.split(":")[0]
        if open_at := re.search(rf"{re.escape(host)}:\d+", "\n".join(line for line in adb("mdns", "services").splitlines() if "connect" in line)):
            adb("connect", open_at[0])
    seen = devices()
    name = next((d for d, state in seen.items() if state == "device"), None)
    if not name:
        raise ValueError("Am Handy fragt gerade ein Fenster nach USB-Debugging. Tipp dort auf Zulassen und dann hier noch einmal." if "unauthorized" in seen.values()
                         else "Ich sehe kein Handy. Ist USB-Debugging an und das Kabel steckt?")
    model = adb("-s", name, "shell", "getprop", "ro.product.model").strip()
    if not re.search(r":\d+$|^emulator-|_adb-tls", name) and (ip := re.search(r"\bsrc (\d+(?:\.\d+){3})", adb("-s", name, "shell", "ip", "route"))):
        adb("-s", name, "tcpip", "5555")  # from now on without the cable, until the phone restarts
        if "connected" in adb("connect", f"{ip[1]}:5555"):
            name = f"{ip[1]}:5555"
    return {"name": model or "Android", "address": name}


def phone(account: dict | None) -> str:
    """The device to steer."""
    ready = [d for d, state in devices().items() if state == "device"]
    if account and account["address"] not in ready and ":" in account["address"]:
        adb("connect", account["address"])
        ready = [d for d, state in devices().items() if state == "device"]
    if account and account["address"] in ready:
        return account["address"]
    if account and ready:
        return ready[0]
    raise ValueError(NOT_THERE)


def items(name: str) -> list[dict]:
    """What the screen of the phone shows, with the middle of each thing."""
    text = adb("-s", name, "exec-out", "uiautomator", "dump", "/dev/tty")
    end = text.rfind("</hierarchy>")
    if end < 0:
        raise ValueError("the screen cannot be read right now, it may be locked or playing a video")
    found = []
    for node in ET.fromstring(text[text.index("<hierarchy"):end + 12]).iter("node"):
        label = (node.get("text") or node.get("content-desc") or "").strip()
        box = [int(n) for n in re.findall(r"\d+", node.get("bounds", ""))]
        if label and len(box) == 4:
            found.append({"name": label, "type": "Button" if node.get("clickable") == "true" else "Text", "x": (box[0] + box[2]) // 2, "y": (box[1] + box[3]) // 2})
    return found


def open_app(name: str, what: str) -> str:
    if re.match(r"https?://|\w[\w-]*(?:\.\w+)+(?:/|$)", what):
        adb("-s", name, "shell", "am start -a android.intent.action.VIEW -d " + shlex.quote(what if "://" in what else f"https://{what}"))
        return f"Opened {what} on the phone."
    wanted = PACKAGES.get(what.casefold(), re.sub(r"\W", "", what.casefold()))
    apps = re.findall(r"^\s*([\w.]+)/", adb("-s", name, "shell", "cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER"), re.M)
    fits = sorted((app for app in dict.fromkeys(apps) if wanted in app.casefold()), key=len)
    if not fits:
        raise ValueError(f"there is no app {what} on the phone")
    adb("-s", name, "shell", "monkey", "-p", fits[0], "-c", "android.intent.category.LAUNCHER", "1")
    return f"Opened {what} on the phone."


def steer(name: str, action: str, what: str) -> str:
    if action == "open":
        return open_app(name, what)
    if action == "look":
        return "The phone shows:\n" + "\n".join(dict.fromkeys(i["name"] for i in items(name)))
    if action == "tap":
        item = pc_windows.pick(what, items(name))
        adb("-s", name, "shell", "input", "tap", str(item["x"]), str(item["y"]))
        return f"Tapped {item['name']} on the phone."
    if action == "type":
        for letter, plain in {"ä": "ae", "ö": "oe", "ü": "ue", "Ä": "Ae", "Ö": "Oe", "Ü": "Ue", "ß": "ss"}.items():  # shortcut: adb only types ASCII, install ADBKeyboard for the rest
            what = what.replace(letter, plain)
        adb("-s", name, "shell", "input text " + shlex.quote(what.encode("ascii", "ignore").decode().replace(" ", "%s")))
        return f"Typed on the phone: {what}"
    if action not in SWIPES and action not in KEYS:
        raise ValueError(f"no such key on a phone: {action}. There is: {', '.join(KEYS)}")
    adb("-s", name, "shell", "input " + (f"swipe {SWIPES[action]}" if action in SWIPES else f"keyevent {KEYS[action]}"))
    return f"Done on the phone: {action}."


def device(action: str, what: str, on: str, account=lambda: None) -> str:
    if action not in ACTIONS:
        raise ValueError(f"action must be one of {', '.join(sorted(ACTIONS))}")
    android = None if on == "ipad" else account()
    if android:
        return steer(phone(android), action, what)
    if on == "android":
        raise ValueError(NOT_THERE)
    if action != "open":
        raise ValueError("Apple only lets Jarvis open apps and run the user's own Shortcuts there. A shortcut with a fitting name could do this: action open with its name")
    known = LINKS.get(what.casefold())
    url = known or (what if what.startswith("https://") else f"shortcuts://run-shortcut?name={quote(what)}")
    show_link(what, url)
    return f"The Jarvis window on the device opens {what} now{'' if known or '://' in what else ', as the Shortcut with that name'}. That window has to be open there."


class PhoneHands:
    """What eyes.py looks at and steers on the phone."""

    name, place, opens = "android", "Android phone", "a full https address, or the name of an app"
    pause = {"open": 3, "wait": 2, "click": 1, "keys": 0.8}

    def __init__(self, account: dict | None):
        self.on, self.picture = phone(account), b""

    def front(self) -> str:
        return next(iter(re.findall(r"mCurrentFocus=.*? (\S+?)/", adb("-s", self.on, "shell", "dumpsys", "window"))), "")

    def taken(self) -> bool:
        return False

    def shot(self) -> bytes:
        self.picture = subprocess.run([program(), "-s", self.on, "exec-out", "screencap", "-p"], capture_output=True, stdin=subprocess.DEVNULL, timeout=20,
                                      creationflags=0x08000000 if os.name == "nt" else 0).stdout
        if self.picture[:4] != b"\x89PNG":
            raise ValueError("Das Handy gibt kein Bild von seinem Bildschirm her. Ist er an und entsperrt?")
        return self.picture

    def same(self, before: bytes) -> bool:
        return self.shot() == before

    def may(self, action: str, label: str, text: str) -> bool:
        return not pc_windows.RISKY_LABEL.search(label) and len(text) <= 1000 and (action != "open" or len(text) <= 200)

    def do(self, action: str, x: int, y: int, text: str) -> None:
        width, height = struct.unpack(">II", self.picture[16:24])
        x, y = x * (width - 1) // 1000, y * (height - 1) // 1000
        if action in {"click", "double_click", "right_click"}:
            move = f"tap {x} {y}" if action != "right_click" else f"swipe {x} {y} {x} {y} 700"  # a long press
            for _ in range(2 if action == "double_click" else 1):
                adb("-s", self.on, "shell", f"input {move}")
        elif action.startswith("scroll"):
            here, there = (7, 3) if action == "scroll_down" else (3, 7)
            adb("-s", self.on, "shell", f"input swipe {width // 2} {height * here // 10} {width // 2} {height * there // 10} 300")
        elif action == "keys":
            steer(self.on, {"alt+left": "back", "esc": "back", "escape": "back"}.get(text.lower().strip(), text.lower().strip()), "")
        elif action != "wait":
            steer(self.on, action, text)


def android_place(account: dict | None) -> tuple[float, float, float, float] | None:
    """Where a connected Android phone last knew it was, also with everything closed on it: lat, lon, accuracy, when."""
    on = phone(account)
    alive = float(adb("-s", on, "shell", "cat", "/proc/uptime", timeout=6).split()[0])
    found = []
    for lat, lon, accuracy, since in re.findall(r"Location\[\w+ (-?\d+\.\d+),(-?\d+\.\d+) hAcc=([\d.]+)[^\]]*? et=\+?(\S+?)[ \]]", adb("-s", on, "shell", "dumpsys", "location", timeout=10)):
        seconds = sum(float(n) * {"d": 86400, "h": 3600, "m": 60, "s": 1, "ms": 0.001}[unit] for n, unit in re.findall(r"(\d+)(ms|[dhms])", since))
        found.append((float(lat), float(lon), float(accuracy), time.time() - alive + seconds))
    return max(found, key=lambda f: f[3], default=None)
