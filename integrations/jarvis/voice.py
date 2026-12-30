# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Jarvis' voice, and his ear for whose voice he hears. Both on this computer's processor,
nothing leaves it.

start.py runs this with its own packages. POST /say: a text, a WAV comes back (Supertonic).
POST /who: a WAV with 16 kHz, 192 numbers come back that describe the speaker's voice
(3D-Speaker CAM++, Apache 2.0). start.py compares them.

    uv run --no-project --with supertonic==1.3.1 --with sherpa-onnx==2.0.4 python voice.py [M1 to M5]
"""

import ctypes
import functools
import hashlib
import http.server
import io
import json
import re
import sys
import tempfile
import threading
import urllib.request
import wave
from pathlib import Path

import numpy as np
import sherpa_onnx
from setup_jarvis import openjarvis_home
from supertonic import TTS

PORT = 5174
STEPS = 5  # 8 takes half as long again; the speech recognition understands both the same
MAX_CHARS = 1000
WHO = ("https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/7829dca2f727a909e19d85983779c16db91a8f98/"
       "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",
       "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b")

engine = TTS(auto_download=True, intra_op_num_threads=4)  # more threads are slower
style, speed = engine.get_voice_style(sys.argv[1]), float(sys.argv[2])
ENGLISH = re.compile(r"\b(?:the|is|are|and|you|of|it|your|i|what|with|this|have)\b", re.I)
GERMAN = re.compile(r"\b(?:der|die|das|ist|sind|und|sie|ich|ein|eine|nicht|mit|es|sir)\b", re.I)
speaking, listening = threading.Lock(), threading.Lock()


def full_speed() -> None:
    """Windows slows programs down that have no window in front, and a game takes the processor first."""
    if sys.platform != "win32":
        return
    kernel = ctypes.windll.kernel32
    kernel.GetCurrentProcess.restype = ctypes.c_void_p
    me = ctypes.c_void_p(kernel.GetCurrentProcess())
    kernel.SetPriorityClass(me, 0x8000)  # above normal
    kernel.SetProcessInformation(me, 4, (ctypes.c_ulong * 3)(1, 1, 0), 12)  # no power throttling


def wav(text: str) -> bytes:
    with speaking:  # outside of the cache: who asks for a sentence that is just being made gets that one
        return made(text)


@functools.lru_cache(200)  # "Lauter." comes often
def made(text: str) -> bytes:
    with tempfile.TemporaryDirectory() as folder:
        sound, _ = engine.synthesize(text, voice_style=style, total_steps=STEPS, speed=speed, lang="en" if len(ENGLISH.findall(text)) > len(GERMAN.findall(text)) else "de")
        path = Path(folder) / "a.wav"
        engine.save_audio(sound, str(path))
        return path.read_bytes()


@functools.cache
def listener() -> sherpa_onnx.SpeakerEmbeddingExtractor:
    path = openjarvis_home() / "voice-recognition.onnx"
    if not path.exists():
        with urllib.request.urlopen(WHO[0], timeout=60) as res:
            data = res.read()
        if hashlib.sha256(data).hexdigest() != WHO[1]:
            raise OSError("Unexpected content from huggingface.co")
        path.write_bytes(data)
    return sherpa_onnx.SpeakerEmbeddingExtractor(sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(path), num_threads=2))


def voiceprint(sound: bytes) -> list[float]:
    with wave.open(io.BytesIO(sound)) as file:
        samples = np.frombuffer(file.readframes(file.getnframes()), np.int16).astype(np.float32) / 32768
    with listening:
        stream = listener().create_stream()
        stream.accept_waveform(16000, samples)
        stream.input_finished()
        print_ = np.array(listener().compute(stream))
    return (print_ / np.linalg.norm(print_)).tolist()


class Voice(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        if "Origin" in self.headers:  # only start.py, never a web page
            return self.send_error(403)
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if self.path == "/style":  # another voice or another speed, from the next sentence on
            global style, speed
            given = json.loads(body)
            style, speed = engine.get_voice_style(given["voice"]), float(given["speed"])
            made.cache_clear()
            kind, answer = "application/json", b"{}"
        elif self.path == "/who":
            kind, answer = "application/json", json.dumps(voiceprint(body)).encode()
        else:
            kind, answer = "audio/wav", wav(body.decode("utf-8")[:MAX_CHARS])
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(answer)))
        self.end_headers()
        self.wfile.write(answer)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    full_speed()
    wav("Bereit.")  # the first sentence is the slowest
    threading.Thread(target=listener, daemon=True).start()
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Voice).serve_forever()
