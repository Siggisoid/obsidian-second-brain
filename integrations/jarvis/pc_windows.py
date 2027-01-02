# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Windows, keys, clicks and media keys on Windows, for pc_actions.py.

Clicks and keys go to the window the user worked in last, never to Jarvis' own."""

import atexit
import contextlib
import json
import os
import re
import shutil
import subprocess
import threading
import time

OWN_TITLES = {"Jarvis", "Program Manager"}
KEYS = {
    "ctrl": 0x11, "strg": 0x11, "shift": 0x10, "umschalt": 0x10, "alt": 0x12, "win": 0x5B, "windows": 0x5B,
    "enter": 0x0D, "return": 0x0D, "tab": 0x09, "esc": 0x1B, "escape": 0x1B, "space": 0x20, "leertaste": 0x20,
    "backspace": 0x08, "delete": 0x2E, "del": 0x2E, "entf": 0x2E, "insert": 0x2D, "home": 0x24, "pos1": 0x24,
    "end": 0x23, "ende": 0x23, "pageup": 0x21, "pagedown": 0x22, "left": 0x25, "up": 0x26, "right": 0x27,
    "down": 0x28, "printscreen": 0x2C, **{f"f{n}": 0x6F + n for n in range(1, 13)}, **{f"numpad{n}": 0x60 + n for n in range(10)},
    "mouseleft": 1, "mouseright": 2,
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
  $kind = $e.Cached.ControlType.ProgrammaticName -replace '^ControlType[.]'
  $text = ''
  if ($kind -in 'Edit', 'Document') { try { if (-not $e.Current.IsPassword) { $text = $e.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(6000) } } catch {} }
  if (($e.Cached.Name -or $text) -and $e.Cached.IsEnabled -and -not $r.IsEmpty -and $r.Width -gt 0) {
    @{ name = $e.Cached.Name; type = $kind; text = $text; x = [int]($r.X + $r.Width / 2); y = [int]($r.Y + $r.Height / 2) }
  }
}
ConvertTo-Json @($items) -Compress
"""
RISKY_LABEL = re.compile(
    r"kauf|bezahl|bestell|send|löschen|entfern|überweis|abonnier|deinstall|format|buy|pay|order|delete|remove|erlauben", re.I)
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


def main_memory() -> tuple[int, int]:
    """How much of it is taken, in percent, and how many bytes are free."""
    import ctypes

    class Memory(ctypes.Structure):
        _fields_ = [("size", ctypes.c_ulong), ("percent", ctypes.c_ulong), ("rest", ctypes.c_ulonglong * 7)]

    memory = Memory(ctypes.sizeof(Memory))
    ctypes.WinDLL("kernel32").GlobalMemoryStatusEx(ctypes.byref(memory))
    return memory.percent, memory.rest[1]


def load() -> dict:
    """How busy this computer is, in percent: processor since the last call, memory, graphics card."""
    import ctypes

    kernel, times = ctypes.WinDLL("kernel32"), [ctypes.c_ulonglong() for _ in range(3)]
    kernel.GetSystemTimes(*[ctypes.byref(t) for t in times])
    idle, total = times[0].value, times[1].value + times[2].value  # "kernel" time includes idle time
    before, load.before = getattr(load, "before", (idle, total - 1)), (idle, total)
    cpu = 100 - 100 * (idle - before[0]) / max(total - before[1], 1)
    card = subprocess.run(["nvidia-smi", "--query-gpu=utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
                          capture_output=True, text=True, stdin=subprocess.DEVNULL, creationflags=0x08000000, timeout=5)
    gpu = card.stdout.strip().splitlines()[0].split(", ") if card.returncode == 0 and card.stdout.strip() else []
    return {"cpu": round(min(100, max(0, cpu))), "ram": main_memory()[0],
            **({"gpu": int(gpu[0]), "vram": round(100 * int(gpu[1]) / int(gpu[2]))} if len(gpu) == 3 else {})}


INFO = """
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$o = Get-CimInstance Win32_OperatingSystem; $c = Get-CimInstance Win32_Processor; $b = Get-CimInstance Win32_BaseBoard; $i = Get-CimInstance Win32_BIOS
$m = @(Get-CimInstance Win32_PhysicalMemory); $slots = (Get-CimInstance Win32_PhysicalMemoryArray | Measure-Object MemoryDevices -Sum).Sum
$one = @{}; Get-Process | ForEach-Object { $one[$_.Id] = $_.CPU }; Start-Sleep -Milliseconds 700
$now = Get-Process | Select-Object Name, WorkingSet64, @{n='busy';e={ if ($one.ContainsKey($_.Id)) { $_.CPU - $one[$_.Id] } else { 0 } }}
"System: $($o.Caption) $($o.Version), computer name $env:COMPUTERNAME, switched on since $($o.LastBootUpTime.ToString('dd.MM.yyyy HH:mm'))"
"Processor: $($c.Name.Trim()), $($c.LoadPercentage) % busy"
"Memory: {0:N0} GB, {1:N1} GB free, {2} of {3} slots used, {4} MHz" -f (($m | Measure-Object Capacity -Sum).Sum / 1GB), ($o.FreePhysicalMemory / 1MB), $m.Count, $slots, $m[0].ConfiguredClockSpeed
"Mainboard: $($b.Manufacturer) $($b.Product), BIOS version $($i.SMBIOSBIOSVersion) from $($i.ReleaseDate.ToString('dd.MM.yyyy'))"
Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | ForEach-Object { "Drive {0} {1:N0} GB free of {2:N0} GB" -f $_.DeviceID, ($_.FreeSpace / 1GB), ($_.Size / 1GB) }
Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway } | ForEach-Object { "Network: $($_.InterfaceAlias) $($_.NetProfile.Name), IP address at home $($_.IPv4Address.IPAddress), router $($_.IPv4DefaultGateway.NextHop)" }
Get-CimInstance Win32_VideoController | Where-Object { $_.CurrentHorizontalResolution } | ForEach-Object { "Screen: $($_.CurrentHorizontalResolution) x $($_.CurrentVerticalResolution), $($_.CurrentRefreshRate) Hz" }
Get-CimInstance Win32_Printer | ForEach-Object { "Printer: $($_.Name)$(if ($_.WorkOffline) { ', offline' })$(if ($_.Default) { ', the default one' })" }
Get-CimInstance Win32_Battery | ForEach-Object { "Battery: $($_.EstimatedChargeRemaining) %" }
"Programs with the most memory: " + (($now | Group-Object Name | ForEach-Object { [pscustomobject]@{ n = $_.Name; s = ($_.Group | Measure-Object WorkingSet64 -Sum).Sum } } | Sort-Object s -Descending | Select-Object -First 10 | ForEach-Object { "$($_.n) {0:N0} MB" -f ($_.s / 1MB) }) -join ', ')
"Busiest programs right now: " + (($now | Group-Object Name | ForEach-Object { [pscustomobject]@{ n = $_.Name; s = ($_.Group | Measure-Object busy -Sum).Sum } } | Where-Object { $_.s -gt 0.05 } | Sort-Object s -Descending | Select-Object -First 5 | ForEach-Object { $_.n }) -join ', ')
"""


def info() -> str:
    """The computer in a dozen lines: parts, temperature, free space, network, what uses it most."""
    done = subprocess.run(["powershell", "-NoProfile", "-Command", INFO], capture_output=True, encoding="utf-8", errors="replace", timeout=25,
                          stdin=subprocess.DEVNULL)
    try:
        card = subprocess.run(["nvidia-smi", "--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,fan.speed", "--format=csv,noheader"],
                              capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=5).stdout.strip().split(", ")
    except OSError:
        card = []
    graphics = "Graphics card: {}, {} degrees Celsius, {} busy, {} of {} memory used, fan {}".format(*card) if len(card) == 6 else ""
    return f"{done.stdout.strip()}\n{graphics}"


def to_recycle_bin(path) -> None:
    import ctypes
    from ctypes import wintypes

    class Operation(ctypes.Structure):
        _fields_ = [("window", wintypes.HWND), ("what", wintypes.UINT), ("source", ctypes.c_void_p), ("to", wintypes.LPCWSTR),
                    ("flags", wintypes.WORD), ("aborted", wintypes.BOOL), ("names", wintypes.LPVOID), ("title", wintypes.LPCWSTR)]

    name = ctypes.create_unicode_buffer(f"{path}\0")  # the list of files ends with two zeros
    # Delete (3), with undo (0x40), and without windows that nobody answers (0x614).
    failed = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(Operation(None, 3, ctypes.addressof(name), None, 0x654, False, None, None)))
    if failed or path.exists():
        raise OSError(f"Windows did not delete {path}, perhaps a program has it open.")


# Looks for the newest thing with this name and puts it back where it was, never over something else.
RESTORE = """[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ErrorActionPreference='Stop'
$hit = @((New-Object -ComObject Shell.Application).NameSpace(10).Items() | Where-Object { $_.Name.IndexOf($env:JARVIS_NAME, [StringComparison]::OrdinalIgnoreCase) -ge 0 } |
  Sort-Object { $_.ExtendedProperty('System.Recycle.DateDeleted') } -Descending)[0]
if (-not $hit) { exit 3 }
$name = $hit.Name; $kind = [IO.Path]::GetExtension($hit.Path); if ($kind -and -not $name.EndsWith($kind)) { $name += $kind }
$to = Join-Path $hit.ExtendedProperty('System.Recycle.DeletedFrom') $name
if (Test-Path -LiteralPath $to) { exit 4 }
Move-Item -LiteralPath $hit.Path -Destination $to; $to"""


def from_recycle_bin(name: str) -> str:
    done = subprocess.run(["powershell", "-NoProfile", "-Command", RESTORE], capture_output=True, encoding="utf-8", errors="replace", timeout=25,
                          env={**os.environ, "JARVIS_NAME": name}, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if done.returncode == 3:
        raise FileNotFoundError(f"Nothing in the recycle bin is called {name}.")
    if done.returncode:
        raise OSError(f"Not restored: {'there is a new file with this name already' if done.returncode == 4 else done.stderr.strip()[:200]}.")
    return done.stdout.strip()


def with_package(package: str, code: str, *args: str) -> str:
    """Run a few lines that need a package from PyPI. Jarvis himself gets by without any."""
    uv = shutil.which("uv")
    if not uv:
        raise RuntimeError("uv is not installed")
    done = subprocess.run([uv, "run", "--no-project", "--with", package, "python", "-c", code, *args], capture_output=True, encoding="utf-8",
                          errors="replace", timeout=60, stdin=subprocess.DEVNULL, env={**os.environ, "PYTHONUTF8": "1"},
                          creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    if done.returncode:
        raise RuntimeError(done.stderr.strip()[-300:])
    return done.stdout.strip()


def app_volume(action: str, app: str) -> str:
    """The volume of one program, as in the volume mixer."""
    return with_package("pycaw==20260927", """
import sys
from pycaw.pycaw import AudioUtilities
action, app = sys.argv[1].lower().replace(" ", "_"), "".join(sys.argv[2].lower().split())
running = [s for s in AudioUtilities.GetAllSessions() if s.Process]
hits = [s for s in running if app in s.Process.name().lower() or s.Process.name().lower().removesuffix(".exe") in app]
if not hits:
    print("Failed: no sound from", sys.argv[2] + ". Making sound:", ", ".join(sorted({s.Process.name() for s in running})) or "nothing")
for s in hits:
    sound = s.SimpleAudioVolume
    if action == "mute":
        sound.SetMute(not sound.GetMute(), None)
        continue
    level = round(sound.GetMasterVolume() * 100)
    level = {"volume_up": level + 20, "volume_down": level - 20}.get(action) if not action[-1].isdigit() else int(action.split("_")[-1])
    if level is None:
        sys.exit("Only volume_up, volume_down, volume 30 and mute work for one program.")
    sound.SetMute(False, None)
    sound.SetMasterVolume(min(100, max(0, level)) / 100, None)
if hits:
    print("Done:", action, *{s.Process.name() for s in hits}, "" if action == "mute" else f"now {min(100, max(0, level))} percent")
""", action, app)


def brightness(action: str) -> str:
    """The light of the screens themselves: most monitors take this over their cable."""
    return with_package("screen-brightness-control==0.27.2", """
import sys
import screen_brightness_control as screens
action = sys.argv[1].lower().replace("_", " ").removeprefix("brightness ").strip()
now = screens.get_brightness()[0]
level = {"up": now + 25, "down": now - 25}.get(action) if not action.isdigit() else int(action)
if level is None:
    sys.exit("Use brightness_up, brightness_down or brightness 40.")
screens.set_brightness(min(100, max(5, level)))
print(f"Done: the screen was at {now} percent, now {min(100, max(5, level))} percent.")
""", action)


SIZES = {"tiny": 20, "small": 30, "medium": 45, "large": 70, "third": 33, "quarter": 50}  # percent of the screen


def spot(where: str, area: tuple[int, int, int, int]) -> tuple[int, int, int, int] | None:
    """A part of the screen in words: "left" is the left half, "top right" the quarter there, "small top right" and "25% bottom left" a window in that corner."""
    words = re.findall(r"[a-z]+|\d+", where.casefold())
    sides, sizes = {"left", "right", "top", "bottom", "middle"} & {*words}, [int(w) if w.isdecimal() else SIZES[w] for w in words if w.isdecimal() or w in SIZES]
    if {*words} - sides - SIZES.keys() - {w for w in words if w.isdecimal()} - {"other", "screen"} or not sides and not sizes:
        return None
    x, y, wide, high = area
    if sizes:
        share = min(100, max(10, sizes[0])) / 100
        w, h = round(wide * share), round(high * min(1, share * 1.15))  # the bar of a browser needs some of it
    elif sides == {"middle"}:
        w, h = wide * 3 // 5, high * 4 // 5
    else:
        w, h = wide // 2 if sides & {"left", "right"} else wide, high // 2 if sides & {"top", "bottom"} else high
    return (x if "left" in sides else x + wide - w if "right" in sides else x + (wide - w) // 2,
            y if "top" in sides else y + high - h if "bottom" in sides else y + (high - h) // 2, w, h)


def is_small(where: str) -> bool:
    return any(int(w) < 60 if w.isdecimal() else w in {"tiny", "small", "medium", "third"} for w in re.findall(r"[a-z]+|\d+", where.casefold()))


def place(chosen: list[dict], where: str) -> None:
    """Put windows in a part of the screen: "side by side", on the "other screen", or anything spot() knows.
    A small one stays above all others, so that a video can run over a game, and the game keeps the keyboard."""
    import ctypes
    from ctypes import wintypes

    api, areas = user32(), []
    api.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))

    class Monitor(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("all", wintypes.RECT), ("free", wintypes.RECT), ("flags", wintypes.DWORD)]

    def area(monitor) -> tuple[int, int, int, int]:
        about = Monitor(ctypes.sizeof(Monitor))
        api.GetMonitorInfoW(wintypes.HMONITOR(monitor), ctypes.byref(about))
        return about.free.left, about.free.top, about.free.right - about.free.left, about.free.bottom - about.free.top

    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)
    def visit(monitor, *_):
        areas.append(area(monitor))
        return True

    api.EnumDisplayMonitors(None, None, visit, 0)
    api.MonitorFromWindow.restype = wintypes.HMONITOR
    for i, window in enumerate(chosen):
        handle = wintypes.HWND(window["handle"])
        x, y, wide, high = here = area(api.MonitorFromWindow(handle, 2))
        if "other screen" in where:
            if len(areas) < 2:
                raise ValueError("There is only one screen.")
            x, y, wide, high = areas[(areas.index(here) + 1) % len(areas)]
            if (rest := where.replace("other screen", "").strip()) and not (found := spot(rest, (x, y, wide, high))):
                raise ValueError(f"No such place: {where}")
            elif rest:
                x, y, wide, high = found
        elif where == "side by side":
            x, wide = x + i * (wide // len(chosen)), wide // len(chosen)
        elif found := spot(where, here):
            x, y, wide, high = found
        else:
            raise ValueError(f"No such place: {where}")
        stays_above = is_small(where)
        api.ShowWindow(handle, 4 if stays_above else 9)  # 4: without taking the keyboard
        # Windows 10 and 11 draw an invisible frame of about 7 pixels on three sides.
        api.SetWindowPos(handle, wintypes.HWND(-1 if stays_above else -2), x - 7, y, wide + 14, high + 7, 0x0050 if stays_above else 0x0040)
        if stays_above:
            continue
        if where == "other screen":
            api.ShowWindow(handle, 3)
        focus(window["handle"])


def no_longer_above(handle: int) -> None:
    from ctypes import wintypes

    user32().SetWindowPos(wintypes.HWND(handle), wintypes.HWND(-2), 0, 0, 0, 0, 0x0013)


def hung() -> list[str]:
    """Programs that do not answer any more."""
    return [w["title"].rsplit(" - ", 1)[-1][:40] for w in windows() if user32().IsHungAppWindow(w["handle"])]


def idle_seconds() -> float:
    """How long nobody has touched mouse or keyboard."""
    import ctypes
    from ctypes import wintypes

    class Last(ctypes.Structure):
        _fields_ = [("size", wintypes.UINT), ("time", wintypes.DWORD)]

    last = Last(ctypes.sizeof(Last))
    user32().GetLastInputInfo(ctypes.byref(last))
    return (ctypes.windll.kernel32.GetTickCount() - last.time) % 2 ** 32 / 1000


def is_full_screen(handle: int) -> bool:
    """A game or a film: the window covers even the taskbar."""
    import ctypes
    from ctypes import wintypes

    box = wintypes.RECT()
    user32().SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
    user32().GetWindowRect(ctypes.c_void_p(handle), ctypes.byref(box))
    left, top, wide, high = free_area(handle, whole=True)
    return box.left <= left and box.top <= top and box.right >= left + wide and box.bottom >= top + high


def class_of(handle: int) -> str:
    import ctypes

    name = ctypes.create_unicode_buffer(256)
    user32().GetClassNameW(ctypes.c_void_p(handle), name, 256)
    return name.value


def front_window() -> int:
    import ctypes

    api = user32()
    api.GetForegroundWindow.restype = ctypes.c_void_p
    return api.GetForegroundWindow() or 0


def owner(handle: int) -> int:
    """The number of the process a window belongs to."""
    import ctypes
    from ctypes import wintypes

    process = wintypes.DWORD()
    user32().GetWindowThreadProcessId(ctypes.c_void_p(handle), ctypes.byref(process))
    return process.value


def own_window() -> int:
    """Jarvis' own window, 0 if it is closed. The black window with his name is another kind."""
    return search_windows(lambda handle, title: title == "Jarvis" and class_of(handle).startswith("Chrome_WidgetWin"))


def search_windows(fits) -> int:
    import ctypes
    from ctypes import wintypes

    api, found = user32(), []

    @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
    def visit(handle, _):
        title = ctypes.create_unicode_buffer(256)
        api.GetWindowTextW(wintypes.HWND(handle), title, 256)
        if api.IsWindowVisible(wintypes.HWND(handle)) and fits(handle, title.value):
            found.append(handle)
        return not found

    api.EnumWindows(visit, 0)
    return found[0] if found else 0


def free_area(handle: int, whole: bool = False) -> tuple[int, int, int, int]:
    """The screen a window is on without the taskbar, or the whole of it: left, top, width, height."""
    import ctypes
    from ctypes import wintypes

    class Monitor(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("all", wintypes.RECT), ("free", wintypes.RECT), ("flags", wintypes.DWORD)]

    api, about = user32(), Monitor(ctypes.sizeof(Monitor))
    api.MonitorFromWindow.restype = ctypes.c_void_p
    api.GetMonitorInfoW(ctypes.c_void_p(api.MonitorFromWindow(ctypes.c_void_p(handle), 2)), ctypes.byref(about))
    box = about.all if whole else about.free
    return box.left, box.top, box.right - box.left, box.bottom - box.top


def toast(title: str, text: str) -> None:
    """A message in the corner of the screen."""
    script = """[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] > $null
$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$t=$x.GetElementsByTagName('text'); $t.Item(0).AppendChild($x.CreateTextNode($env:JARVIS_TITLE)) > $null; $t.Item(1).AppendChild($x.CreateTextNode($env:JARVIS_TEXT)) > $null
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($x))"""
    subprocess.Popen(["powershell", "-NoProfile", "-Command", script], env={**os.environ, "JARVIS_TITLE": title, "JARVIS_TEXT": text},
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=0x08000000)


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
    wanted = name.casefold().strip()
    # By its title or its program: Spotify's title is the song, a browser's the page.
    hits = [w for w in among if wanted in w["title"].casefold()] or [
        w for w in among if (stem := w["program"].replace("\\", "/").rsplit("/", 1)[-1].casefold().removesuffix(".exe"))
        and ("".join(wanted.split()) in stem or stem in wanted.split())]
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


def press(keys: list[int], seconds: float = 0) -> None:
    """seconds: how long they stay down, for games."""
    def event(key, up):
        return key, 0, (1 if key in EXTENDED else 0) | up

    if not seconds and not MOUSE.keys() & set(keys):
        return send([event(k, 0) for k in keys] + [event(k, KEY_UP) for k in reversed(keys)])  # as fast as it goes: no game sees that
    try:
        move(keys)
        time.sleep(seconds or 0.05)
    finally:
        move(keys[::-1], up=True)


MOUSE = {1: (2, 4), 2: (8, 16)}  # the buttons: down, up


def move(keys: list[int], up: bool = False) -> None:
    """Keys go down or come up by their place on the keyboard: many games read only that."""
    if not keys:
        return
    api = user32()
    for key in keys:
        if key in MOUSE:
            api.mouse_event(MOUSE[key][up], 0, 0, 0, 0)
        else:
            place = api.MapVirtualKeyW(key, 0)
            send([(0 if place else key, place, (8 if place else 0) | (1 if key in EXTENDED else 0) | (KEY_UP if up else 0))])


class Grip:
    """Keys that stay down while other things go on. They come up by themselves when their time is over or another window comes to the front."""

    def __init__(self):
        self.keys, self.handle, self.since = {}, 0, 0.0  # a key and when it comes up
        self.lock, self.is_watched = threading.Lock(), False

    def hold(self, keys: dict[int, float], handle: int) -> None:
        """keys: how many seconds each one stays down. What is not named comes up."""
        with self.lock:
            now, before, self.handle = time.monotonic(), self.keys, handle
            self.keys = {key: now + seconds for key, seconds in keys.items()}
            move([k for k in before if k not in keys], up=True)
            if new := [k for k in keys if k not in before]:
                self.since = now
                move(new)
            if keys and not self.is_watched:
                self.is_watched = True
                threading.Thread(target=self.watch, daemon=True).start()

    def release(self) -> bool:
        with self.lock:
            held, self.keys = [*self.keys], {}
            move(held, up=True)
        return bool(held)

    def watch(self) -> None:
        while True:
            time.sleep(0.02)
            with self.lock:
                now, is_away = time.monotonic(), front_window() != self.handle
                if over := [k for k, until in self.keys.items() if is_away or now > until]:
                    self.keys = {k: until for k, until in self.keys.items() if k not in over}
                    move(over, up=True)
                if not self.keys:
                    self.is_watched = False
                    return
                last = [*self.keys][-1]
                if now - self.since > 0.5 and last not in MOUSE:
                    self.since = now - 0.46
                    move([last])  # a keyboard repeats the last key, and some programs wait for that


grip = Grip()
atexit.register(grip.release)


def key_codes(combination: str) -> list[int]:
    codes = []
    for part in combination.lower().replace(" ", "").split("+"):
        if part in {"<", ">"}:  # shortcut: the place of these keys on a German keyboard, look it up when others need it
            codes += [0x10, 0xE2] if part == ">" else [0xE2]
        elif part in KEYS:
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


aside = contextlib.nullcontext  # start.py: with aside() the ball is out of the way, on no screenshot and under no click


def click(x: int, y: int, kind: str = "click") -> None:
    with aside():
        click_there(x, y, kind)


def click_there(x: int, y: int, kind: str) -> None:
    import ctypes

    api = user32()
    api.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
    api.SetCursorPos(x, y)
    time.sleep(0.05)
    down, up = (8, 16) if kind == "right_click" else (2, 4)
    for _ in range(2 if kind == "double_click" else 1):
        api.mouse_event(down, 0, 0, 0, 0)
        time.sleep(0.05)  # a game looks at the mouse once in every picture, what is shorter never happened
        api.mouse_event(up, 0, 0, 0, 0)
        time.sleep(0.03)


def drag(start: tuple[int, int], end: tuple[int, int]) -> None:
    """Take something with the mouse, pull it over and let go."""
    import ctypes

    api = user32()
    with aside():
        api.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
        api.SetCursorPos(*start)
        time.sleep(0.05)
        api.mouse_event(2, 0, 0, 0, 0)
        try:
            for i in range(1, 13):
                time.sleep(0.02)
                api.SetCursorPos(*(round(a + (b - a) * i / 12) for a, b in zip(start, end, strict=True)))
            time.sleep(0.05)
        finally:
            api.mouse_event(4, 0, 0, 0, 0)


def cursor() -> tuple[int, int]:
    import ctypes
    from ctypes import wintypes

    at, api = wintypes.POINT(), user32()
    api.SetThreadDpiAwarenessContext(ctypes.c_void_p(-4))
    api.GetCursorPos(ctypes.byref(at))
    return at.x, at.y


def cursor_is_shown() -> bool:
    """A game that turns the view with the mouse hides it, and puts it back to the middle by itself."""
    import ctypes
    from ctypes import wintypes

    class Cursor(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("flags", wintypes.DWORD), ("handle", ctypes.c_void_p), ("at", wintypes.POINT)]

    found = Cursor(size=ctypes.sizeof(Cursor))
    user32().GetCursorInfo(ctypes.byref(found))
    return bool(found.flags & 1)


def scroll(notches: int) -> None:
    user32().mouse_event(0x800, 0, 0, notches * 120, 0)


def screen(handle: int, wide: int = 1280, out_of_the_way=None) -> tuple[bytes, int, int, tuple[int, int, int, int]]:
    """The screen a window is on: its pixels in red, green and blue, width and height of that picture, and where the screen lies.
    out_of_the_way: instead of aside, for pictures in quick succession, or the ball would flicker."""
    import ctypes
    from ctypes import wintypes

    class Monitor(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("all", wintypes.RECT), ("work", wintypes.RECT), ("flags", wintypes.DWORD)]

    class Bitmap(ctypes.Structure):
        _fields_ = [("size", wintypes.DWORD), ("width", wintypes.LONG), ("height", wintypes.LONG), ("planes", wintypes.WORD), ("bits", wintypes.WORD), ("rest", wintypes.DWORD * 6)]

    api, gdi, pointer = user32(), ctypes.WinDLL("gdi32"), ctypes.c_void_p
    api.SetThreadDpiAwarenessContext(pointer(-4))
    api.MonitorFromWindow.restype = api.GetDC.restype = gdi.CreateCompatibleDC.restype = gdi.CreateCompatibleBitmap.restype = gdi.SelectObject.restype = pointer
    monitor = Monitor(size=ctypes.sizeof(Monitor))
    api.GetMonitorInfoW(pointer(api.MonitorFromWindow(wintypes.HWND(handle), 2)), ctypes.byref(monitor))
    left, top, width, height = monitor.all.left, monitor.all.top, monitor.all.right - monitor.all.left, monitor.all.bottom - monitor.all.top
    w = min(wide, width) // 4 * 4
    h = height * w // width
    source = pointer(api.GetDC(None))
    canvas = pointer(gdi.CreateCompatibleDC(source))
    picture = pointer(gdi.CreateCompatibleBitmap(source, w, h))
    old = pointer(gdi.SelectObject(canvas, picture))
    try:
        gdi.SetStretchBltMode(canvas, 4)  # smooth, or small letters fall apart
        with (out_of_the_way or aside)():
            is_copied = gdi.StretchBlt(canvas, 0, 0, w, h, source, left, top, width, height, 0x40CC0020)
        gdi.SelectObject(canvas, old)
        data = ctypes.create_string_buffer(w * h * 4)
        if not is_copied or not gdi.GetDIBits(canvas, picture, 0, h, data, ctypes.byref(Bitmap(40, w, -h, 1, 32)), 0):
            raise OSError("Windows did not give the picture of the screen.")
    finally:
        gdi.DeleteObject(picture)
        gdi.DeleteDC(canvas)
        api.ReleaseDC(None, source)
    pixels = bytearray(w * h * 3)
    pixels[0::3], pixels[1::3], pixels[2::3] = data.raw[2::4], data.raw[1::4], data.raw[0::4]
    return bytes(pixels), w, h, (left, top, width, height)
