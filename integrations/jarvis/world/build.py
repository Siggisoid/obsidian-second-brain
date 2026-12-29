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
REPLACED = {"assistant.js": "assistant", "voice.js": "assistant", "tts.js": "assistant", "show.js": "apps",
            "jobs.js": "jarvis", "models.js": "jarvis", "motifs.js": "jarvis"}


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
        run(source, "npm", "ci", "--no-audit", "--no-fund", "--ignore-scripts")
        run(source, "npx", "vite", "build")
        target = openjarvis_home() / "world"
        shutil.rmtree(target, ignore_errors=True)
        shutil.copytree(source / "dist", target)
    print(f"Ready: {target}")


if __name__ == "__main__":
    main()
