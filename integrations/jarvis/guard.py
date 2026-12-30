# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Runs a script the language model wrote, so that a mistake stays in one folder.

It may write only there, starts no programs, opens no connections and reads nothing else
of the user's files. shortcut: Python's audit hook stops mistakes, not a determined attacker;
move it into a virtual machine if scripts ever come from anywhere but Jarvis' own model.
"""

import os
import sys
import tempfile
from pathlib import Path

NEVER = ("subprocess.", "os.system", "os.exec", "os.posix_spawn", "os.spawn", "os.startfile", "os.kill", "os.fork",
         "socket.connect", "socket.bind", "socket.sendto", "socket.getaddrinfo", "ctypes.dlopen", "winreg.", "webbrowser.")
CHANGES = {"os.remove": 1, "os.rmdir": 1, "os.mkdir": 1, "os.rename": 2, "os.link": 2, "os.symlink": 2, "os.truncate": 1,
           "os.chmod": 1, "os.chown": 1, "os.utime": 1, "shutil.rmtree": 1, "shutil.move": 2}
WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND


def guard(folder):
    """Switch it on for this process. Returns a function that switches it off again."""
    def full(path):
        return os.path.normcase(os.path.realpath(os.fsdecode(path)))

    def inside(path, roots):
        return any(path == root or path.startswith(root.rstrip(os.sep) + os.sep) for root in roots)

    for name in ("ctypes", "numpy", "encodings.idna", "av"):  # these load libraries of their own on first use
        try:
            __import__(name)
        except ImportError:
            pass
    own = [full(folder), full(tempfile.gettempdir())]
    user = [full(Path.home())]
    readable = own + [full(p) for p in {sys.prefix, sys.base_prefix, *sys.path} if p and full(p) not in user]
    state = {"on": True}

    def watch(event, args):
        if not state["on"]:
            return
        if event.startswith(NEVER):
            raise PermissionError(f"Not allowed here: {event}. Work with files in the current folder only.")
        if event in CHANGES:
            touched, writes = args[:CHANGES[event]], True
        elif event == "open":
            path, mode, flags = args
            touched, writes = [path], bool(set(mode or "") & set("wax+") or not mode and (flags or 0) & WRITE_FLAGS)
        elif event in ("os.listdir", "os.scandir"):
            touched, writes = args[:1], False
        else:
            return
        for path in touched:
            if path is None or isinstance(path, int):
                continue
            state["on"] = False  # looking at a path must not ask this function again
            try:
                place = full(path)
            finally:
                state["on"] = True
            if writes and not inside(place, own) and Path(place).name not in ("nul", "null"):
                raise PermissionError(f"Not allowed here: writing {path}. Write into the current folder.")
            if not writes and inside(place, user) and not inside(place, readable):
                raise PermissionError(f"Not allowed here: reading {path}.")

    sys.addaudithook(watch)
    return lambda: state.update(on=False)


if __name__ == "__main__":
    os.chdir(sys.argv[1])
    sys.dont_write_bytecode = True
    code = compile(Path(sys.argv[2]).read_text(encoding="utf-8"), "script.py", "exec")
    sys.path[0] = sys.argv[1]
    guard(sys.argv[1])
    exec(code, {"__name__": "__main__"})
