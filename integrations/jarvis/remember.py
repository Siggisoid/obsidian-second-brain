"""Keeps everything word for word in the vault, under raw/: every talk with Jarvis (raw/Jarvis), every talk with
Claude Code on this computer (raw/sessions) and every line of code in the chosen folders (raw/Code).

The notes stay what they are, a summary. This is what they were made from. What he hears but nobody said to
him is not kept: those are other people's words. Keys and tokens are blanked out.
"""

import json
import math
import os
import re
import sys
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import session_archive  # noqa: E402

KINDS = set(".py .js .mjs .ts .tsx .jsx .html .css .cpp .cc .c .h .hpp .cs .java .kt .gd .lua .rs .go .swift .php .rb .sql .hlsl .usf .ush .glsl "
            ".sh .bat .ps1 .ini .toml .yml .yaml .md".split())
SKIP = {"node_modules", "__pycache__", "intermediate", "saved", "binaries", "deriveddatacache", "build", "dist", "venv", "env", "content", "library", "paket"}
PART = 100_000  # characters; the search reads the first 200,000 bytes of a note
MESSAGE = re.compile(r"^\*\*(User|Agent|Jarvis)\*\* \(([^)\n]*)\)(?: \(continued\))?\n", re.M)
writing = threading.Lock()


def head(kind: str, day: str, title: str, what: str, more: str = "") -> str:
    return (f"---\ntype: source\ndate: {day}\ntags: [source, {kind}]\nsource_type: {kind}\n{more}ai-first: true\n---\n\n# {title}\n\n"
            f"## For future agent\n\n{what}\n\n")


def talk(vault: Path, channel: str, said: str, answer: str) -> None:
    now = datetime.now()
    note = vault / "raw" / "Jarvis" / f"{now:%Y-%m-%d} Jarvis.md"
    said, answer = session_archive.redact(said)[0], session_archive.redact(answer)[0]
    with writing:
        note.parent.mkdir(parents=True, exist_ok=True)
        with note.open("a", encoding="utf-8") as file:
            if not file.tell():
                file.write(head("talk", f"{now:%Y-%m-%d}", f"Everything said to Jarvis on {now:%Y-%m-%d}",
                                "The talk of the user with Jarvis, word for word. What Jarvis says can be wrong; what the user says counts."))
            file.write(f"**User** ({now:%Y-%m-%d %H:%M}, {channel})\n\n{said}\n\n**Jarvis** ({now:%Y-%m-%d %H:%M}, {channel})\n\n{answer}\n\n")


def code_note(file: Path, folder: Path, home: Path) -> None:
    changed = file.stat().st_mtime
    where = file.relative_to(folder)
    target = home / folder.name / where.parent / f"{where.name}.md"
    if target.is_file() and abs(target.stat().st_mtime - changed) < 2:
        return
    text = file.read_text(encoding="utf-8", errors="replace")
    for label, secret in session_archive._SECRETS:
        if label not in {"env-secret", "config-secret"} or file.suffix.lower() in {".ini", ".toml", ".yml", ".yaml"}:  # in code they hit password = ask()
            text = secret.sub(f"[REDACTED:{label}]", text)
    parts, lines = [""], text.splitlines(keepends=True)
    for line in lines:
        if len(parts[-1]) + len(line) > PART and parts[-1]:
            parts.append("")
        parts[-1] += line
    fence = "`" * max(3, 1 + max(map(len, re.findall(r"`+", text)), default=0))
    target.parent.mkdir(parents=True, exist_ok=True)
    first = 1
    for i, part in enumerate(parts):
        name = target if not i else target.with_name(f"{where.name} part {i + 1}.md")
        count = len(part.splitlines())
        name.write_text(head("code", f"{datetime.fromtimestamp(changed):%Y-%m-%d}", where.as_posix() + (f" (part {i + 1} of {len(parts)})" if len(parts) > 1 else ""),
                             f"A copy of the file, lines {first} to {first + count - 1}. The file itself counts, change that one.", f"source_path: {json.dumps(str(file))}\n")
                        + f"{fence}{file.suffix[1:]}\n{part.rstrip()}\n{fence}\n", encoding="utf-8")
        os.utime(name, (changed, changed))
        first += count


def files_in(folder: Path):
    for here, folders, names in os.walk(folder):
        folders[:] = [f for f in folders if f.lower() not in SKIP and not f.startswith(".")]
        yield from (Path(here) / name for name in names if Path(name).suffix.lower() in KINDS)


def sync(vault: Path, folders: list[Path]) -> None:
    """Whatever is new since the last time. A file that is gone stays in the memory."""
    projects, sessions = session_archive.claude_projects_dir().resolve(), vault / session_archive.SESSIONS_DIR
    if os.name == "nt":
        projects = Path(f"\\\\?\\{projects}")  # these names get longer than Windows allows otherwise
    for transcript in projects.glob("*/*.jsonl"):
        try:
            old = session_archive.existing_parts(sessions, transcript.stem) if sessions.is_dir() else []
            if not old or min(p.stat().st_mtime for p in old) < transcript.stat().st_mtime:
                session_archive.archive(transcript, vault)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            print(f"Not remembered: {transcript.name} ({type(exc).__name__})")
    for folder in folders:
        for file in files_in(folder) if vault != folder and folder not in vault.parents else ():
            try:
                code_note(file, folder, vault / "raw" / "Code")
            except (OSError, ValueError) as exc:
                print(f"Not remembered: {file} ({type(exc).__name__})")


seen: dict[str, tuple[int, list[dict], list[tuple[str, str, str]]]] = {}  # note: its state, its points, their words


def everything(vault: Path):
    for note in sorted((vault / "raw").rglob("*.md")):
        try:
            stamp, path = note.stat().st_mtime_ns, note.relative_to(vault).as_posix()
            if seen.get(path, (0,))[0] != stamp:
                seen[path] = stamp, *points(path, note.read_text(encoding="utf-8", errors="replace"))
        except OSError:
            continue
        yield seen[path][1:]


def nodes(vault: Path) -> tuple[list[dict], list[dict]]:
    """Every single message as a point of its own, linked to the next one, and every file of code."""
    out, edges = [], []
    for found, _ in everything(vault):
        out += found
        edges += [{"from": a["path"], "to": b["path"]} for a, b in zip(found, found[1:], strict=False)]
    return out, edges


DAYS = {"heute": 0, "gestern": 1, "vorgestern": 2}


def find(vault: Path, words: set[str], question: str, limit: int = 5) -> list[tuple[str, str]]:
    """The messages and pieces of code with the rarest of the words, the newest first among equals. Without words: the last ones."""
    days = [f"{datetime.now() - timedelta(DAYS[d]):%Y-%m-%d}" for d in re.findall(r"\w+", question.casefold()) if d in DAYS]
    texts = [t for _, some in everything(vault) for t in some if not days or t[1][:10] in days]
    hits = [(where, when, text, low, {w for w in words if w in low}) for where, when, text in texts for low in (text.casefold(),)]
    worth = {w: math.log(1 + len(hits) / (1 + sum(w in h[4] for h in hits))) for w in words}
    if words:
        hits = [h for h in hits if h[4]]
    else:
        hits = [h for h in hits if "/Code/" not in h[0]]
    hits.sort(key=lambda h: (sum(worth[w] for w in h[4]), h[1]), reverse=True)
    out = []
    for where, when, text, low, has in hits[:limit]:
        at = max(0, low.find(max(has, key=worth.get)) - 120) if has else 0
        out.append((f"{where}, {when}", " ".join(text[at:at + 400].split())))
    return out


def points(path: str, text: str) -> tuple[list[dict], list[tuple[str, str, str]]]:
    parts = path.split("/")
    if parts[1] == "Code":
        day = re.search(r"^date: (\S+)", text, re.M)
        return [{"path": path, "title": parts[-1][:-3], "type": "code", "folder": f"Code {parts[3] if len(parts) > 4 else parts[2]}"}], [(path, day[1] if day else "", text.partition("change that one.")[2])]
    folder = {"sessions": "Claude"}.get(parts[1], parts[1] if len(parts) > 2 else "raw")
    marks = [*MESSAGE.finditer(text)]
    out, texts = [], []
    for n, mark in enumerate(marks):
        words = " ".join(text[mark.end():marks[n + 1].start() if n + 1 < len(marks) else None].split())
        texts.append((f"{path}, {'the user' if mark[1] == 'User' else 'Claude' if mark[1] == 'Agent' else 'Jarvis'}", mark[2], words))
        who = {"User": "Du", "Agent": "Claude"}.get(mark[1], mark[1])
        out.append({"path": f"{path}#{n}", "title": f"{who}: {words[:60]}", "type": "message", "folder": folder})
    return out or [{"path": path, "title": parts[-1][:-3], "type": "source", "folder": folder}], texts


def keep_up(vault: Path, folders) -> None:
    while True:
        time.sleep(60)  # first the voice and the model
        try:
            sync(vault, folders())
        except OSError as exc:
            print(f"Memory: {type(exc).__name__}")
        time.sleep(540)
