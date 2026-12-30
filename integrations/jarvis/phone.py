# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Jarvis' own phone number: answers and makes calls through a SIP account.

start.py runs this with its own Python, because the SIP library has no build for
newer ones:

    uv run --no-project --python 3.12 --with pjsua2-wheel==2.15.3 python phone.py connect.json

Only the user's own number gets through, and a caller number can be faked, so every
call to Jarvis also needs the PIN on the keypad before he listens to anything.
"""

import array
import hmac
import json
import math
import random
import re
import sys
import tempfile
import time
import urllib.request
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pjsua2 as pj

FACE, SPEECH, VOICE = "http://127.0.0.1:5173", "http://127.0.0.1:8000", "http://127.0.0.1:5174"
RATE = 16000
FRAME = RATE // 50 * 2  # 20 ms in bytes
TRIES, BLOCKED_SECONDS = 3, 900
BYE = re.compile(r"\b(?:tschüss?|auf wiederhören|bis dann|bis bald|leg auf|danke,? das war.?s|das war alles)\b", re.I)

# What the speech recognition makes up from noise.
NOISE = re.compile(r"^(?:untertitel|vielen dank für(?:s| das) zuschauen|copyright|swr \d)", re.I)

web = urllib.request.build_opener(urllib.request.ProxyHandler({}))
pool = ThreadPoolExecutor(6)
speaker = ThreadPoolExecutor(1)  # one sentence after the other, so that the first is ready first
MOMENTS = ["Einen Moment, Sir.", "Sofort, Sir.", "Ich sehe nach, Sir."]
# The caller paused, but the sentence wants to go on.
UNFINISHED = re.compile(r"(?:\.\.\.|,|-)\s*$|\b(?:und|oder|aber|denn|dass|weil|wenn|ob|also|ähm?|öhm?|hm+|mit|für|von|vom|bei|beim|in|im|am|auf|zum|zur|nach|über|unter|der|die|den|dem|des|"
                        r"ein|eine|einen|einem|einer|mein|meine|meinen|meinem|meiner|ich)[.\s]*$", re.I)


def post(url: str, body: bytes, kind: str = "application/json", timeout: int = 120) -> bytes:
    with web.open(urllib.request.Request(url, body, {"Content-Type": kind}), timeout=timeout) as res:
        return res.read()


def transcribe(sound: bytes) -> str:
    with tempfile.SpooledTemporaryFile() as file:
        with wave.open(file, "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(RATE)
            out.writeframes(sound)
        file.seek(0)
        body = file.read()
    form = (b'--x\r\nContent-Disposition: form-data; name="language"\r\n\r\nde\r\n'
            b'--x\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\n\r\n' + body + b"\r\n--x--\r\n")
    text = json.loads(post(f"{SPEECH}/v1/speech/transcribe", form, "multipart/form-data; boundary=x"))["text"].strip()
    return "" if NOISE.search(text) else text


def same_number(a: str, b: str) -> bool:
    """+49 170..., 0049170... and 0170... are the same phone."""
    a, b = (re.sub(r"\D", "", re.sub(r"^sip:|@.*", "", x)) for x in (a, b))
    return min(len(a), len(b)) >= 7 and a[-9:] == b[-9:]


def loudness(frame: bytes) -> float:
    samples = array.array("h", frame)
    return math.sqrt(sum(s * s for s in samples) / len(samples))


def sentences(text: str) -> list[str]:
    """No sentence ends after "am 14." or "z. B."."""
    parts = re.findall(r".+?(?:(?<!\d)(?<!\b[^\W\d_])\.(?=\s)|[!?](?=\s)|\n|$)", text, re.S)
    return [part.strip() for part in parts if re.search(r"\w", part)]


class HungUp(Exception):
    pass


class Call(pj.Call):
    def __init__(self, phone, call_id=pj.PJSUA_INVALID_ID):
        super().__init__(phone.account, call_id)
        self.phone, self.alive, self.line, self.digits = phone, True, None, ""
        self.folder = tempfile.TemporaryDirectory()
        self.heard = Path(self.folder.name) / "heard.wav"
        self.recorder = self.player = None
        self.read = 0

    def onCallState(self, prm):
        if self.getInfo().state == pj.PJSIP_INV_STATE_DISCONNECTED:
            self.alive = False

    def onCallMediaState(self, prm):
        info = self.getInfo()  # a name of its own: info.media dies with it
        for i, media in enumerate(info.media):
            if media.type == pj.PJMEDIA_TYPE_AUDIO and media.status == pj.PJSUA_CALL_MEDIA_ACTIVE:
                self.line = self.getAudioMedia(i)
                if not self.recorder:
                    self.recorder = pj.AudioMediaRecorder()
                    self.recorder.createRecorder(str(self.heard))
                self.line.startTransmit(self.recorder)

    def onDtmfDigit(self, prm):
        self.digits += prm.digit

    def wait(self, seconds: float, until=lambda: False) -> bool:
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            self.phone.pump()
            if not self.alive:
                raise HungUp
            if until():
                return True
        return False

    def off_thread(self, work, *args):
        """The line has to be served while the models work."""
        job = pool.submit(work, *args)
        self.wait(150, job.done)
        return job.result(timeout=0)

    def say(self, text: str):
        sound = Path(self.folder.name) / "say.wav"
        # The next sentence is made while one is playing.
        parts = sentences(text)
        if parts and (clause := re.fullmatch(r"(.{15,}?,(?: Sir,)?)\s+(.{15,})", parts[0], re.S)) and len(parts[0]) > 45:
            parts[:1] = clause.groups()  # the first words sooner
        voices = [speaker.submit(post, f"{VOICE}/say", part.encode(), "text/plain") for part in parts]
        for voice in voices:
            self.wait(150, voice.done)
            sound.unlink(missing_ok=True)
            sound.write_bytes(voice.result(timeout=0))
            with wave.open(str(sound)) as file:
                seconds = file.getnframes() / file.getframerate()
            self.player = pj.AudioMediaPlayer()
            self.player.createPlayer(str(sound), pj.PJMEDIA_FILE_NO_LOOP)
            self.player.startTransmit(self.line)
            self.wait(seconds + 0.1)
            self.player = None  # closes the file
        self.read = self.heard.stat().st_size  # not his own echo

    def listen(self, patience: float = 12) -> str | None:
        """One sentence of the caller, or None when nobody speaks. It is written down during the first
        short pause already, so nothing is left to do when the pause turns out to be the end."""
        frames, loud, quiet, noise, early = [], 0, 0, 120.0, None
        self.read = max(44, self.read) + (max(44, self.read) % 2)
        end = time.monotonic() + patience
        while loud >= 5 or time.monotonic() < end:
            self.wait(0.05)
            with self.heard.open("rb") as file:
                file.seek(self.read)
                fresh = file.read()
            for i in range(0, len(fresh) - FRAME + 1, FRAME):
                frame = fresh[i:i + FRAME]
                self.read += FRAME
                frames.append(frame)
                level = loudness(frame)
                if level > max(260, 3 * noise):
                    loud, quiet, early = loud + 1, 0, None
                else:
                    quiet += 1
                    noise = 0.95 * noise + 0.05 * level
                    if loud < 5 and quiet > 15:
                        loud, frames = 0, frames[-15:]
                if loud >= 5 and quiet >= 7 and not early:
                    early = pool.submit(transcribe, b"".join(frames))
            if early and early.done() or len(frames) > 1000:
                text = early.result() if early else self.off_thread(transcribe, b"".join(frames))
                if not text:  # a cough or a passing car
                    frames, loud, early = [], 0, None
                elif quiet >= (60 if UNFINISHED.search(text) else 18) or len(frames) > 1000:
                    return text
        return None

    def reply(self, text: str) -> str:  # not "answer": pj.Call picks up with that
        """What Jarvis says to that. He lets the caller know when it takes longer."""
        job = pool.submit(post, f"{FACE}/talk", json.dumps({"channel": "phone", "text": text}).encode())
        for patience, words in ((1.3, random.choice(MOMENTS)), (9, "Das dauert etwas länger, Sir. Bleiben Sie dran.")):
            if not self.wait(patience, job.done):
                self.say(words)
        self.wait(150, job.done)
        return json.loads(job.result(timeout=0))["answer"]

    def check_pin(self) -> bool:
        pin = self.phone.config["pin"]
        self.say(f"Hier ist {self.phone.name}. Bitte geben Sie Ihre Pin ein.")
        for left in range(TRIES - 1, -1, -1):
            self.wait(20, lambda: len(self.digits) >= len(pin) or "#" in self.digits)
            given, self.digits = self.digits.strip("#*"), ""
            if hmac.compare_digest(given, pin):
                return True
            self.say("Das stimmt nicht." + (" Bitte noch einmal." if left else ""))
        return False

    def talk(self, opening: str):
        for words in MOMENTS:
            pool.submit(post, f"{VOICE}/say", words.encode(), "text/plain")  # it remembers them
        self.say(opening)
        silent = 0
        while silent < 2:
            text = self.listen()
            if not text:
                silent += 1
                if silent < 2:
                    self.say("Sind Sie noch da, Sir?")
                continue
            silent = 0
            if BYE.search(text):
                break
            self.say(self.reply(text))
        self.say("Bis bald, Sir.")

    def end(self):
        self.player = None
        if self.alive:
            self.hangup(pj.CallOpParam(True))
        self.recorder = self.line = None


class Account(pj.Account):
    def __init__(self, phone):
        super().__init__()
        self.phone = phone

    def onRegState(self, prm):
        self.phone.state = "Verbunden" if prm.code == 200 else f"Keine Verbindung ({prm.code} {prm.reason})"

    def onIncomingCall(self, prm):
        call = Call(self.phone, prm.callId)
        answer = pj.CallOpParam()
        known = same_number(call.getInfo().remoteUri.split("<")[-1], self.phone.config["mine"])
        if self.phone.call or not known or time.monotonic() < self.phone.blocked:
            answer.statusCode = pj.PJSIP_SC_BUSY_HERE
            self.phone.refused = call  # must outlive this function
            return call.answer(answer)
        self.phone.call = call
        answer.statusCode = pj.PJSIP_SC_OK
        call.answer(answer)


class Phone:
    def __init__(self, config: dict, port: int = 0, address: str = ""):
        self.config, self.state, self.name = config, "Verbindet", "Jarvis"
        self.call = self.refused = None
        self.blocked = 0.0
        settings = pj.EpConfig()
        settings.uaConfig.threadCnt = 0  # callbacks only from pump(), in this thread
        settings.uaConfig.mainThreadOnly = True
        settings.logConfig.level = settings.logConfig.consoleLevel = 1
        settings.medConfig.clockRate = settings.medConfig.sndClockRate = RATE
        self.endpoint = pj.Endpoint()
        self.endpoint.libCreate()
        self.endpoint.libInit(settings)
        transport = pj.TransportConfig()
        transport.port, transport.boundAddress = port, address
        self.endpoint.transportCreate(pj.PJSIP_TRANSPORT_UDP, transport)
        self.endpoint.libStart()
        self.endpoint.audDevManager().setNullDev()  # the calls stay off the speakers
        account = pj.AccountConfig()
        account.idUri = f"sip:{config['user']}@{config['server']}"
        account.regConfig.registrarUri = f"sip:{config['server']}"
        account.sipConfig.authCreds.append(
            pj.AuthCredInfo("digest", "*", config["user"], 0, config["password"]))
        self.account = Account(self)
        self.account.create(account)

    def pump(self):
        self.endpoint.libHandleEvents(5)
        time.sleep(0.005)  # lets the worker threads run

    def converse(self, message: str | None):
        """A call that came in, or with a message one that Jarvis makes."""
        try:
            if message is not None:
                self.call = Call(self)
                number = re.sub(r"[^\d+]", "", self.config["mine"])
                self.call.makeCall(f"sip:{number}@{self.config['server']}", pj.CallOpParam(True))
            answered = self.call.wait(
                45, lambda: self.call.line and self.call.getInfo().state == pj.PJSIP_INV_STATE_CONFIRMED)
            if not answered:
                return
            self.call.wait(0.5)  # the first words get lost otherwise
            if message is None and not self.call.check_pin():
                self.blocked = time.monotonic() + BLOCKED_SECONDS
                return
            self.call.talk(f"Hier ist {self.name}. {message}" if message else "Was kann ich tun?")
        except HungUp:
            pass
        except (OSError, ValueError, KeyError, pj.Error) as exc:
            print(f"Phone: {type(exc).__name__} {getattr(exc, 'reason', '')}")
        finally:
            self.call.end()
            self.call = None

    def run(self):
        asked = 0.0
        while True:
            self.pump()
            message = None
            if time.monotonic() - asked > 1:
                asked = time.monotonic()
                try:
                    told = json.loads(post(f"{FACE}/phone", json.dumps({"state": self.state}).encode(), timeout=5))
                    message, self.name = told["call"], told["name"]
                except (OSError, ValueError, KeyError):
                    pass
            if self.call or message is not None:
                self.converse(None if self.call else message)


if __name__ == "__main__":
    Phone(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))["phone"]).run()
