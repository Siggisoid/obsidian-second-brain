# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""The user's other devices: Android by adb, iPhone and iPad by links.

Android can be steered for real (Google's debugging bridge, over the cable or Wi-Fi; the phone
itself asks its owner first). Apple lets no computer do that. What works there: Jarvis' window
on the device opens an app, or runs one of the user's own Shortcuts, which can do most of the rest.

Tapping by the names on the screen, the instant orders and the apps he keeps out of follow the phone
control of Open Ultron (https://github.com/codeWithNitish01/OpenUltron, Apache 2.0), which builds on
OpenPhoneUse (MIT). There it is an app on the phone; here the same is done through adb.
"""

import json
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
KEYS = {"back": "4", "home": "3", "recent": "187", "enter": "66", "volume_up": "24", "volume_down": "25", "play_pause": "85", "next": "87", "lock": "223", "wake": "224", "mute": "164", "previous": "88"}
SWIPES = {"scroll_down": "500 1500 500 500 300", "scroll_up": "500 500 500 1500 300"}
PAGES = {"": "SETTINGS", "wlan": "WIFI_SETTINGS", "wifi": "WIFI_SETTINGS", "bluetooth": "BLUETOOTH_SETTINGS", "display": "DISPLAY_SETTINGS", "bildschirm": "DISPLAY_SETTINGS", "ton": "SOUND_SETTINGS",
         "app": "APPLICATION_SETTINGS", "speicher": "INTERNAL_STORAGE_SETTINGS", "standort": "LOCATION_SOURCE_SETTINGS"}
BLOCKED = re.compile(  # money, passwords, permissions: he neither reads nor touches them
    r"bank|sparkasse|sfinanz|wallet|paypal|klarna|\.n26|number26|\.ing\.|dkb|comdirect|trade.?republic|revolut|transferwise|[sg]pay\b|samsungpay|coinbase|binance|metamask|crypto|"
    r"authenticator|password|bitwarden|lastpass|keepass|dashlane|proton\.?pass|permissioncontroller|packageinstaller", re.I)
RISKY = re.compile(  # also the name a button has inside its app, "send_button"
    r"\b(?:ab)?(?:senden|schicken)\b|\bsend\b|\bposte?n?\b|veröffentlich|publish|submit|kauf|bezahl|bestell|\bbuy\b|\bpay\b|purchase|checkout|überweis|abonnier|subscribe|lösch|entfern|delete|remove|"
    r"installier|\binstall\b|erlauben|zulassen|\ballow\b|zustimm|akzeptier|bestätig|accept|confirm|zurücksetz|\breset\b|abmeld|(?:sign|log).?out|anrufen|\bcall\b|"
    r"(?:gratis|kostenlos|test|probe).{0,25}(?:testen|abo|monat|€)|free trial", re.I)
SECRET = re.compile(r"\b(?:passwor[dt]|kennwort|pin|tan|code|otp|cvv|passcode|verification|verifizierung\w*|bestätigungscode|sicherheitscode)\b", re.I)
CARD = re.compile(r"\b\d(?:[ -]?\d){12,18}\b")
QUIET = re.compile(r"flags=\S*(?:ONGOING_EVENT|FOREGROUND_SERVICE|GROUP_SUMMARY)|category=(?:transport|progress|service|sys|call)\b")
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
    """Connect a phone: by its pairing code or by the cable once, and from then on by Wi-Fi or, from anywhere, by Tailscale."""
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
    name = next((d for d, state in seen.items() if state == "device" and not d.startswith(("emulator-", "127.0.0.1"))), None)
    if not name:
        raise ValueError("Am Handy fragt gerade ein Fenster nach USB-Debugging. Tipp dort auf Zulassen und dann hier noch einmal." if "unauthorized" in seen.values()
                         else "Ich sehe kein Handy. Ist USB-Debugging an und das Kabel steckt?")
    model = adb("-s", name, "shell", "getprop", "ro.product.model").strip()
    if not name.endswith(":5555"):
        at_home = [f"{ip}:5555" for ip in re.findall(r"\bsrc (\d+(?:\.\d+){3})", adb("-s", name, "shell", "ip", "route"))]
        adb("-s", name, "tcpip", "5555")  # from now on without the cable, until the phone restarts
        time.sleep(2)  # its side starts anew
        for address in [*at_home, *(a for a in elsewhere() if a.endswith(":5555"))]:
            try:
                if "connected" in adb("connect", address, timeout=8):
                    name = address
                    break
            except subprocess.TimeoutExpired:  # not in the same network
                continue
    return {"name": model or "Android", "address": name}


def elsewhere() -> list[str]:
    """Where the phone may answer now: under a new port at home, or on the way through Tailscale."""
    found = [line.split()[-1] for line in adb("mdns", "services").splitlines() if "_adb-tls-connect" in line]
    try:
        told = subprocess.run(["tailscale", "status", "--json"], capture_output=True, encoding="utf-8", stdin=subprocess.DEVNULL, timeout=8, creationflags=0x08000000 if os.name == "nt" else 0)
        found += [f"{peer['TailscaleIPs'][0]}:5555" for peer in (json.loads(told.stdout).get("Peer") or {}).values() if peer.get("OS") == "android" and peer.get("Online")]
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, IndexError):
        pass
    return found


def phone(account: dict | None) -> str:
    """The device to steer. An emulator on this computer is not the user's phone."""
    if not account:
        raise ValueError(NOT_THERE)

    def ready() -> str | None:
        on = [d for d, state in devices().items() if state == "device" and (d == account["address"] or not d.startswith(("emulator-", "127.0.0.1")))]
        return account["address"] if account["address"] in on else next(iter(on), None)

    if found := ready():
        return found
    for find in (lambda: [account["address"]], elsewhere):
        for address in find():
            if ":" in address:
                try:
                    adb("connect", address, timeout=8)
                except subprocess.TimeoutExpired:
                    continue
                if found := ready():
                    return found
    raise ValueError(NOT_THERE)


class Private(ValueError):
    """A bank or password app is in front."""

    def __init__(self):
        super().__init__("Apps für Geld, Passwörter und Berechtigungen fasse ich nicht an. Das machen Sie dort bitte selbst.")


def items(name: str) -> list[dict]:
    """What the screen of the phone shows, with the middle of each thing. code: what its app calls it inside."""
    text = adb("-s", name, "exec-out", "uiautomator", "dump", "/dev/tty")
    end = text.rfind("</hierarchy>")
    if end < 0:
        raise ValueError("the screen cannot be read right now, it may be locked or playing a video")
    found = []
    for node in ET.fromstring(text[text.index("<hierarchy"):end + 12]).iter("node"):
        if BLOCKED.search(node.get("package", "")):
            raise Private
        label = (node.get("text") or node.get("content-desc") or "").strip()
        code = re.sub(r"[_.-]", " ", node.get("resource-id", "").rpartition("/")[2])
        is_field = node.get("class", "").endswith("EditText")
        box = [int(n) for n in re.findall(r"\d+", node.get("bounds", ""))]
        if (label or is_field) and len(box) == 4:
            found.append({"name": label or code or "Textfeld", "type": "Edit" if is_field else "Button" if node.get("clickable") == "true" else "Text", "x": (box[0] + box[2]) // 2, "y": (box[1] + box[3]) // 2,
                          "box": box, "code": code, "on": node.get("checked") == "true" if node.get("checkable") == "true" else None,
                          "secret": node.get("focused") == "true" and (node.get("password") == "true" or is_field and bool(SECRET.search(f"{label} {code}")))})
    return found


def seen(name: str) -> list[dict]:
    """The same, or nothing where a video or a game gives no names."""
    try:
        return items(name)
    except Private:
        raise
    except (ValueError, ET.ParseError, subprocess.SubprocessError):
        return []


def start(name: str, intent: str) -> None:
    said = adb("-s", name, "shell", f"am start {intent}")
    if hit := re.search(r".*(?:Error|Exception|Denial).*", said):
        raise ValueError(f"the phone refused: {hit[0].strip()[:200]}")


def in_clock(name: str, what: str, more: str) -> None:
    start(name, f"-a android.intent.action.SET_{what} {more} --ez android.intent.extra.alarm.SKIP_UI true")


def alarm(name: str, what: str) -> str:
    hit = re.fullmatch(r"([01]?\d|2[0-3]):([0-5]\d)\s*(.{0,60})", what.strip())
    if not hit:
        raise ValueError('what must be the time and, if wanted, a name: "07:30 Aufstehen"')
    in_clock(name, "ALARM", f"--ei android.intent.extra.alarm.HOUR {int(hit[1])} --ei android.intent.extra.alarm.MINUTES {int(hit[2])}"
             + (f" --es android.intent.extra.alarm.MESSAGE {shlex.quote(hit[3])}" if hit[3] else ""))
    return f"Der Wecker auf dem Handy steht auf {int(hit[1])}:{hit[2]} Uhr, Sir."


def timer(name: str, what: str) -> str:
    if not what.strip().isdecimal() or not 0 < (seconds := int(what)) <= 86000:
        raise ValueError("what must be the seconds, up to 86000")
    try:
        in_clock(name, "TIMER", f"--ei android.intent.extra.alarm.LENGTH {seconds}")
    except ValueError:  # Samsung's clock takes no timer from others: an alarm, whole minutes and never early
        if seconds < 60:
            raise
        at = time.localtime(time.time() + seconds + 59)
        alarm(name, f"{at.tm_hour}:{at.tm_min:02} Timer")
        return f"Ihre Uhr-App nimmt keinen Timer an, Sir. Dafür klingelt um {at.tm_hour}:{at.tm_min:02} Uhr ein Wecker."
    hours, minutes, rest = seconds // 3600, seconds // 60 % 60, seconds % 60
    span = [f"{n} {word}{'' if n == 1 else 'n'}" for n, word in ((hours, "Stunde"), (minutes, "Minute"), (rest, "Sekunde")) if n]
    return f"Der Timer auf dem Handy läuft: {' '.join(span)}."


def volume(name: str, what: str) -> str:
    if not re.fullmatch(r"\d{1,2}|100", what.strip()):
        raise ValueError("what must be a number from 0 to 100")
    percent = int(what)
    for tool in ("cmd media_session volume", "media volume"):  # the second one on older phones
        if top := re.search(r"range \[\d+\.\.(\d+)\]", adb("-s", name, "shell", f"{tool} --stream 3 --get")):
            level = max(1 if percent else 0, round(percent * int(top[1]) / 100))
            adb("-s", name, "shell", f"{tool} --show --stream 3 --set {level}")
            return f"Handy auf {percent} Prozent." if percent else "Das Handy ist stumm."
    raise ValueError("this phone does not tell its volume, use volume_up or volume_down")


def torch(name: str, what: str) -> str:
    if what not in {"on", "off"}:
        raise ValueError("what must be on or off")
    adb("-s", name, "shell", "cmd statusbar expand-settings")
    try:
        time.sleep(1.2)
        tile = next((i for i in items(name) if re.match(r"taschenlampe|taschenlicht|flashlight|torch", i["name"], re.I)), None)
        if not tile:
            raise ValueError("the quick settings of the phone show no flashlight")
        words = re.split(r"\W+", tile["name"].casefold())
        is_on = tile["on"] if tile["on"] is not None else True if {"ein", "an", "on"} & set(words) else False if {"aus", "off"} & set(words) else None
        if is_on != (what == "on"):
            adb("-s", name, "shell", "input", "tap", str(tile["x"]), str(tile["y"]))
    finally:
        adb("-s", name, "shell", "cmd statusbar collapse")
    return "Ich habe die Taschenlampe umgeschaltet, Sir." if is_on is None else f"Die Taschenlampe ist {'an' if what == 'on' else 'aus'}, Sir."


def battery(name: str, _: str) -> str:
    told = adb("-s", name, "shell", "dumpsys battery")
    level = re.search(r"^\s*level: (\d+)", told, re.M)
    if not level:
        raise ValueError("the phone does not tell its battery")
    return f"Ihr Handy hat {level[1]} Prozent{' und lädt' if re.search(r'powered: true', told) else ''}, Sir."


def app_name(package: str) -> str:
    known = next((german for german, part in PACKAGES.items() if part == package or "." not in part and package.endswith(part)), None)
    parts = [p for p in package.split(".") if p not in {"com", "org", "de", "net", "android", "google", "samsung", "sec", "app", "apps", "mobile"}]
    return (known or (parts or [package])[0]).title()


def notifications(name: str, who: str) -> str:
    """What waits on the phone, newest state only. Codes and card numbers are not read out, others may be in the room."""
    told, lines = adb("-s", name, "shell", "dumpsys notification --noredact"), []
    for record in re.split(r"\bNotificationRecord\(", told)[1:]:
        package = re.search(r"pkg=(\S+)", record)
        flags = re.search(r"flags=0x([0-9a-f]+)", record)
        if not package or package[1] in {"android", "com.android.systemui"} or BLOCKED.search(package[1]) or QUIET.search(record) or flags and int(flags[1], 16) & 0x242:
            continue
        title, text = ((re.search(rf"android\.{key}=\w+ \((.*?)\)\n", record, re.S) or ["", ""])[1].strip() for key in ("title", "text"))
        if not (title or text) or who.casefold() not in f"{app_name(package[1])} {title}".casefold():
            continue
        if CARD.search(text) or SECRET.search(f"{title} {text}") and re.search(r"\d{3}", text):
            text = "ein Code, den ich nicht laut vorlese"
        lines.append(f"{app_name(package[1])}, {title}: {' '.join(text.split())[:300]}")
    lines = list(dict.fromkeys(lines))
    if not lines:
        return f"Von {who} ist nichts da, Sir." if who else "Auf dem Handy wartet nichts, Sir."
    return " ".join(line if line[-1] in ".!?" else f"{line}." for line in lines[:6]) + (f" Und {len(lines) - 6} weitere." if len(lines) > 6 else "")


def call(name: str, who: str) -> str:
    """Opens the dialer with the number. The user presses the green button."""
    number = re.sub(r"[\s/()-]", "", who)
    if not re.fullmatch(r"\+?\d{3,15}", number):
        rows = re.findall(r"display_name=(.*?), data1=(.*)", adb("-s", name, "shell", "content query --uri content://com.android.contacts/data/phones --projection display_name:data1"))
        wanted = who.casefold().strip()
        hits = [r for r in rows if r[0].casefold() == wanted] or [r for r in rows if wanted and wanted in r[0].casefold().split()]
        if len({r[0] for r in hits}) != 1:
            raise ValueError(f"several contacts fit {who}: {', '.join(sorted({r[0] for r in hits}))}. Ask which one" if hits else f"there is no contact {who} on the phone")
        who, number = hits[0][0], re.sub(r"[^\d+]", "", hits[0][1])
    start(name, f"-a android.intent.action.DIAL -d tel:{number}")
    return f"{who} steht auf dem Handy bereit, Sir. Sie müssen nur noch auf Anrufen tippen."


def music(name: str, what: str) -> str:
    try:
        start(name, f"-a android.media.action.MEDIA_PLAY_FROM_SEARCH --es query {shlex.quote(what)} --es android.intent.extra.focus 'vnd.android.cursor.item/*'")
    except ValueError:  # no music app
        start(name, f"-a android.intent.action.VIEW -d {shlex.quote('https://www.youtube.com/results?search_query=' + quote(what))}")
        return f"Hier ist {what} auf YouTube, Sir."
    return f"{what} auf dem Handy, Sir."


DOES = {"alarm": alarm, "timer": timer, "volume": volume, "torch": torch, "battery": battery, "notifications": notifications, "call": call, "music": music}
ACTIONS = {"open", "tap", "type", "look", *DOES, *KEYS, *SWIPES}


def open_app(name: str, what: str) -> str:
    if re.match(r"https?://|\w[\w-]*(?:\.\w+)+(?:/|$)", what):
        adb("-s", name, "shell", "am start -a android.intent.action.VIEW -d " + shlex.quote(what if "://" in what else f"https://{what}"))
        return f"Opened {what} on the phone."
    if (page := re.fullmatch(r"(?:(\w+?)s?[ -]?)?einstellungen", what.casefold())) and (page[1] or "") in PAGES:
        start(name, f"-a android.settings.{PAGES[page[1] or '']}")
        return f"Opened {what} on the phone."
    wanted = PACKAGES.get(what.casefold(), re.sub(r"\W", "", what.casefold()))
    apps = re.findall(r"^\s*([\w.]+)/", adb("-s", name, "shell", "cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER"), re.M)
    fits = sorted((app for app in dict.fromkeys(apps) if wanted in app.casefold()), key=len)
    if not fits:
        raise ValueError(f"there is no app {what} on the phone")
    adb("-s", name, "shell", "monkey", "-p", fits[0], "-c", "android.intent.category.LAUNCHER", "1")
    return f"Opened {what} on the phone."


def steer(name: str, action: str, what: str) -> str:
    if action in DOES:
        return DOES[action](name, what)
    if action == "open":
        return open_app(name, what)
    if action == "look":
        return "The phone shows:\n" + "\n".join(dict.fromkeys(i["name"] for i in items(name)))
    if action == "tap":
        item = pc_windows.pick(what, items(name))
        if RISKY.search(f"{item['name']} {item['code']}") and not RISKY.search(what):
            raise ValueError(f"not tapped. Its full name is {item['name']} ({item['code']}). Tap it by that name, then the user is asked first")
        adb("-s", name, "shell", "input", "tap", str(item["x"]), str(item["y"]))
        return f"Tapped {item['name']} on the phone."
    if action == "type":
        if CARD.search(what) or any(i["secret"] for i in seen(name)):
            raise ValueError("Passwörter, Codes und Kartennummern tippen Sie bitte selbst ein.")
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
        self.on, self.picture, self.names = phone(account), b"", []
        steer(self.on, "wake", "")

    def front(self) -> str:
        return next(iter(re.findall(r"mCurrentFocus=.*? (\S+?)/", adb("-s", self.on, "shell", "dumpsys", "window"))), "")

    def taken(self) -> bool:
        return False

    def shot(self) -> bytes:
        """The picture, and in names what the phone itself calls the things on it."""
        if BLOCKED.search(self.front()):
            raise Private
        picture = self.look()
        width, height = struct.unpack(">II", picture[16:24])
        self.names = [{**i, "x": i["x"] * 1000 // width, "y": i["y"] * 1000 // height, "box": [n * 1000 // (height if at % 2 else width) for at, n in enumerate(i["box"])]} for i in seen(self.on)]
        return picture

    def look(self) -> bytes:
        self.picture = subprocess.run([program(), "-s", self.on, "exec-out", "screencap", "-p"], capture_output=True, stdin=subprocess.DEVNULL, timeout=20,
                                      creationflags=0x08000000 if os.name == "nt" else 0).stdout
        if self.picture[:4] != b"\x89PNG":
            raise ValueError("Das Handy gibt kein Bild von seinem Bildschirm her. Ist er an und entsperrt?")
        return self.picture

    def same(self, before: bytes) -> bool:
        return self.look() == before

    def may(self, action: str, label: str, text: str) -> bool:
        return not RISKY.search(label) and len(text) <= 1000 and (action != "open" or len(text) <= 200)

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
