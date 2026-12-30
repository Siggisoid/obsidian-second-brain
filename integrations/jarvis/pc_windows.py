# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Windows, keys, clicks and media keys on Windows, for pc_actions.py.

Clicks and keys go to the window the user worked in last, never to Jarvis' own."""

import json
import re
import subprocess
import time

OWN_TITLES = {"Jarvis", "Program Manager"}
KEYS = {
    "ctrl": 0x11, "strg": 0x11, "shift": 0x10, "umschalt": 0x10, "alt": 0x12, "win": 0x5B, "windows": 0x5B,
    "enter": 0x0D, "return": 0x0D, "tab": 0x09, "esc": 0x1B, "escape": 0x1B, "space": 0x20, "leertaste": 0x20,
    "backspace": 0x08, "delete": 0x2E, "del": 0x2E, "entf": 0x2E, "insert": 0x2D, "home": 0x24, "pos1": 0x24,
    "end": 0x23, "ende": 0x23, "pageup": 0x21, "pagedown": 0x22, "left": 0x25, "up": 0x26, "right": 0x27,
    "down": 0x28, "printscreen": 0x2C, **{f"f{n}": 0x6F + n for n in range(1, 13)},
}
MEDIA = {"mute": 0xAD, "volume_down": 0xAE, "volume_up": 0xAF, "next": 0xB0, "previous": 0xB1, "play_pause": 0xB3}
EXTENDED = {0x5B, 0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28, *MEDIA.values()}
KEY_UP, UNICODE = 2, 4

# Lists what the front window shows, through the accessibility tree that every
# Windows program offers to screen readers. Physical pixels, like the mouse uses.
LOOK = """
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -Name Dpi -Namespace Jarvis -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr c);'
[void][Jarvis.Dpi]::SetProcessDpiAwarenessContext([IntPtr](-4))
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [Windows.Automation.AutomationElement]
$cache = New-Object Windows.Automation.CacheRequest
foreach ($p in $A::NameProperty, $A::ControlTypeProperty, $A::BoundingRectangleProperty, $A::IsEnabledProperty) { $cache.Add($p) }
$seen = New-Object Windows.Automation.PropertyCondition $A::IsOffscreenProperty, $false
$scope = $cache.Activate()
$found = $A::FromHandle([IntPtr]HANDLE).FindAll([Windows.Automation.TreeScope]::Descendants, $seen)
$scope.Dispose()
$items = foreach ($e in $found) {
  $r = $e.Cached.BoundingRectangle
  if ($e.Cached.Name -and $e.Cached.IsEnabled -and -not $r.IsEmpty -and $r.Width -gt 0) {
    @{ name = $e.Cached.Name; type = $e.Cached.ControlType.ProgrammaticName -replace '^ControlType[.]'; x = [int]($r.X + $r.Width / 2); y = [int]($r.Y + $r.Height / 2) }
  }
}
ConvertTo-Json @($items) -Compress
"""
CLICKABLE = {"Button", "Hyperlink", "MenuItem", "TabItem", "ListItem", "CheckBox", "RadioButton", "TreeItem",
             "Edit", "ComboBox", "SplitButton", "DataItem"}


def user32():
    import ctypes

    return ctypes.WinDLL("user32")


def program(handle: int) -> str:
    """The path of the program a window belongs to, empty when Windows does not tell."""
    import ctypes
    from ctypes import wintypes

    kernel, process, size = ctypes.WinDLL("kernel32"), wintypes.DWORD(), wintypes.DWORD(1024)
    kernel.OpenProcess.restype = wintypes.HANDLE
    user32().GetWindowThreadProcessId(wintypes.HWND(handle), ctypes.byref(process))
    opened, path = kernel.OpenProcess(0x1000, False, process), ctypes.create_unicode_buffer(1024)
    if not opened:
        return ""
    kernel.QueryFullProcessImageNameW(wintypes.HANDLE(opened), 0, path, ctypes.byref(size))
    kernel.CloseHandle(wintypes.HANDLE(opened))
    return path.value


def browser(name: str) -> str:
    """The program of an installed browser: "firefox", "chrome", "edge", "opera gx"."""
    import winreg

    found = {}
    for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        try:
            with winreg.OpenKey(root, r"SOFTWARE\Clients\StartMenuInternet") as all_of_them:
                for i in range(winreg.QueryInfoKey(all_of_them)[0]):
                    key = winreg.EnumKey(all_of_them, i)
                    label = winreg.QueryValue(all_of_them, key) or key
                    command = winreg.QueryValue(all_of_them, key + r"\shell\open\command")
                    found[label.casefold()] = command.strip('"')
        except OSError:
            continue
    hits = sorted((label for label in found if name.casefold() in label), key=len)
    if not hits:
        raise ValueError(f"The browser {name} is not installed. There is: {', '.join(found)}. Or leave the browser out.")
    return found[hits[0]]


def load() -> dict:
    """How busy this computer is, in percent: processor since the last call, memory, graphics card."""
    import ctypes

    class Memory(ctypes.Structure):
        _fields_ = [("size", ctypes.c_ulong), ("percent", ctypes.c_ulong), ("rest", ctypes.c_ulonglong * 7)]

    kernel, memory, times = ctypes.WinDLL("kernel32"), Memory(ctypes.sizeof(Memory)), [ctypes.c_ulonglong() for _ in range(3)]
    kernel.GlobalMemoryStatusEx(ctypes.byref(memory))
    kernel.GetSystemTimes(*[ctypes.byref(t) for t in times])
    idle, total = times[0].value, times[1].value + times[2].value  # "kernel" time includes idle time
    before, load.before = getattr(load, "before", (idle, total - 1)), (idle, total)
    cpu = 100 - 100 * (idle - before[0]) / max(total - before[1], 1)
    card = subprocess.run(["nvidia-smi", "--query-gpu=utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
                          capture_output=True, text=True, stdin=subprocess.DEVNULL, creationflags=0x08000000, timeout=5)
    gpu = card.stdout.strip().splitlines()[0].split(", ") if card.returncode == 0 and card.stdout.strip() else []
    return {"cpu": round(min(100, max(0, cpu))), "ram": memory.percent,
            **({"gpu": int(gpu[0]), "vram": round(100 * int(gpu[1]) / int(gpu[2]))} if len(gpu) == 3 else {})}


def windows() -> list[dict]:
    """The user's open windows, the frontmost first."""
    import ctypes
    from ctypes import wintypes

    api, found = user32(), []

    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    def visit(handle, _):
        title, kind, hidden = ctypes.create_unicode_buffer(512), ctypes.create_unicode_buffer(256), ctypes.c_int(0)
        api.GetWindowTextW(wintypes.HWND(handle), title, 512)
        api.GetClassNameW(wintypes.HWND(handle), kind, 256)
        # Store apps in the background are "visible" but cloaked.
        ctypes.windll.dwmapi.DwmGetWindowAttribute(wintypes.HWND(handle), 14, ctypes.byref(hidden), 4)
        tool = api.GetWindowLongW(wintypes.HWND(handle), -20) & 0x80
        if api.IsWindowVisible(wintypes.HWND(handle)) and title.value and not hidden.value and not tool:
            if title.value not in OWN_TITLES and not title.value.startswith("Jarvis -"):  # nor in a browser tab
                found.append({"handle": handle, "title": title.value, "class": kind.value, "program": program(handle)})
        return True

    api.EnumWindows(visit, 0)
    return found


def find_window(name: str, among: list[dict]) -> dict:
    wanted = name.casefold()
    hits = [w for w in among if wanted in w["title"].casefold()]
    if not hits:
        raise ValueError(f"No open window is called {name}. Open: " + "; ".join(w["title"] for w in among))
    return hits[0]


def focus(handle: int) -> None:
    from ctypes import wintypes

    api, window = user32(), wintypes.HWND(handle)
    api.GetForegroundWindow.restype = wintypes.HWND
    if api.IsIconic(window):
        api.ShowWindow(window, 9)
    if api.GetForegroundWindow() != handle:
        press([0x12])  # Windows lets a program change the front window only right after a key
        api.SetForegroundWindow(window)
        time.sleep(0.25)
    if api.GetForegroundWindow() != handle:
        raise RuntimeError("Windows did not bring that window to the front. Nothing was typed or clicked.")


def send(events: list[tuple[int, int, int]]) -> None:
    """Key events as (virtual key, scan code, flags)."""
    import ctypes
    from ctypes import wintypes

    class Key(ctypes.Structure):
        _fields_ = [("vk", wintypes.WORD), ("scan", wintypes.WORD), ("flags", wintypes.DWORD),
                    ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]

    class Input(ctypes.Structure):  # padded to the size of the mouse variant
        _fields_ = [("type", wintypes.DWORD), ("key", Key), ("pad", ctypes.c_byte * 8)]

    batch = (Input * len(events))(*[Input(1, Key(vk, scan, flags, 0, 0)) for vk, scan, flags in events])
    if user32().SendInput(len(events), batch, ctypes.sizeof(Input)) != len(events):
        raise RuntimeError("Windows refused the keys.")


def press(keys: list[int]) -> None:
    def event(key, up):
        return key, 0, (1 if key in EXTENDED else 0) | up

    send([event(k, 0) for k in keys] + [event(k, KEY_UP) for k in reversed(keys)])


def key_codes(combination: str) -> list[int]:
    codes = []
    for part in combination.lower().replace(" ", "").split("+"):
        if part in KEYS:
            codes.append(KEYS[part])
        elif len(part) == 1 and part.isalnum() and part.isascii():
            codes.append(ord(part.upper()))
        else:
            raise ValueError(f"Unknown key {part!r} in {combination!r}. Write it like ctrl+s, alt+tab or enter.")
    return codes


def type_text(text: str) -> None:
    raw = text.replace("\r\n", "\n").encode("utf-16-le")
    for i in range(0, len(raw), 2):
        unit = int.from_bytes(raw[i:i + 2], "little")
        if unit == 10:
            press([KEYS["shift"], KEYS["enter"]])  # a new line, but it sends no message
        else:
            send([(0, unit, UNICODE), (0, unit, UNICODE | KEY_UP)])
        time.sleep(0.004)  # some programs drop letters that come all at once


def media_keys(action: str) -> list[int]:
    """Key presses for a media action; "volume 30" sets the volume to 30 percent."""
    if level := re.fullmatch(r"volume[ _]?(\d{1,3}) ?%?", action.strip().lower()):
        # One press is two percent: all the way down, then up.
        return [MEDIA["volume_down"]] * 50 + [MEDIA["volume_up"]] * (min(100, int(level[1])) // 2)
    name = action.strip().lower().replace(" ", "_")
    if name not in MEDIA:
        raise ValueError(f"Unknown action {action!r}. Use one of: {', '.join(MEDIA)}, or volume 30.")
    return [MEDIA[name]] * (5 if name.startswith("volume") else 1)


def look(handle: int) -> list[dict]:
    done = subprocess.run(
        ["powershell", "-NoProfile", "-Command", LOOK.replace("HANDLE", str(int(handle)))],
        capture_output=True, encoding="utf-8", errors="replace", timeout=60, stdin=subprocess.DEVNULL,
    )
    if done.returncode or not done.stdout.strip():
        raise RuntimeError(f"The window cannot be read: {done.stderr.strip()[:300]}")
    return json.loads(done.stdout)


def pick(name: str, items: list[dict]) -> dict:
    """The element called `name`: exact before beginning before containing, buttons before text."""
    wanted = name.casefold().strip()

    def rank(item):
        label = item["name"].casefold().strip()
        return (label != wanted, not label.startswith(wanted), item["type"] not in CLICKABLE, len(label))

    hits = sorted((i for i in items if wanted in i["name"].casefold()), key=rank)
    if not wanted or not hits:
        names = dict.fromkeys(i["name"][:60] for i in items if i["type"] in CLICKABLE)
        raise ValueError(f"Nothing here is called {name}. There is: " + "; ".join([*names][:60]))
    return hits[0]


def click(x: int, y: int) -> None:
    import ctypes

    api = user32()
    api.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
    api.SetCursorPos(x, y)
    time.sleep(0.05)
    api.mouse_event(2, 0, 0, 0, 0)
    api.mouse_event(4, 0, 0, 0, 0)
