# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Start Jarvis: the OpenJarvis server plus the web face in ui/, then open it.

    uv run integrations/jarvis/start.py

Both listen on 127.0.0.1 only. `tailscale serve` can pass the window on to the
user's own phone and tablet, so the window reaches OpenJarvis through this server
(CHAT_PATHS). The face server also
- reads the vault (never writes) to show the memory: /memory is the link graph,
  /note?path=... one note, /recall?q=... the notes that fit a question,
  /tasks the open checkboxes and reminders;
- runs what pc_server.py proposes to do on this computer: harmless things such as
  opening an app at once, everything else only after a yes in the window;
- keeps the reminders;
- moves the mouse for the hand control (/hand), only for the window on this computer.
Ctrl+C stops everything.
"""

import http.server
import io
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import wave
import webbrowser
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

import pc_hand
from pc_actions import (
    describe,
    is_harmless,
    name_target,
    prepare,
    run_action,
    spoken_names,
    stop_tree,
)
from setup_jarvis import HAND_FILES, REPO_ROOT, SERVER_NAME, SERVERS_FILE, openjarvis_home

from commands import understand

sys.path.insert(0, str(REPO_ROOT / "integrations" / "obsidian-mcp-server"))

import link_graph  # noqa: E402
import vault_ops  # noqa: E402

UI_DIR = Path(__file__).resolve().parent / "ui"
API_PORT, UI_PORT, VOICE_PORT = 8000, 5173, 5174
HOSTS = {"127.0.0.1", "localhost"}
LOCAL_ORIGINS = {f"http://127.0.0.1:{UI_PORT}", f"http://localhost:{UI_PORT}"}
ORIGINS = set(LOCAL_ORIGINS)
CHAT_PATHS = {"/v1/info", "/v1/chat/completions", "/v1/speech/transcribe"}
# How long a due reminder is handed out, so that every open device shows it.
REMINDER_SECONDS = 10
OPEN_TASK = re.compile(r"^\s*[-*+] \[ \] +(\S.*)$", re.M)

# Keep the model loaded, and small next to a game.
OLLAMA_SPEED = {"OLLAMA_KEEP_ALIVE": "-1", "OLLAMA_FLASH_ATTENTION": "1", "OLLAMA_NUM_PARALLEL": "1"}

lock = threading.Lock()
waiting: dict[str, dict] = {}  # proposed actions by id


def change_reminders(change):
    """Load, change and save the reminders. They survive a restart."""
    path = openjarvis_home() / "reminders.json"
    with lock:
        items = json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
        kept = change(items)
        if kept != items:
            draft = path.with_suffix(".tmp")
            draft.write_text(json.dumps(kept), encoding="utf-8")
            draft.replace(path)
    return items


def due_reminders() -> list[dict]:
    now = time.time()

    def change(items):
        items = [{**i, "shown": now} if i["due"] <= now and "shown" not in i else i for i in items]
        return [i for i in items if "shown" not in i or now - i["shown"] < REMINDER_SECONDS]

    change_reminders(change)
    return [i for i in change_reminders(lambda items: items) if "shown" in i]


def open_tasks() -> list[dict]:
    vault, tasks = vault_ops.resolve_vault(), []
    for node in link_graph.build_graph(vault)["nodes"]:
        text = (vault / node["path"]).read_text(encoding="utf-8", errors="replace")
        tasks += [{"text": t.strip(), "path": node["path"]} for t in OPEN_TASK.findall(text)]
    return tasks


def tailnet_name() -> str | None:
    """This computer's name in the user's private Tailscale network, if there is one."""
    tailscale = shutil.which("tailscale")
    if not tailscale:
        return None
    try:
        status = subprocess.run(
            [tailscale, "status", "--json"], capture_output=True, encoding="utf-8", timeout=10
        )
        return json.loads(status.stdout)["Self"]["DNSName"].rstrip(".").lower() or None
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        return None


def obey(text: str) -> str | None:
    """Carry out an everyday command at once. None: a matter for the language model."""
    command = understand(text)
    if command is None:
        return None
    tool, args, answer = command
    if tool == "say":
        return answer
    try:
        if tool == "pc_open":
            args, answer = name_target(args["target"], answer)
        result = run_action(**prepare(tool, args))
    except ValueError as exc:
        return str(exc)
    return f"Das hat nicht geklappt. {result[8:160]}" if result.startswith("Failed") else answer


class Face(http.server.SimpleHTTPRequestHandler):
    # The Windows registry can map .js to text/plain, which blocks modules.
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript",
        ".mjs": "text/javascript", ".wasm": "application/wasm",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(UI_DIR), **kwargs)

    def do_GET(self):
        # A foreign site can point its own domain at 127.0.0.1 (DNS rebinding)
        # and would then read the vault, so only our own host names get through.
        if not self.is_private():
            return self.send_error(403)
        url = urlsplit(self.path)
        if url.path in CHAT_PATHS:
            return self.pass_on(None)
        if url.path == "/events":
            due = due_reminders()
            with lock:
                actions = [{"id": key, **describe(**action)} for key, action in waiting.items()]
            return self.send_json({"actions": actions, "reminders": due})
        if url.path == "/tasks":
            reminders = sorted(change_reminders(lambda items: items), key=lambda i: i["due"])
            return self.send_json({"tasks": open_tasks(), "reminders": reminders})
        if url.path == "/memory":
            graph = link_graph.build_graph(vault_ops.resolve_vault())
            return self.send_json({key: graph[key] for key in ("nodes", "edges")})
        if url.path == "/names":
            return self.send_json({"names": spoken_names()})
        query = dict(parse_qsl(url.query))
        if url.path == "/recall":
            return self.send_json({"notes": vault_ops.search(query.get("q", ""), limit=4)})
        if url.path == "/note":
            offset = query.get("offset", "0")
            return self.send_json(vault_ops.read_note(
                query.get("path", ""), offset=int(offset) if offset.isdecimal() else 0
            ))
        if url.path.startswith("/hands/") and url.path[7:] in HAND_FILES:
            self.directory, self.path = str(openjarvis_home() / "hands"), url.path[6:]
        return super().do_GET()

    def do_POST(self):
        # Browsers always name the sending site here. pc_server.py is no browser
        # and sends none; a decision must come from our own window.
        origin = self.headers.get("Origin")
        from_window = self.path in {"/decide", "/command", "/say"} or self.path in CHAT_PATHS
        if self.path == "/hand":
            allowed = LOCAL_ORIGINS  # not from the phone: nobody there sees the screen
        else:
            allowed = ORIGINS if from_window else {None}
        if not self.is_private() or origin not in allowed:
            return self.send_error(403)
        try:
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            if self.path in CHAT_PATHS:
                return self.pass_on(body)
            if self.path == "/say":
                return self.pass_on(body, VOICE_PORT)
            data = json.loads(body)
            if self.path == "/hand":
                if not pc_hand.available():
                    return self.send_error(501, "Hand control needs Windows")
                pc_hand.steer(data)
                return self.send_json({"ok": True})
            if self.path == "/action":
                action = prepare(data["tool"], data["args"])
                if is_harmless(**action):
                    return self.send_json({"result": run_action(**action)})
                with lock:
                    if action not in waiting.values():  # small models like to ask twice
                        waiting[secrets.token_urlsafe(16)] = action
                return self.send_json({"ok": True})
            if self.path == "/command":  # the user's own words, so nothing here asks again
                return self.send_json({"answer": obey(str(data["text"]))})
            if self.path == "/remind":
                item = {"text": str(data["text"]), "due": float(data["due"])}
                change_reminders(lambda items: [*items, item])
                return self.send_json({"ok": True})
            if self.path == "/decide":
                with lock:
                    action = waiting.pop(data["id"], None)
                if action is None:
                    return self.send_json({"error": "already decided"})
                result = run_action(**action) if data["ok"] is True else None
                return self.send_json({"tool": action["tool"], "result": result})
        except (KeyError, TypeError, ValueError) as exc:
            return self.send_error(400, type(exc).__name__)
        return self.send_error(404)

    def is_private(self) -> bool:
        # Tailscale marks what comes in from the public internet ("funnel").
        host = urlsplit(f"//{self.headers.get('Host', '')}").hostname
        return host in HOSTS and "Tailscale-Funnel-Request" not in self.headers

    def pass_on(self, body: bytes | None, port: int | None = None):
        """Hand a request to OpenJarvis or the voice, and the answer back."""
        request = urllib.request.Request(
            f"http://127.0.0.1:{port or API_PORT}{self.path}", body,
            {"Content-Type": self.headers.get("Content-Type", "application/json")},
        )
        direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        try:
            with direct.open(request) as res:
                status, answer = res.status, res.read()
        except urllib.error.HTTPError as exc:
            status, answer = exc.code, exc.read()
        except OSError:
            status, answer = 503, b"{}"  # still starting
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(answer)))
        self.end_headers()
        self.wfile.write(answer)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_json(self, data):
        body = json.dumps(data).encode("utf-8")
        self.send_response(404 if "error" in data else 200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def configured_vault() -> str:
    servers = json.loads((openjarvis_home() / SERVERS_FILE).read_text(encoding="utf-8"))
    return next(s["vault"] for s in servers if s.get("name") == SERVER_NAME)


def start_voice() -> subprocess.Popen | None:
    """Without it the window falls back to the voice of the browser."""
    uv = shutil.which("uv")
    if not uv:
        return None
    # The plain download works in more networks than the default one.
    env = {**os.environ, "HF_HUB_DISABLE_XET": "1", "PYTHONUTF8": "1"}
    script = Path(__file__).resolve().parent / "voice.py"
    return subprocess.Popen(
        [uv, "run", "--no-project", "--with", "supertonic==1.3.1", "python", str(script),
         os.environ.get("JARVIS_VOICE", "M5")], env=env, stdin=subprocess.DEVNULL,
    )


def with_gpu_library(env: dict) -> dict:
    """Lets the speech recognition find the NVIDIA library next to OpenJarvis (nvidia-cublas-cu12)."""
    python = Path(shutil.which("jarvis") or "").resolve().parent.parent
    folder = python / "Lib" / "site-packages" / "nvidia" / "cublas" / "bin"
    return {**env, "PATH": f"{folder}{os.pathsep}{env['PATH']}"} if folder.is_dir() else env


def warm_up() -> None:
    """Load the speech and language models now, not during the first request."""
    direct = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    base = f"http://127.0.0.1:{API_PORT}"
    model = None
    for _ in range(300):
        try:
            with direct.open(f"{base}/v1/info", timeout=5) as res:
                model = json.load(res)["model"]
            break
        except (OSError, ValueError, KeyError):
            time.sleep(1)
    quiet = io.BytesIO()
    with wave.open(quiet, "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(16000)
        file.writeframes(bytes(32000))
    form = b'--x\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\n\r\n' + quiet.getvalue() + b"\r\n--x--\r\n"
    chat = json.dumps({"model": model, "messages": [{"role": "user", "content": "Hallo"}], "max_tokens": 5}).encode()
    for path, body, kind in (("speech/transcribe", form, "multipart/form-data; boundary=x"), ("chat/completions", chat, "application/json")):
        try:
            direct.open(urllib.request.Request(f"{base}/v1/{path}", body, {"Content-Type": kind}), timeout=300).close()
        except OSError:
            pass  # the first real request shows what is wrong


def start_ollama() -> None:
    """OpenJarvis gives up at once when no model server runs."""
    ollama = shutil.which("ollama")
    if not ollama:
        return  # another engine is configured

    def running() -> bool:
        return subprocess.run([ollama, "list"], capture_output=True).returncode == 0

    if running():
        return
    subprocess.Popen(
        [ollama, "serve"], env={**OLLAMA_SPEED, **os.environ}, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        start_new_session=True,
    )
    for _ in range(30):
        if running():
            return
        time.sleep(1)


def open_window(url: str) -> None:
    # A profile of its own, because these switches only count for a fresh browser: Jarvis
    # may speak before the first click, and keeps moving and listening behind other windows.
    switches = [
        f"--app={url}", f'--user-data-dir="{openjarvis_home() / "window"}"', "--no-first-run",
        "--autoplay-policy=no-user-gesture-required", "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding",
    ]
    try:  # Edge is on every Windows, shows Jarvis as an app and can do the hand control
        os.startfile("msedge", arguments=" ".join(switches))
    except (AttributeError, OSError):
        webbrowser.open(url)


def main() -> int:
    jarvis = shutil.which("jarvis")
    if not jarvis:
        sys.exit("OpenJarvis is not installed: see integrations/jarvis/README.md")
    try:
        os.environ["OBSIDIAN_VAULT_PATH"] = configured_vault()
    except (FileNotFoundError, StopIteration, KeyError):
        sys.exit("Run integrations/jarvis/setup_jarvis.py first.")
    try:
        ui = http.server.ThreadingHTTPServer(("127.0.0.1", UI_PORT), Face)
    except OSError as exc:
        sys.exit(f"Port {UI_PORT} is in use ({exc}). Is Jarvis already running?")
    if name := tailnet_name():
        HOSTS.add(name)
        ORIGINS.add(f"https://{name}")
        print(f"Phone and tablet, once `tailscale serve --bg {UI_PORT}` has run: https://{name}/")
    signal.signal(signal.SIGTERM, signal.default_int_handler)  # a plain kill cleans up too
    if os.name == "nt":  # so that pc_windows.py knows this window as Jarvis' own
        import ctypes

        ctypes.windll.kernel32.SetConsoleTitleW("Jarvis")
    start_ollama()
    with ui:
        server = subprocess.Popen([jarvis, "serve", "--host", "127.0.0.1", "--port", str(API_PORT)],
                                  env=with_gpu_library(dict(os.environ)))
        voice = start_voice()
        threading.Thread(target=warm_up, daemon=True).start()
        threading.Thread(target=ui.serve_forever, daemon=True).start()
        try:
            print(f"Jarvis: http://127.0.0.1:{UI_PORT}/ (Ctrl+C stops it)")
            open_window(f"http://127.0.0.1:{UI_PORT}/")
            return server.wait()
        except KeyboardInterrupt:
            return 0
        finally:
            if os.name == "nt":  # jarvis is a .cmd there: ending only it leaves the server running
                stop_tree(server)
            else:
                server.terminate()
            if voice:
                if os.name == "nt":
                    stop_tree(voice)
                else:
                    voice.terminate()
            server.wait()
            ui.shutdown()


if __name__ == "__main__":
    sys.exit(main())
