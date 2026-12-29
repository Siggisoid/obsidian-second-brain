# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Start Jarvis: the OpenJarvis server plus the web face in ui/, then open it.

    uv run integrations/jarvis/start.py

Both listen on 127.0.0.1 only. The face server also
- reads the vault (never writes) to show the memory: /memory is the link graph,
  /note?path=... one note, /recall?q=... the notes that fit a question;
- holds what pc_server.py proposes to do on this computer until the user
  decides in the window, and runs it only on a yes;
- keeps the reminders.
Ctrl+C stops everything.
"""

import http.server
import json
import os
import secrets
import shutil
import signal
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path
from urllib.parse import parse_qsl, urlsplit

from pc_actions import describe, run_action
from setup_jarvis import REPO_ROOT, SERVER_NAME, SERVERS_FILE, openjarvis_home

sys.path.insert(0, str(REPO_ROOT / "integrations" / "obsidian-mcp-server"))

import link_graph  # noqa: E402
import vault_ops  # noqa: E402

UI_DIR = Path(__file__).resolve().parent / "ui"
# 5173 is one of the origins the OpenJarvis server accepts by default.
API_PORT, UI_PORT = 8000, 5173
ORIGINS = {f"http://127.0.0.1:{UI_PORT}", f"http://localhost:{UI_PORT}"}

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


class Face(http.server.SimpleHTTPRequestHandler):
    # The Windows registry can map .js to text/plain, which blocks modules.
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(UI_DIR), **kwargs)

    def do_GET(self):
        # A foreign site can point its own domain at 127.0.0.1 (DNS rebinding)
        # and would then read the vault, so only our own host names get through.
        if urlsplit(f"//{self.headers.get('Host', '')}").hostname not in ("127.0.0.1", "localhost"):
            return self.send_error(403)
        url = urlsplit(self.path)
        if url.path == "/events":
            now = time.time()
            due = change_reminders(lambda items: [i for i in items if i["due"] > now])
            with lock:
                actions = [{"id": key, **describe(**action)} for key, action in waiting.items()]
            return self.send_json({
                "actions": actions, "reminders": [i["text"] for i in due if i["due"] <= now]
            })
        if url.path == "/memory":
            graph = link_graph.build_graph(vault_ops.resolve_vault())
            return self.send_json({key: graph[key] for key in ("nodes", "edges")})
        query = dict(parse_qsl(url.query))
        if url.path == "/recall":
            return self.send_json({"notes": vault_ops.search(query.get("q", ""), limit=4)})
        if url.path == "/note":
            offset = query.get("offset", "0")
            return self.send_json(vault_ops.read_note(
                query.get("path", ""), offset=int(offset) if offset.isdecimal() else 0
            ))
        return super().do_GET()

    def do_POST(self):
        # Browsers always name the sending site here. pc_server.py is no browser
        # and sends none; a decision must come from our own window.
        origin = self.headers.get("Origin")
        if origin not in (ORIGINS if self.path == "/decide" else {None}):
            return self.send_error(403)
        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            if self.path == "/action":
                action = {"tool": data["tool"], "args": data["args"]}
                describe(**action)  # refuse what the window could not show
                with lock:
                    waiting[secrets.token_urlsafe(16)] = action
                return self.send_json({"ok": True})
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
    signal.signal(signal.SIGTERM, signal.default_int_handler)  # a plain kill cleans up too
    with ui:
        server = subprocess.Popen([jarvis, "serve", "--host", "127.0.0.1", "--port", str(API_PORT)])
        threading.Thread(target=ui.serve_forever, daemon=True).start()
        try:
            print(f"Jarvis: http://127.0.0.1:{UI_PORT}/ (Ctrl+C stops it)")
            webbrowser.open(f"http://127.0.0.1:{UI_PORT}/")
            return server.wait()
        except KeyboardInterrupt:
            return 0
        finally:
            server.terminate()
            server.wait()
            ui.shutdown()


if __name__ == "__main__":
    sys.exit(main())
