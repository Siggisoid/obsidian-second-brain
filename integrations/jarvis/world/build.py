# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Build Jarvis' workshop: INFINITI (menu, windows, 3D studio, drawing, hands), with Jarvis
in place of its assistant. Needs git and Node.js.

    uv run integrations/jarvis/world/build.py

INFINITI comes from GitHub at one fixed commit. world.patch and the files next to this
script go on top; the finished page lands in ~/.openjarvis/world.
"""

import io
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from setup_jarvis import openjarvis_home  # noqa: E402

COMMIT = "ac053d70226ae39516c248b49936305fb16ffa49"
SOURCE = f"https://codeload.github.com/Siggisoid/infiniti/tar.gz/{COMMIT}"
REPLACED = {"assistant.js": "assistant", "voice.js": "assistant", "tts.js": "assistant", "show.js": "apps", "jarvis.css": "styles",
            "jobs.js": "jarvis", "sky.js": "jarvis", "models.js": "jarvis", "motifs.js": "jarvis"}


# These draw the interface; draw.js and studio.js hold the colours the user paints with.
TINTED = ["src/styles/*.css", "src/ui/anim.js", "src/ui/handart.js", "src/core/input.js", "src/apps/gestureguide.js",
          "src/apps/music.js", "src/tutorial/tutorial.js"]


def warm(match: re.Match) -> str:
    """A grey of INFINITI becomes one of Jarvis' browns, bronzes or creams. Other colours stay."""
    text = match[0]
    if text.startswith("#"):
        digits = text[1:] if len(text) == 7 else "".join(c * 2 for c in text[1:])
        rgb = [int(digits[i:i + 2], 16) for i in (0, 2, 4)]
    else:
        rgb = [int(n) for n in match.groups()]
    level = sum(rgb) / 765
    if max(rgb) - min(rgb) > 16 or level == 0:
        return text
    light = (243, 230, 210) if text.startswith("#") else (255, 217, 160)
    r, g, b = (round(c * level ** k) for c, k in zip(light, (1, 1.12, 1.3)))
    return f"#{r:02x}{g:02x}{b:02x}" if text.startswith("#") else f"rgba({r}, {g}, {b}"


def tint(source: Path):
    for path in {p for pattern in TINTED for p in source.glob(pattern)} - {source / "src/styles/jarvis.css"}:
        text = re.sub(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b(?! 0 0)|rgba\((\d+), ?(\d+), ?(\d+)", warm, path.read_text(encoding="utf-8"))
        text = re.sub(r"border-radius: (\d+)px", lambda m: f"border-radius: {min(int(m[1]), 10)}px", text)
        path.write_text(text, encoding="utf-8", newline="\n")


def run(folder: Path, *command: str):
    program = shutil.which(command[0])
    if not program:
        sys.exit(f"{command[0]} is missing.")
    subprocess.run([program, *command[1:]], cwd=folder, check=True)


def main():
    with tempfile.TemporaryDirectory() as temp:
        with urllib.request.urlopen(SOURCE, timeout=60) as res:
            tarfile.open(fileobj=io.BytesIO(res.read())).extractall(temp, filter="data")
        source = Path(temp) / f"infiniti-{COMMIT}"
        for path in [*source.glob("src/**/*.js"), source / "index.html"]:
            text = path.read_text(encoding="utf-8")
            path.write_text(text.replace("INFINITI", "JARVIS").replace("Infiniti", "Jarvis"), encoding="utf-8", newline="\n")
        run(source, "git", "apply", "--ignore-whitespace", str(HERE / "world.patch"))
        (source / "src" / "jarvis").mkdir()
        for name, folder in REPLACED.items():
            shutil.copy(HERE / name, source / "src" / folder / name)
        tint(source)
        run(source, "npm", "ci", "--no-audit", "--no-fund", "--ignore-scripts")
        run(source, "npx", "vite", "build")
        font = source / "node_modules/@fontsource/cormorant-garamond/files/cormorant-garamond-latin-500-normal.woff2"
        shutil.copy(font, source / "dist" / "title.woff2")  # ui/index.html uses it too
        target = openjarvis_home() / "world"
        shutil.rmtree(target, ignore_errors=True)
        shutil.copytree(source / "dist", target)
    print(f"Ready: {target}")


if __name__ == "__main__":
    main()
