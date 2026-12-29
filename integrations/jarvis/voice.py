# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Jarvis' voice: Supertonic on this computer's processor, nothing leaves it.

start.py runs this with its own packages. POST a text, get a WAV back.

    uv run --no-project --with supertonic==1.3.1 python voice.py [M1 to M5]
"""

import functools
import http.server
import sys
import tempfile
import threading
from pathlib import Path

from supertonic import TTS

PORT = 5174
STEPS = 8  # more sounds slightly cleaner and takes longer
MAX_CHARS = 1000

engine = TTS(auto_download=True, intra_op_num_threads=4)  # more threads are slower
style = engine.get_voice_style(sys.argv[1] if len(sys.argv) > 1 else "M5")
lock = threading.Lock()


@functools.lru_cache(200)  # "Lauter." comes often
def wav(text: str) -> bytes:
    with lock, tempfile.TemporaryDirectory() as folder:
        sound, _ = engine.synthesize(text, voice_style=style, total_steps=STEPS, lang="de")
        path = Path(folder) / "a.wav"
        engine.save_audio(sound, str(path))
        return path.read_bytes()


class Voice(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        if "Origin" in self.headers:  # only start.py, never a web page
            return self.send_error(403)
        text = self.rfile.read(int(self.headers.get("Content-Length", 0))).decode("utf-8")
        sound = wav(text[:MAX_CHARS])
        self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(sound)))
        self.end_headers()
        self.wfile.write(sound)

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    wav("Bereit.")  # the first sentence is the slowest
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Voice).serve_forever()
