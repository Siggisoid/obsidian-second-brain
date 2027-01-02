# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""How others play a game: looks it up on websites and in what is said in YouTube videos. Only the
name of the game and a few words for the order go out. quests.py takes out what helps.

As a program of its own (python guides.py GAME ORDER) it reads the pages, because that needs
packages which Jarvis himself does without.
"""

import html
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

PAGES, VIDEOS, PAGE, VIDEO = 4, 3, 5000, 9000  # how many, and how many letters of each
PACKAGES = ["requests", "python-dotenv", "youtube-transcript-api"]


def find(game: str, order: str = "") -> str:
    """Texts about a game, or about one thing in it. Empty if nothing was found."""
    uv = shutil.which("uv")
    if not uv:
        raise RuntimeError("uv is not installed")
    done = subprocess.run([uv, "run", "--no-project", *(part for package in PACKAGES for part in ("--with", package)), "python", __file__, game, order], capture_output=True, encoding="utf-8",
                          errors="replace", timeout=90, stdin=subprocess.DEVNULL, env={"OBSIDIAN_VAULT_PATH": str(Path(__file__).parent), **os.environ, "PYTHONUTF8": "1"}, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if done.returncode:
        raise RuntimeError(done.stderr.strip()[-300:])
    return "\n\n".join(json.loads(done.stdout.strip().splitlines()[-1]))


def is_about(game: str, text: str) -> bool:
    """Whether a text is about this game: most of the words of its name stand in it."""
    words = [w for w in game.casefold().split() if len(w) > 2 and w not in {"the", "demo", "playtest"}]
    return sum(w in text.casefold() for w in words) >= max(1, round(len(words) * 0.7))


def read_page(url: str) -> str:
    """A web page as text."""
    import requests
    from research.lib.podcast import safe_fetch_url

    for _ in range(5):
        if reason := safe_fetch_url(url):  # after every redirect: nothing on this computer or in the home network
            raise ValueError(reason)
        res = requests.get(url, timeout=20, allow_redirects=False, headers={"User-Agent": "Mozilla/5.0"})
        if not res.is_redirect:
            break
        url = requests.compat.urljoin(url, res.headers["Location"])
    text = re.sub(r"(?is)<(script|style|head|nav|footer|svg).*?</\1>", " ", res.text)
    text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    return re.sub(r"\s*\n\s*", "\n", re.sub(r"[ \t]+", " ", text)).strip()[:12_000]


def gather(game: str, order: str) -> list[str]:
    from concurrent.futures import ThreadPoolExecutor

    sys.path[:0] = [str(Path(__file__).resolve().parents[2] / "scripts")]
    import pc_actions
    from research.lib.sources.duckduckgo import DuckDuckGoSource
    from research.lib.youtube import get_transcript

    name = " ".join(w for w in game.split() if w not in {"demo", "playtest"})

    def quiet(work, *args, otherwise=""):
        try:
            return work(*args) or otherwise
        except Exception as exc:  # one page or video that cannot be read does not matter
            print(f"{type(exc).__name__}: {exc}"[:200], file=sys.stderr)
            return otherwise

    def video(which):
        number, title = pc_actions.found_video(f"{name} game {order or 'gameplay how to play tutorial'}", which)
        said = quiet(get_transcript, number)
        return f"VIDEO {title}: {said[:VIDEO]}" if said and is_about(game, f"{title} {said}") else ""

    def page(hit):
        text = quiet(read_page, hit.url)
        return f"PAGE {hit.title}: {hit.snippet or ''} {text[:PAGE]}" if is_about(game, f"{hit.title} {hit.snippet} {text}") else ""

    with ThreadPoolExecutor(8) as pool:
        videos = [pool.submit(quiet, video, n) for n in range(1, VIDEOS + 1)]
        hits = quiet(DuckDuckGoSource().search, f'"{name}" game {order or "controls keyboard guide how to play"}', PAGES, otherwise=[])
        found = [*pool.map(page, hits[:PAGES]), *(v.result() for v in videos)]
    return [text for text in found if text]


if __name__ == "__main__":
    print(json.dumps(gather(sys.argv[1], sys.argv[2])))
