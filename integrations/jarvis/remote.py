# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Jarvis away from the computer: Telegram messages, and what phone.py needs.

The accounts live in ~/.openjarvis/connect.json. The window sees them without the
secrets (public). Only the one Telegram chat that sent the pairing code is answered.
"""

import json
import math
import re
import secrets
import shutil
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

import minds

TELEGRAM = "https://api.telegram.org"
PHONE_FIELDS = ("number", "server", "user", "password", "mine", "pin")

YES = re.compile(r"(?:(?:ja|jap|jep|yes|ok|okay|klar|bitte|gerne) ?)+(?:mach das|mach es|mach|erlauben|erlaubt|erlaube es)?|erlauben|erlaubt|mach das|mach es")
NO = re.compile(r"(?:nein|nee|nö|no|ablehnen|abbrechen|stopp?|lass das)(?: .*)?")


def verdict(text: str) -> bool | None:
    """Yes or no to an open question, None when it is neither."""
    said = re.sub(r"[^\w ]", "", text.casefold()).strip()
    return True if YES.fullmatch(said) else False if NO.fullmatch(said) else None


def after_no(text: str) -> str:
    """What the user wants instead: "Nee, nimm die andere" is a no and a new order."""
    return re.sub(r"(?i)^(?:(?:nein|nee|nö|no|ablehnen|abbrechen|stopp?|lass das|lass mal|lass es|doch nicht|danke|bitte|warte|halt)\b[\s,.!]*)+", "", text).strip()


class Accounts:
    def __init__(self, path: Path):
        self.path = path
        self.lock = threading.Lock()

    def load(self) -> dict:
        try:
            return json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def save(self, name: str, account: dict | None):
        with self.lock:
            data = {**self.load(), name: account}
            draft = self.path.with_suffix(".tmp")
            draft.touch(mode=0o600)
            draft.write_text(json.dumps({k: v for k, v in data.items() if v}), encoding="utf-8")
            draft.replace(self.path)

    def public(self) -> dict:
        data = self.load()
        telegram, phone = data.get("telegram"), data.get("phone")
        return {
            "telegram": telegram and {
                "name": telegram["name"], "code": telegram["code"], "linked": "chat" in telegram},
            "phone": phone and {"number": phone["number"], "mine": phone["mine"]},
            "claude": data.get("claude"),
            "android": data.get("android"),
            "minds": [{"id": key, "active": key == minds.active(data), "given": key in data.get("minds", {}), **mind} for key, mind in minds.known(data).items()],
            "voice": bool(data.get("voice")),
            "mail": data.get("mail") and {"address": data["mail"]["address"]},
        }


def phone_account(data: dict) -> dict:
    account = {key: str(data[key]).strip() for key in PHONE_FIELDS}
    if not all(account.values()):
        raise ValueError("Bitte fülle alle Felder aus.")
    if not re.fullmatch(r"\d{6,12}", account["pin"]):
        raise ValueError("Die PIN braucht 6 bis 12 Ziffern.")
    if not re.fullmatch(r"\+?[\d /()-]{6,20}", account["mine"]):
        raise ValueError("Deine eigene Nummer stimmt nicht.")
    if not re.fullmatch(r"[\w.-]+(?::\d+)?", account["server"]) or re.search(r"[\s<>@;]", account["user"]):
        raise ValueError("Server oder Benutzername stimmen nicht.")
    return account


def likeness(a: list[float], b: list[float]) -> float:
    """How much two voices sound alike, 1 is the same."""
    length = math.hypot(*a) * math.hypot(*b)
    return sum(x * y for x, y in zip(a, b)) / length if length else 0.0


def voice_account(data: dict) -> dict:
    """The user's voice as the middle of several sentences."""
    prints = [[float(x) for x in p] for p in data["prints"]]
    if len(prints) < 5 or len({len(p) for p in prints}) != 1:
        raise ValueError("Es fehlen Sätze.")
    middle = [sum(column) / len(prints) for column in zip(*prints)]
    if min(likeness(p, middle) for p in prints) < 0.5:
        raise ValueError("Die Sätze klingen nicht nach einer einzigen Stimme. Sprich sie noch einmal, ohne dass jemand anderes redet.")
    return {"print": middle}


def claude_account(_: dict) -> dict:
    """Claude Code is signed in on its own, so there is no key to store."""
    if not shutil.which("claude"):
        raise ValueError("Claude Code ist nicht installiert. Installiere es und melde dich dort an.")
    return {"on": True}


def telegram_call(token: str, method: str, **data):
    request = urllib.request.Request(
        f"{TELEGRAM}/bot{token}/{method}", json.dumps(data).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=40) as res:
        return json.load(res)["result"]


def telegram_account(token: str) -> dict:
    if not re.fullmatch(r"\d+:[\w-]{30,}", token):
        raise ValueError("Das ist kein Telegram-Schlüssel. Er sieht aus wie 123456:ABC...")
    try:
        name = telegram_call(token, "getMe")["username"]
    except (OSError, ValueError, KeyError) as exc:
        raise ValueError("Telegram nimmt diesen Schlüssel nicht an.") from exc
    return {"token": token, "name": name, "code": f"{secrets.randbelow(10**8):08d}"}


class Telegram:
    """Asks Telegram for new messages; nothing has to reach this computer from outside."""

    def __init__(self, accounts: Accounts, answer, transcribe, put_spot=lambda *spot: None):
        self.accounts, self.answer, self.transcribe, self.put_spot = accounts, answer, transcribe, put_spot

    def send(self, text: str, file: Path | None = None) -> bool:
        """To the user's own phone and tablet. False while none is connected."""
        account = self.accounts.load().get("telegram") or {}
        if "chat" not in account:
            return False
        if file:
            kind = "photo" if file.suffix.lower() in {".jpg", ".jpeg", ".png"} and file.stat().st_size < 10_000_000 else "document"
            fields = {"chat_id": account["chat"], "caption": text[:1000]}
            body = b"".join(f'--x7f3\r\nContent-Disposition: form-data; name="{key}"\r\n\r\n{value}\r\n'.encode() for key, value in fields.items())
            body += f'--x7f3\r\nContent-Disposition: form-data; name="{kind}"; filename="{file.name.replace(chr(34), "")}"\r\n\r\n'.encode()
            url = f"{TELEGRAM}/bot{account['token']}/send{kind.title()}"
            request = urllib.request.Request(url, body + file.read_bytes() + b"\r\n--x7f3--\r\n", {"Content-Type": "multipart/form-data; boundary=x7f3"})
            with urllib.request.urlopen(request, timeout=100):
                return True
        telegram_call(account["token"], "sendMessage", chat_id=account["chat"], text=text[:4000])
        return True

    def handle(self, account: dict, message: dict):
        chat, text = message["chat"]["id"], message.get("text", "")
        if "chat" not in account:
            # A link opens the chat with "/start CODE". Private chats only: in a group anyone could write.
            if message["chat"].get("type") == "private" and secrets.compare_digest(
                    text.removeprefix("/start").strip().encode(), account["code"].encode()):
                self.accounts.save("telegram", {**account, "chat": chat})
                self.send("Verbunden. Schreib mir oder schick mir eine Sprachnachricht.")
            return
        if chat != account["chat"]:
            return
        if place := message.get("location"):  # a live location goes on with the phone in the pocket: Telegram edits its message
            self.put_spot("Telegram", place["latitude"], place["longitude"], place.get("horizontal_accuracy", 0))
            if "edit_date" not in message:
                self.send("Danke, ich weiß jetzt, wo Sie sind, Sir.")
            return
        if "edit_date" in message:
            return
        telegram_call(account["token"], "sendChatAction", chat_id=chat, action="typing")
        if voice := message.get("voice"):
            file = telegram_call(account["token"], "getFile", file_id=voice["file_id"])
            with urllib.request.urlopen(f"{TELEGRAM}/file/bot{account['token']}/{file['file_path']}", timeout=40) as res:
                text = self.transcribe(res.read(), "voice.ogg")
        self.send(self.answer("telegram", text) if text else "Das habe ich nicht verstanden.")

    def run(self):
        offset = 0
        while True:
            account = self.accounts.load().get("telegram")
            if not account:
                offset = 0
                time.sleep(2)
                continue
            try:
                for update in telegram_call(account["token"], "getUpdates", offset=offset, timeout=25,
                                            allowed_updates=["message", "edited_message"]):
                    offset = update["update_id"] + 1
                    if message := update.get("message") or update.get("edited_message"):
                        self.handle(self.accounts.load().get("telegram") or account, message)
            except (OSError, ValueError, KeyError) as exc:  # offline, or the key was withdrawn
                print(f"Telegram: {type(exc).__name__}")  # not the text: it can hold the key
                time.sleep(10)
