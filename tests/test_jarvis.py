"""integrations/jarvis: config merging, and the gate in front of this computer."""

import json
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

pytest.importorskip("tomllib")
REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "integrations" / "jarvis"))

import pc_actions  # noqa: E402
import setup_jarvis  # noqa: E402
import start  # noqa: E402

OWN = "http://127.0.0.1:5173"


def test_setup_keeps_other_servers_and_replaces_its_own(tmp_path):
    ours = {"name": setup_jarvis.SERVER_NAME, "command": "new"}
    old = [{"name": "github", "command": "npx"}, {"name": setup_jarvis.SERVER_NAME, "command": "old"}]
    (tmp_path / "s.json").write_text(json.dumps(old), encoding="utf-8")
    for raw in (json.dumps(old), "s.json"):
        assert setup_jarvis.merge_servers(raw, tmp_path, [ours]) == [old[0], ours]
    assert setup_jarvis.merge_servers("", tmp_path, [ours]) == [ours]


def test_setup_keeps_enabled_tools():
    assert setup_jarvis.merge_tools("think, web_search", ["web_search", "a"]) == ["think", "web_search", "a"]
    assert setup_jarvis.merge_tools(["think"], ["a"]) == ["think", "a"]
    assert setup_jarvis.merge_tools(None, ["a"]) == ["a"]


def test_setup_lists_every_tool_the_servers_offer():
    # An unlisted tool is silently dropped by OpenJarvis.
    def offered(path):
        lines = path.read_text(encoding="utf-8").splitlines()
        names = [ln[4:].split("(")[0] for ln in lines if ln.startswith(("def obsidian_", "def pc_", "def jarvis_"))]
        return sorted(names)

    assert offered(setup_jarvis.VAULT_SERVER) == sorted(setup_jarvis.VAULT_TOOLS)
    assert offered(setup_jarvis.HERE / "pc_server.py") == sorted(setup_jarvis.PC_TOOLS)


@pytest.fixture
def face(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENJARVIS_HOME", str(tmp_path / "oj"))
    (tmp_path / "oj").mkdir()
    start.waiting.clear()
    server = ThreadingHTTPServer(("127.0.0.1", 0), start.Face)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def call(path, data=None, **headers):
        body = None if data is None else json.dumps(data).encode()
        url = f"http://127.0.0.1:{server.server_port}{path}"
        try:
            with opener.open(urllib.request.Request(url, body, headers), timeout=10) as res:
                return res.status, json.load(res)
        except urllib.error.HTTPError as exc:
            return exc.code, None

    yield call
    server.shutdown()
    server.server_close()


def test_nothing_runs_before_the_user_says_yes(face, tmp_path):
    target = tmp_path / "x.txt"
    write = {"tool": "pc_write_file", "args": {"path": str(target), "content": "hi"}}
    assert face("/action", write)[0] == 200
    shown = face("/events")[1]["actions"][0]
    assert str(target) in shown["detail"] and "hi" in shown["detail"]
    assert not target.exists()

    # Another website, and a caller that does not come from the window.
    yes = {"id": shown["id"], "ok": True}
    assert face("/decide", yes, Origin="https://evil.example")[0] == 403
    assert face("/decide", yes)[0] == 403
    assert not target.exists()

    assert face("/decide", yes, Origin=OWN)[0] == 200
    assert target.read_text(encoding="utf-8") == "hi"
    assert face("/decide", yes, Origin=OWN)[0] == 404  # one yes, one run


def test_a_no_runs_nothing(face, tmp_path):
    target = tmp_path / "x.txt"
    face("/action", {"tool": "pc_write_file", "args": {"path": str(target), "content": "hi"}})
    action = face("/events")[1]["actions"][0]
    assert face("/decide", {"id": action["id"], "ok": False}, Origin=OWN)[1]["result"] is None
    assert not target.exists() and face("/events")[1]["actions"] == []


def test_foreign_sites_cannot_propose_or_read(face):
    run = {"tool": "pc_run", "args": {"command": "echo"}}
    assert face("/action", run, Origin="https://evil.example")[0] == 403
    assert face("/events", Host="evil.example")[0] == 403
    assert face("/action", {"tool": "pc_run", "args": {}})[0] == 400
    assert face("/action", {"tool": "eval", "args": {}})[0] == 400


def test_reminders_fire_once_and_wait_until_due(face):
    face("/remind", {"text": "now", "due": time.time() - 1})
    face("/remind", {"text": "later", "due": time.time() + 600})
    assert face("/events")[1]["reminders"] == ["now"]
    assert face("/events")[1]["reminders"] == []
    saved = json.loads((setup_jarvis.openjarvis_home() / "reminders.json").read_text(encoding="utf-8"))
    assert [i["text"] for i in saved] == ["later"]


def test_approval_shows_hidden_characters():
    detail = pc_actions.describe("pc_run", {"command": "echo a\u202eb\rc"})["detail"]
    assert detail == "echo a\\u202eb\\u000dc"


def test_replacing_a_file_keeps_the_old_version(tmp_path):
    target = tmp_path / "x.txt"
    target.write_text("old", encoding="utf-8")
    pc_actions.run_action("pc_write_file", {"path": str(target), "content": "new"})
    assert target.read_text(encoding="utf-8") == "new"
    assert [p.read_text(encoding="utf-8") for p in tmp_path.glob("*.bak")] == ["old"]


def test_run_reports_output_and_stops_a_hanging_command(monkeypatch):
    assert pc_actions.run_action("pc_run", {"command": "echo hello"}).startswith("exit code 0\nhello")
    monkeypatch.setattr(pc_actions, "RUN_TIMEOUT", 0.5)
    hang = f'"{sys.executable}" -c "import time; time.sleep(30)"'
    began = time.time()
    assert "Stopped" in pc_actions.run_action("pc_run", {"command": hang})
    assert time.time() - began < 10
