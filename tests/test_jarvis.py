"""integrations/jarvis: config merging, and the gate in front of this computer."""

import json
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

pytest.importorskip("tomllib")
REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "integrations" / "jarvis"))

import honest  # noqa: E402
import pc_actions  # noqa: E402
import pc_hand  # noqa: E402
import pc_windows  # noqa: E402
import remote  # noqa: E402
import setup_jarvis  # noqa: E402
import start  # noqa: E402
from app_match import best_app  # noqa: E402

from commands import understand  # noqa: E402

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
        names = [ln[4:].split("(")[0] for ln in lines if ln.startswith(("def obsidian_", "def pc_", "def jarvis_", "def world_"))]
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


def test_reminders_reach_every_device_once_and_wait_until_due(face, monkeypatch):
    face("/remind", {"text": "now", "due": time.time() - 1})
    face("/remind", {"text": "later", "due": time.time() + 600})
    for _device in ("computer", "phone"):
        assert [i["text"] for i in face("/events")[1]["reminders"]] == ["now"]
    monkeypatch.setattr(start, "REMINDER_SECONDS", 0)
    assert face("/events")[1]["reminders"] == []
    saved = json.loads((setup_jarvis.openjarvis_home() / "reminders.json").read_text(encoding="utf-8"))
    assert [i["text"] for i in saved] == ["later"]


def test_only_the_own_tailnet_name_gets_in(face, monkeypatch):
    phone = {"Host": "pc.tail1.ts.net", "Origin": "https://pc.tail1.ts.net"}
    assert face("/events", Host=phone["Host"])[0] == 403
    monkeypatch.setattr(start, "HOSTS", start.HOSTS | {phone["Host"]})
    monkeypatch.setattr(start, "ORIGINS", start.ORIGINS | {phone["Origin"]})
    assert face("/events", Host=phone["Host"])[0] == 200
    assert face("/decide", {"id": "x", "ok": True}, **phone)[0] == 404  # let in, nothing to decide
    public = {"Tailscale-Funnel-Request": "?1"}
    assert face("/events", Host=phone["Host"], **public)[0] == 403
    assert face("/decide", {"id": "x", "ok": True}, **phone, **public)[0] == 403
    assert face("/v1/chat/completions", {})[0] == 403  # no window, no chat


def test_chat_is_passed_on_with_its_status(face, monkeypatch):
    class Api(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            self.send_response(200 if b"hi" in body else 422)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    window = {"Origin": f"http://localhost:{start.UI_PORT}"}
    with ThreadingHTTPServer(("127.0.0.1", 0), Api) as api:
        threading.Thread(target=api.serve_forever, daemon=True).start()
        monkeypatch.setattr(start, "API_PORT", api.server_port)
        assert face("/v1/chat/completions", {"q": "hi"}, **window) == (200, {"q": "hi"})
        assert face("/v1/chat/completions", {}, **window)[0] == 422
        api.shutdown()
    assert face("/v1/chat/completions", {}, **window)[0] == 503


def test_tasks_lists_open_checkboxes_only(face, tmp_path, monkeypatch):
    monkeypatch.setenv("OBSIDIAN_VAULT_PATH", str(tmp_path))
    (tmp_path / "Plan.md").write_text("- [ ] Call Lena\n- [x] Done\n  * [ ] Nested\n- [ ] \n", encoding="utf-8")
    assert [t["text"] for t in face("/tasks")[1]["tasks"]] == ["Call Lena", "Nested"]


def test_hand_moves_the_mouse_only_from_the_own_window(face, monkeypatch):
    done = []
    monkeypatch.setattr(pc_hand, "available", lambda: True)
    monkeypatch.setattr(pc_hand, "mouse", lambda flags, x=0, y=0, data=0: done.append((flags, x, y, data)))
    monkeypatch.setattr(pc_hand, "HOLD_SECONDS", 0.3)
    phone = "https://pc.tail1.ts.net"
    monkeypatch.setattr(start, "ORIGINS", start.ORIGINS | {phone})
    window = f"http://127.0.0.1:{start.UI_PORT}"
    assert face("/hand", [["down"]])[0] == 403
    assert face("/hand", [["down"]], Origin=phone)[0] == 403
    assert done == []
    assert face("/hand", [["jump"]], Origin=window)[0] == 400
    assert face("/hand", [["move", 0.5, 7], ["scroll", -90], ["down"]], Origin=window)[0] == 200
    absolute = pc_hand.MOVE | pc_hand.ABSOLUTE
    assert done == [(absolute, 32768, 65535, 0), (pc_hand.WHEEL, 0, 0, -90), (pc_hand.LEFT_DOWN, 0, 0, 0)]
    time.sleep(0.6)  # the window went silent: the button must not stay down
    assert done[-1][0] == pc_hand.LEFT_UP
    face("/hand", [["up"]], Origin=window)
    assert len(done) == 4


def test_app_names_find_one_clear_match_or_none():
    names = ["Spotify", "Discord", "Epic Games Launcher", "Steam", "Steam Support Center", "Rechner", "Editor",
             "Registrierungs-Editor", "Uninstall Discord", "Google Chrome", "Microsoft Edge", "Fortnite"]
    apps = [{"Name": n, "AppID": n} for n in names]
    heard = {"spotify": "Spotify", "Spotifei": "Spotify", "diskord": "Discord", "epic games": "Epic Games Launcher",
             "steam": "Steam", "editor": "Editor", "browser": "Google Chrome", "chrome": "Google Chrome",
             "fort": None, "e": None, "photoshop": None, "minecraft": None}
    for name, want in heard.items():
        found = best_app(name, apps)
        assert (found and found["Name"]) == want, name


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


def test_only_risky_actions_ask(monkeypatch):
    chat = {"handle": 1, "title": "Discord", "class": "Chrome_WidgetWin_1"}
    shell = {"handle": 2, "title": "Windows PowerShell", "class": "ConsoleWindowClass"}

    def free(tool, window=None, **args):
        return pc_actions.is_harmless(tool, args, window)

    assert free("pc_media", action="mute") and free("pc_window", action="close", name="x") and free("pc_look", chat)
    assert free("pc_open", target="https://www.youtube.com/results?search_query=x")
    assert not free("pc_open", target="https://a.example/?q=" + "x" * 300) and not free("pc_open", target="http://a.example")
    assert free("pc_type", chat, text="hi") and not free("pc_type", shell, text="hi")
    assert free("pc_click", chat, name="Einstellungen") and not free("pc_click", chat, name="Jetzt kaufen")
    assert free("pc_keys", chat, keys="ctrl+s") and free("pc_keys", chat, keys="win+d")
    assert not free("pc_keys", chat, keys="win+r") and not free("pc_keys", chat, keys="ctrl+enter")
    assert not free("pc_run", command="dir") and not free("pc_write_file", path="x", content="y")


def test_app_names_run_at_once_but_files_ask(monkeypatch):
    # Without faking os.name: pathlib cannot build Windows paths here.
    monkeypatch.setattr(pc_actions, "start_menu", lambda: [{"Name": "Spotify", "AppID": "S!App"}])
    monkeypatch.setattr(pc_actions, "os", type("Windows", (), {"name": "nt"}))
    assert pc_actions.is_harmless("pc_open", {"target": "Spotify"})
    for target in ("Unknown", "C:\\x.exe"):
        assert not pc_actions.is_harmless("pc_open", {"target": target})


def test_harmless_action_answers_at_once(face, monkeypatch):
    monkeypatch.setattr(start, "is_harmless", lambda tool, args: True)
    monkeypatch.setattr(start, "run_action", lambda tool, args: f"did {tool}")
    status, answer = face("/action", {"tool": "pc_open", "args": {"target": "https://a.example"}})
    assert (status, answer) == (200, {"result": "did pc_open"})
    assert face("/events")[1]["actions"] == []


def test_typing_is_bound_to_the_window_it_was_approved_for(monkeypatch):
    front = {"handle": 7, "title": "Editor", "class": "Notepad"}
    monkeypatch.setattr(pc_actions, "os", type("Windows", (), {"name": "nt"}))
    monkeypatch.setattr(pc_windows, "windows", lambda: [front, {"handle": 8, "title": "Mail"}])
    action = pc_actions.prepare("pc_type", {"text": "hi"})
    assert action["window"] == front and "Editor" in pc_actions.describe(**action)["detail"]
    done = []
    monkeypatch.setattr(pc_windows, "focus", done.append)
    monkeypatch.setattr(pc_windows, "type_text", done.append)
    monkeypatch.setattr(pc_windows, "windows", lambda: [{"handle": 8, "title": "Mail"}])
    assert "Editor" in pc_actions.run_action(**action) and done == [7, "hi"]


def test_keys_media_and_labels():
    assert pc_windows.key_codes("Ctrl + S") == [0x11, 0x53]
    with pytest.raises(ValueError):
        pc_windows.key_codes("ctrl+")
    assert pc_windows.media_keys("volume 30") == [0xAE] * 50 + [0xAF] * 15
    with pytest.raises(ValueError):
        pc_windows.media_keys("explode")
    items = [{"name": n, "type": t} for n, t in
             [("Alles speichern unter", "Button"), ("Speichern", "Text"), ("Speichern", "Button")]]
    assert pc_windows.pick("speichern", items) is items[2]
    with pytest.raises(ValueError, match="Alles speichern"):
        pc_windows.pick("Senden", items)


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_wake_word_goodbye_and_spoken_approval():
    module = (Path(start.__file__).parent / "ui" / "wake.js").as_uri()
    cases = """
    const same = (a, b) => { if (a !== b) throw new Error(`${a} is not ${b}`); };
    same(calledFor("Jarvis, \u00f6ffne Spotify."), "\u00f6ffne Spotify.");
    same(calledFor("Wie sp\u00e4t ist es, Jarvis?"), "Wie sp\u00e4t ist es");
    same(calledFor("Hey Tscharvis!"), "");
    for (const other of ["Der Service ist gut.", "Java ist toll.", "Gewiss.", "Ich habe Jarvis installiert.", "Ein scharfes Messer."]) same(calledFor(other), null);
    same(isGoodbye("Vielen Dank."), true); same(isGoodbye("Danke, Jarvis."), true);
    same(isGoodbye("Danke, und jetzt Musik"), false);
    same(verdict("Ja."), true); same(verdict("Ja, bitte erlauben!"), true);
    same(verdict("Nein, danke"), false); same(verdict("Ja, und wie wird das Wetter"), null);
    for (const it of ["Bau mir ein Haus.", "Mal mir ein Herz", "Zeig mir den Weg von Berlin nach Hamburg", "Zeig mir ein Bild vom Eiffelturm"]) same(isForWorld(it), true);
    for (const other of ["Erstelle einen Ordner", "Mal eine Frage", "Fahr den PC herunter", "Wo ist mein Handy?", "Zeig mir meine Bilder"]) same(isForWorld(other), false);
    """
    script = f"import {{ calledFor, isForWorld, isGoodbye, verdict }} from {json.dumps(module)};{cases}"
    done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr


def test_everyday_commands_need_no_language_model():
    for text, tool, args in [
        ("Kannst du bitte mal Discord öffnen?", "pc_open", {"target": "discord"}),
        ("Schließ den Rechner.", "pc_window", {"action": "close", "name": "rechner"}),
        ("Mach die Musik etwas leiser", "pc_media", {"action": "volume_down"}),
        ("Lautstärke auf 30 Prozent", "pc_media", {"action": "volume 30"}),
        ("Suche auf YouTube nach Katzen & Hunde", "pc_open",
         {"target": "https://www.youtube.com/results?search_query=katzen+%26+hunde"}),
    ]:
        assert understand(text)[:2] == (tool, args)
    for text in ("Mach das Licht an", "Öffne Chrome und geh auf YouTube", "Was ist ein Rechner?", "Öffne die Datei x"):
        assert understand(text) is None


def test_command_from_the_window_runs_or_says_why_not(face, monkeypatch):
    done = []
    monkeypatch.setattr(start, "run_action", lambda **action: done.append(action) or "Opened")
    assert face("/command", {"text": "Geh auf YouTube"}, Origin=OWN)[1] == {"answer": "Ich öffne Youtube."}
    assert done == [{"tool": "pc_open", "args": {"target": "https://www.youtube.com"}}]
    assert "kein Programm" in face("/command", {"text": "Öffne Quatschsoft"}, Origin=OWN)[1]["answer"]
    assert face("/command", {"text": "Wie geht es dir?"}, Origin=OWN)[1] == {"answer": None}
    assert face("/command", {"text": "Geh auf YouTube"})[0] == 403 and len(done) == 1


PHONE = {"number": "030 1234567", "server": "sip.example.org", "user": "jarvis", "password": "geheim",
         "mine": "+49 170 1234567", "pin": "482913"}


@pytest.fixture
def accounts(tmp_path, monkeypatch):
    store = remote.Accounts(tmp_path / "connect.json")
    monkeypatch.setattr(start, "accounts", store)
    monkeypatch.setattr(start, "calls", [])
    return store


def test_accounts_never_show_their_secrets(face, accounts):
    assert face("/call", {"text": "hi"})[0] == 409  # no number yet
    assert face("/connect", {"phone": PHONE})[0] == 403  # only from the window on this computer
    assert "PIN" in face("/connect", {"phone": {**PHONE, "pin": "12"}}, Origin=OWN)[1]["problem"]
    assert face("/connect", {"phone": PHONE}, Origin=OWN)[1] == {"ok": True}
    shown = json.dumps(face("/connect")[1])
    assert "030 1234567" in shown and "geheim" not in shown and "482913" not in shown
    assert face("/call", {"text": "hi"})[0] == 200
    assert face("/phone", {"state": "Verbunden"})[1] == {"call": "hi"}
    assert face("/phone", {"state": "Verbunden"})[1] == {"call": None}
    assert face("/connect")[1]["phone"]["state"] == "Verbunden"
    face("/connect", {"phone": None}, Origin=OWN)
    assert accounts.load() == {}


def test_telegram_answers_only_the_paired_chat(accounts, monkeypatch):
    sent = []
    monkeypatch.setattr(remote, "telegram_call", lambda token, method, **data: sent.append((method, data)))
    accounts.save("telegram", {"token": "t", "name": "bot", "code": "12345678"})
    bot = remote.Telegram(accounts, lambda channel, text: f"echo {text}", None)

    def write(chat, text, kind="private"):
        sent.clear()
        bot.handle(accounts.load()["telegram"], {"chat": {"id": chat, "type": kind}, "text": text})
        return [data["text"] for method, data in sent if method == "sendMessage"]

    assert write(666, "/start 00000000") == [] and write(666, "Fahr runter") == []
    assert write(-5, "/start 12345678", "group") == []
    assert len(write(7, "/start 12345678")) == 1 and accounts.load()["telegram"]["chat"] == 7
    assert write(7, "hallo") == ["echo hallo"]
    assert write(666, "/start 12345678") == [] and write(666, "hallo") == []
    assert start.accounts.public()["telegram"] == {"name": "bot", "code": "12345678", "linked": True}


def test_a_channel_decides_only_what_it_was_asked(face, monkeypatch):
    ran = []
    monkeypatch.setattr(start, "run_action", lambda **action: ran.append(action["tool"]) or "fertig")
    monkeypatch.setattr(start, "obey", lambda text: None)

    def chat(channel, text):
        if text == "Lösch das":
            start.waiting["k"] = {"tool": "pc_run", "args": {"command": "del x"}}
        return f"Antwort auf {text[:12]}"

    monkeypatch.setattr(start, "chat", chat)
    monkeypatch.setattr(start, "asked", {})
    start.waiting["window"] = {"tool": "pc_run", "args": {"command": "other"}}
    assert start.converse("phone", "Ja").startswith("Antwort") and ran == []
    question = start.converse("phone", "Lösch das")
    assert "del x" in question and question.endswith("Ja oder nein?")
    assert start.converse("telegram", "Ja").startswith("Antwort") and ran == []
    assert start.converse("phone", "Ja, bitte.").startswith("Antwort auf [Result") and ran == ["pc_run"]
    start.converse("phone", "Lösch das")
    assert start.converse("phone", "Nein!") == "Gut, ich lasse es." and list(start.waiting) == ["window"]


def test_the_workshop_gets_each_job_once_and_answers(face, tmp_path):
    job = {"action": "build", "args": {"name": "haus"}}
    assert "not installed" in face("/world", job)[1]["result"]
    page = start.openjarvis_home() / "world" / "index.html"
    page.parent.mkdir(parents=True)
    page.write_text("{}", encoding="utf-8")
    assert face("/world/") == (200, {})
    assert face("/world/../connect.json")[0] == 404
    assert face("/world", job, Origin="https://evil.example")[0] == 403

    answers = []
    asking = threading.Thread(target=lambda: answers.append(face("/world", job)[1]["result"]))
    asking.start()
    while not (given := face("/world/next")[1]["job"]):
        pass
    assert given["args"] == {"name": "haus"} and face("/events")[1]["world"]
    assert face("/world/next")[1]["job"] is None
    done = {"id": given["id"], "result": "Fertig"}
    assert face("/world/done", done)[0] == 403  # only from our own window
    assert face("/world/done", done, Origin=OWN)[0] == 200
    asking.join(5)
    assert answers == ["Fertig"]


def test_a_claim_without_a_tool_call_is_not_passed_on(tmp_path):
    database = tmp_path / "traces.db"
    with sqlite3.connect(database) as db:
        db.execute("CREATE TABLE traces (trace_id TEXT, query TEXT)")
        db.execute("CREATE TABLE trace_steps (trace_id TEXT, step_type TEXT)")

    def ask(text, *turns):
        turns, asked = list(turns), []

        def complete(body):
            query = json.loads(body)["messages"][-1]["content"]
            answer, tool = turns.pop(0)
            asked.append(query)
            with sqlite3.connect(database) as db:
                key = str(db.execute("INSERT INTO traces VALUES (NULL, ?)", (query,)).lastrowid)
                db.execute("UPDATE traces SET trace_id = ? WHERE trace_id IS NULL", (key,))
                db.execute("INSERT INTO trace_steps VALUES (?, ?)", (key, "tool_call" if tool else "generate"))
            return json.dumps({"choices": [{"message": {"content": answer}}]}).encode()

        body = json.dumps({"messages": [{"role": "user", "content": text}]}).encode()
        answer = json.loads(honest.checked(complete, body, database))["choices"][0]["message"]["content"]
        return answer, len(asked)

    lie = "Ich habe die Lautstärke bereits auf 100 % gestellt."
    assert ask("Mach lauter", (lie, True)) == (lie, 1)
    assert ask("Mach lauter", (lie, False), ("Ist lauter.", True)) == ("Ist lauter.", 2)
    assert ask("Mach lauter", (lie, False), ("Ich öffne es für dich.", False)) == (honest.NOTHING_DONE, 2)
    for text, answer in [("Hallo", "Hallo! Wie kann ich helfen?"), ("Mach das", "Das habe ich nicht gemacht."),
                         ("Was hast du gemacht?", lie), ("[Result of pc_run, approved by me.]", lie),
                         ("Mach das", "Ich habe das nicht gemacht.")]:
        assert ask(text, (answer, False)) == (answer, 1)
