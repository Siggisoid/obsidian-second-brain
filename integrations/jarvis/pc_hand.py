# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Moves the Windows mouse for the hand control in ui/hands.worker.js."""

import os
import threading

MOVE, LEFT_DOWN, LEFT_UP, RIGHT_DOWN, RIGHT_UP, WHEEL, ABSOLUTE = 1, 2, 4, 8, 16, 0x800, 0x8000
# The window reports every camera frame. Silence for this long means it is gone.
HOLD_SECONDS = 2

lock = threading.Lock()
let_go: threading.Timer | None = None  # runs out while the button is held


def mouse(flags: int, x: int = 0, y: int = 0, data: int = 0) -> None:
    import ctypes

    # The wheel amount is signed, the parameter is not.
    ctypes.windll.user32.mouse_event(flags, x, y, data & 0xFFFFFFFF, 0)


def release() -> None:
    global let_go
    with lock:
        if let_go:
            let_go.cancel()
            let_go = None
            mouse(LEFT_UP)


def hold() -> None:
    global let_go
    with lock:
        if let_go:
            let_go.cancel()
        else:
            mouse(LEFT_DOWN)
        let_go = threading.Timer(HOLD_SECONDS, release)
        let_go.daemon = True
        let_go.start()


def place(share: float) -> int:
    """A 0..1 share of the main screen in the 0..65535 Windows counts in."""
    return round(min(1.0, max(0.0, float(share))) * 65535)


def steer(events: list) -> None:
    for kind, *values in events:
        if kind == "move":
            x, y = values
            mouse(MOVE | ABSOLUTE, place(x), place(y))
            if let_go:
                hold()
        elif kind == "down":
            hold()
        elif kind == "up":
            release()
        elif kind == "right":
            mouse(RIGHT_DOWN)
            mouse(RIGHT_UP)
        elif kind == "scroll":
            mouse(WHEEL, data=max(-1200, min(1200, int(values[0]))))
        else:
            raise ValueError(kind)


def available() -> bool:
    return os.name == "nt"
