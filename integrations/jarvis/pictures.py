# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Jarvis paints: pictures from words, and short films from words or from a photo. All on the own graphics card.

stable-diffusion.cpp (MIT) does the work, with Z-Image-Turbo for pictures and FastWan 2.2 for films (both
Apache 2.0). setup_jarvis.py downloads them once, after that nothing leaves this computer and nothing costs anything.
"""

import base64
import json
import random
import re
import subprocess
import threading
import time
from datetime import datetime
from pathlib import Path

HUGGING = "https://huggingface.co/"
PROGRAM = "https://github.com/leejet/stable-diffusion.cpp/releases/download/master-1352-400a530/"
FILES = {  # name: address, checksum
    "sd-master-400a530-bin-win-cuda12-x64.zip": (PROGRAM, "5418d1f04722f90dcbe6355371769899b677ada42e02af088ad62c6f86093b54"),
    "cudart-sd-bin-win-cu12-x64.zip": (PROGRAM, "fe20366827d357c00797eebb58244dddab7fd9a348d70090c3871004c320f38d"),
    "z_image_turbo-Q6_K.gguf": (f"{HUGGING}leejet/Z-Image-Turbo-GGUF/resolve/main/", "319f627beac8059b7546f36a7b4d5097b7f4ee6a1fc37585d0f75ca1d12d01af"),
    "Qwen3-4B-Instruct-2507-Q4_K_M.gguf": (f"{HUGGING}unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/", "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597"),
    "ae.safetensors": (f"{HUGGING}Comfy-Org/Z-Image-Turbo/resolve/main/split_files/vae/", "afc8e28272cd15db3919bacdb6918ce9c1ed22e96cb12c4d5ed0fba823529e38"),
    "FastWan2.2-TI2V-5B-q6_k.gguf": (f"{HUGGING}Green-Sky/FastWan2.2-TI2V-5B-FullAttn-GGUF/resolve/main/", "416a87e30f2328dbefd7666ac90b395ead74f443748ff31c83483ac4ac6121cc"),
    "umt5-xxl-encoder-Q5_K_M.gguf": (f"{HUGGING}city96/umt5-xxl-encoder-gguf/resolve/main/", "eaea358bb438c5d211721a4feecc162000e3636e9cb96f51e216f1f44ebd12ce"),
    "Wan2.2_VAE.safetensors": (f"{HUGGING}QuantStack/Wan2.2-TI2V-5B-GGUF/resolve/main/VAE/", "e40321bd36b9709991dae2530eb4ac303dd168276980d3e9bc4b6e2b75fed156"),
}
SIZES = {"square": (1024, 1024), "wide": (1280, 720), "tall": (720, 1280)}
NEEDS = 3500  # megabytes of graphics memory below which it would take forever
FOLDER = "Bilder und Videos"  # inside "Jarvis Werke"
SHAPE = {"type": "object", "required": ["refused", "title", "prompt", "shape"], "properties": {
    "refused": {"type": "string", "enum": ["", "sexual", "real person", "cruelty", "hate"]}, "title": {"type": "string"}, "prompt": {"type": "string"},
    "shape": {"type": "string", "enum": [*SIZES]}}}
WRITER = """You prepare an order for an image model. The user's words: {order}
{before}Answer with:
- refused: "sexual" for nudity or sexual content of any kind, "real person" if a real, known or private person shall be shown realistically or a photo of a person shall come alive, \
"cruelty" for gore or for making suffering look good, "hate" for propaganda. Otherwise empty. A cartoon character, an invented person, an animal or an object is fine.
- title: two to four German words for the file name.
- prompt: in English, 40 to 90 words: {kind}. Keep every detail the user named and invent nothing against it. Words that shall be readable in the picture go in double quotes, in the user's language.
- shape: wide for landscapes, screens and films, tall for phone backgrounds and posters, otherwise square."""
VERB = r"(?:erstelle?|generiere?|erzeuge?|mache?|male?|zeichne?|kreiere?|entwirf|entwerfe?|designe?|drehe?|produziere?)"
FEW = r"(?: (?:mir|uns|bitte|mal|schnell|doch))*"
PICTURE = re.compile(rf"{VERB}{FEW} (?:(?:noch )?(?:ein\w*|ne|nen|n) )?(?:(?!das |die |den )[\w-]+ ){{0,3}}(?:bild(?:er)?|foto|gemälde|zeichnung|poster|illustration|wallpaper|hintergrundbild|logo|comic|cover|avatar|profilbild)\b.*|(?:male?|zeichne?){FEW} .+")
FILM = re.compile(rf"{VERB}{FEW} (?:noch )?(?:ein\w* |ne |nen |n )(?:[\w-]+ ){{0,3}}(?:video|film|clip|kurzfilm|werbespot|werbung|werbevideo|werbefilm|animation|trailer)\b.*")
FROM = re.compile(rf"{VERB}{FEW} (?:daraus|davon|damit|hieraus|aus (?:dem|diesem|meinem)(?: letzten)? (?:bild|foto))\b(?P<what>.*)")
AGAIN = re.compile(r"(?:(?:versuche?|male?|mache?|probiere?) (?:es |das )?)?noch ?(?:mal|einmal|eins|eines)(?: anders| neu)?(?: versuchen| malen)?")
NOT = re.compile(r"\b(?:an|ab|aus|auf|lauter|leiser|zu|größer|kleiner|gif|3d|blender|paint|website|webseite|spiel|programm)$|\b(?:gif|3d|webseite|website|spiel|programm|diagramm|tabelle)\b")
KINDS = {"picture": "subject, what it does, surroundings, light, colours, camera or art style", "film": "subject, how it moves, how the camera moves, light, mood. One single shot of five seconds, cinematic"}
NO = {"sexual": "So etwas male ich nicht, Sir.", "real person": "Echte Menschen stelle ich nicht nach, Sir, das könnte man für wahr halten. Eine erfundene Figur gern.",
      "cruelty": "Das möchte ich nicht malen, Sir.", "hate": "Dafür gebe ich mich nicht her, Sir."}


def wish(text: str) -> tuple[str, bool] | None:
    """("picture" or "film", whether it is made from the last picture), or None. "Mach ein Foto" is for the camera."""
    said = " ".join(re.sub(r"[^\w\s-]", " ", text.casefold()).split())
    said = re.sub(r"^(?:(?:jarvis|bitte|kannst du|könntest du|du sollst|hey|ok|okay|und|jetzt|mal) )+", "", said)
    if hit := FROM.fullmatch(said):
        if re.search(r"\b(?:video|film|clip|werbespot|werbung|werbevideo|animation|trailer)\b", hit["what"]):
            return "film", True
        return ("picture", True) if re.search(r"\b(?:bild|gemälde|zeichnung|comic|poster|cartoon|anime)\b", hit["what"]) else None
    if NOT.search(said) or re.fullmatch(rf"mache?{FEW} (?:ein |noch ein )?(?:foto|bild)(?: von (?:mir|uns|dem|der|diesem|hier).*)?", said):
        return None
    return ("film", False) if FILM.fullmatch(said) else ("picture", False) if PICTURE.fullmatch(said) else None


def command(folder: Path, kind: str, prompt: str, shape: str, target: Path, room: float, source: Path | None = None) -> list[str]:
    """The call of the program. room: how many gigabytes of the graphics card it may take."""
    models = [str(folder / name) for name in FILES]
    wide, high = SIZES[shape]
    common = [str(folder / "program" / "sd-cli.exe"), "-p", prompt, "-o", str(target), "-s", str(random.randrange(2 ** 31)), "--cfg-scale", "1", "--offload-to-cpu", "--max-vram", f"{room:.1f}",
              "--flash-attn", "auto,diffusion=on"]
    if kind == "picture":
        return [*common, "--diffusion-model", models[2], "--llm", models[3], "--vae", models[4], "--steps", "8", "-W", str(wide), "-H", str(high)]
    wide, high = {"square": (640, 640), "wide": (832, 480), "tall": (480, 832)}[shape]
    return [*common, "-M", "vid_gen", "--diffusion-model", models[5], "--t5xxl", models[6], "--vae", models[7], "--sampling-method", "lcm", "--steps", "3", "--sigmas", "1,0.757,0.522,0",
            "-W", str(wide), "-H", str(high), "--video-frames", "81", "--fps", "16", "--vae-tiling", "--vae-tile-size", "256x256", *(["-i", str(source)] if source else [])]  # shortcut: only films start from the photo itself, pictures from a description of it


def free_memory() -> int:
    """Megabytes that are free on the graphics card."""
    done = subprocess.run(["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=10,
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    return int(done.stdout.split()[0])


class Artist:
    """think(messages, shape) writes the prompt, unload() and load() make room on the graphics card,
    done(text, file, title) shows the result. One order after the other."""

    def __init__(self, folder: Path, works: Path, think, unload, load, done):
        self.folder, self.works, self.think, self.unload, self.load, self.done = folder, works / FOLDER, think, unload, load, done
        self.now: dict | None = None
        self.process: subprocess.Popen | None = None
        self.last = {"order": "", "kind": "picture", "prompt": "", "file": None, "at": 0.0}

    def missing(self, kind: str) -> bool:
        names = list(FILES)[2:5] if kind == "picture" else list(FILES)[5:]
        return not (self.folder / "program" / "sd-cli.exe").is_file() or not all((self.folder / name).is_file() for name in names)

    def status(self) -> dict | None:
        now = self.now
        return now and {"title": now["title"], "step": now["step"], "since": now["since"], "waiting": 0, "helper": ""}

    def stop(self) -> bool:
        if not self.now:
            return False
        self.now["stopped"] = True
        if self.process:
            self.process.kill()
        return True

    def order(self, words: str, kind: str = "picture", source: Path | None = None, change: bool = False) -> str:
        """Starts and says so. source: a photo it is made from. change: the last piece once more, but different."""
        if self.now:
            return "Eins nach dem anderen, Sir. Ich male noch."
        if self.missing(kind):
            return "Dafür fehlt mir noch das Malprogramm, Sir. Die Einrichtung lädt es herunter."
        before = f"It changes this earlier one, keep what is not mentioned: {self.last['prompt']}\n" if change and self.last["prompt"] else ""
        self.now = {"title": "Ein Bild" if kind == "picture" else "Ein Video", "step": "Ich überlege, wie es aussehen soll", "since": time.time()}
        threading.Thread(target=self.work, args=(words, kind, source, before), daemon=True).start()
        return random.choice(["Ich male es, Sir. Einen Moment.", "Schon an der Staffelei, Sir.", "Sehr wohl, Sir, gleich fertig."]) if kind == "picture" else \
            "Ich drehe es, Sir. Geben Sie mir ein paar Minuten."

    def work(self, words: str, kind: str, source: Path | None, before: str) -> None:
        try:
            text, file, title = self.make(words, kind, source, before)
        except Exception as exc:  # whatever fails, he has to say something
            print(f"pictures: {type(exc).__name__}: {exc}")
            text, file, title = f"Das {'Bild' if kind == 'picture' else 'Video'} ist mir misslungen, Sir. Soll ich es noch einmal versuchen?", None, ""
            if self.process:
                self.process.kill()
        stopped, self.now, self.process = self.now.get("stopped"), None, None
        self.load()
        if not stopped:
            self.done(text, file, title)

    def make(self, words: str, kind: str, source: Path | None, before: str) -> tuple[str, Path | None, str]:
        if AGAIN.fullmatch(" ".join(re.sub(r"[^\w\s]", " ", words.casefold()).split())):
            words = self.last["order"]
        question = {"role": "user", "content": WRITER.format(order=words, before=before, kind=KINDS[kind])}
        if source:
            question["images"] = [base64.b64encode(source.read_bytes()).decode()]
            question["content"] += "\nThe film begins with exactly this photo. Describe what is on it and how it comes alive." if kind == "film" else \
                "\nIt is made after this photo. Describe exactly what is on it, then what changes."
        plan = self.think([question], SHAPE)
        if plan["refused"]:
            return NO[plan["refused"]], None, ""
        self.now["step"] = "Ich male" if kind == "picture" else "Ich drehe"
        self.unload()
        room = free_memory()
        for _ in range(10):  # the language model takes a moment to leave
            if room > 9000 or self.now.get("stopped"):
                break
            time.sleep(0.5)
            room = free_memory()
        if room < NEEDS:
            return "Ihre Grafikkarte ist gerade voll, Sir, vermutlich durch ein Spiel. Wenn es zu ist, sagen Sie einfach: noch einmal.", None, ""
        title = " ".join(re.sub(r"[^\w\s-]", " ", plan["title"]).split())[:40] or "Bild"
        self.works.mkdir(parents=True, exist_ok=True)
        target = self.works / f"{datetime.now():%Y-%m-%d %H%M%S} {title}.{'jpg' if kind == 'picture' else 'webm'}"
        self.process = subprocess.Popen(command(self.folder, kind, plan["prompt"], plan["shape"], target, (room - 700) / 1024, source), stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                        stderr=subprocess.STDOUT, encoding="utf-8", errors="replace", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        said = self.process.communicate(timeout=1800)[0]
        if not target.is_file():
            raise RuntimeError(said[-600:])
        self.last = {"order": words, "kind": kind, "prompt": plan["prompt"], "file": target, "at": time.time()}
        target.with_suffix(".json").write_text(json.dumps({"order": words, "prompt": plan["prompt"]}, ensure_ascii=False), encoding="utf-8")
        return random.choice(["Bitte sehr, Sir.", "Fertig, Sir. Ich bin recht zufrieden damit.", "Hier ist es, Sir."]), target, title
