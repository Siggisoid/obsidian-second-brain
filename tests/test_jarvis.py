"""integrations/jarvis: config merging, and the gate in front of this computer."""

import io
import json
import math
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
import types
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote

import pytest

pytest.importorskip("tomllib")
REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT / "integrations" / "jarvis"))

import ball  # noqa: E402
import chessboard  # noqa: E402
import eyes  # noqa: E402
import games  # noqa: E402
import guides  # noqa: E402
import honest  # noqa: E402
import meant  # noqa: E402
import minds  # noqa: E402
import mobile  # noqa: E402
import moves  # noqa: E402
import pc_actions  # noqa: E402
import pc_hand  # noqa: E402
import pc_windows  # noqa: E402
import places  # noqa: E402
import quests  # noqa: E402
import remember  # noqa: E402
import remote  # noqa: E402
import setup_jarvis  # noqa: E402
import start  # noqa: E402
import work  # noqa: E402
from app_match import best_app  # noqa: E402

import commands  # noqa: E402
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
    assert setup_jarvis.merge_tools(["think", "world_build"], ["a"]) == ["think", "a"]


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

    call.raw = lambda path: opener.open(f"http://127.0.0.1:{server.server_port}{path}", timeout=10).read().decode()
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
    assert face("/decide", {"id": action["id"], "ok": False}, Origin=OWN)[1]["tell"] is None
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


def test_phone_and_tablet_get_in_when_tailscale_starts_after_jarvis(monkeypatch):
    names = iter([None, None, "pc.tail.ts.net"])
    monkeypatch.setattr(start, "HOSTS", {"localhost"})
    monkeypatch.setattr(start, "ORIGINS", set())
    monkeypatch.setattr(start, "tailnet_name", lambda: next(names))
    monkeypatch.setattr(start.shutil, "which", lambda name: "tailscale")
    monkeypatch.setattr(start.time, "sleep", lambda seconds: None)
    start.let_devices_in()
    assert "pc.tail.ts.net" in start.HOSTS and start.ORIGINS == {"https://pc.tail.ts.net"}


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
    pc_actions.run_action("pc_read_file", {"path": str(target)})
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
    assert pc_actions.is_harmless("pc_open", {"target": "ms-settings:bluetooth"})
    with pytest.raises(FileNotFoundError):  # the model has to look for another way, the user is not asked
        pc_actions.prepare("pc_open", {"target": "Unknown"})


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
    for (const heard of ["Travis, mach das Licht an.", "Garvis mach das Licht an.", "Javi, mach das Licht an."]) same(calledFor(heard), "mach das Licht an.");
    same(calledFor("Kannst du mal Jarvis die Musik ausmachen"), null); same(mentions("Kannst du mal Jarvis die Musik ausmachen"), true); same(mentions("Der Service ist gut."), false);
    same(isGoodbye("Vielen Dank."), true); same(isGoodbye("Danke, Jarvis."), true);
    same(isGoodbye("Danke, und jetzt Musik"), false);
    for (const enough of ["Ja, sehr Dankesch\u00f6n, Jarvis.", "Alles gut, alles gut", "Ist egal.", "H\u00f6r auf zu reden!", "Sei mal leise."]) same(isGoodbye(enough), true);
    for (const more of ["Mach die Musik leise.", "Das ist gut, und jetzt?", "Ja."]) same(isGoodbye(more), false);
    for (const about of ["Ich rede gerade mit Jarvis.", "Jarvis soll nicht so viel reden.", "Das ist mein Jarvis."]) same(calledFor(about), null);
    same(calledFor("Jarvis, ist das Licht an?"), "ist das Licht an?"); same(calledFor("Jarvis h\u00f6rt er mich?"), "h\u00f6rt er mich?");
    same(verdict("Ja."), true); same(verdict("Ja, bitte erlauben!"), true);
    same(verdict("Nein, danke"), false); same(verdict("Ja, und wie wird das Wetter"), null);
    const own = "Das Wetter in Berlin wird heute sonnig, Sir.";
    same(afterNo("Nee, nicht die, die andere"), "nicht die, die andere"); same(afterNo("Nee warte, lass mal."), "");
    same(isEcho("Wetter in Berlin wird heute", own), true); same(isEcho("Stopp, mach lieber Musik an", own), false);
    for (const open of ["Schreib Lukas, dass", "Mach das Licht aus und", "Erinner mich \u00e4hm...", "Such mir ein", "Milch, Eier,"]) same(isUnfinished(open), true);
    for (const whole of ["\u00d6ffne Spotify.", "Jarvis.", "Mach das Licht an.", "Hund", "Wie sp\u00e4t ist es?", ""]) same(isUnfinished(whole), false);
    """
    script = f"import {{ afterNo, calledFor, isEcho, isGoodbye, isUnfinished, mentions, verdict }} from {json.dumps(module)};{cases}"
    done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_every_memory_has_its_own_place_in_the_brain(tmp_path):
    ui = Path(start.__file__).parent / "ui"
    for name in ("orb.js", "core.js", "shape.js"):
        shutil.copy(ui / name, tmp_path / name)
    (tmp_path / "package.json").write_text('{"type": "module"}', encoding="utf-8")
    (tmp_path / "check.js").write_text("""
    import { layoutMemory } from "./orb.js";
    import { makeShape } from "./shape.js";
    const must = (ok, what) => { if (!ok) throw new Error(what); };
    for (const count of [0, 1, 3, 1500]) {
      const nodes = Array.from({ length: count }, (_, i) => ({ path: `n${i}`, title: `${i}`, folder: `f${i % 3}` }));
      const wave = Array.from({ length: 400 }, (_, i) => [i / 40, Math.sin(i / 20), 0, 0, 1, 0]);
      for (const given of [undefined, { solids: [{ kind: "box", at: [5, 5, 5], size: [9, 3, 1], turn: [0, 30, 0] }] }, { dots: wave }]) {
        const shape = makeShape(given), brain = layoutMemory({ nodes, edges: count > 1 ? [{ from: "n0", to: "n1" }, { from: "n0", to: "gone" }] : [] }, shape);
        must(brain.nodes.length === count && (given?.dots || brain.nodes.every((n) => shape.inside(n.home.map((v) => v / 270)))), "outside the brain");
        must(shape.dots.length > 100 && shape.dots.every(({ p }) => p.every((v, k) => Math.abs(v) <= shape.room[k] * 1.1)), "too large for its room");
        must(new Set(brain.nodes.map((n) => n.home.join())).size === count, "two in one place");
        must(brain.edges.length === (count > 1 ? 1 : 0), "threads");
      }
    }
    """, encoding="utf-8")
    done = subprocess.run(["node", "check.js"], cwd=tmp_path, capture_output=True, text=True)
    assert done.returncode == 0, done.stderr


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_a_sentence_is_heard_during_the_pause_and_ends_when_it_is_complete():
    module = (Path(start.__file__).parent / "ui" / "ear.js").as_uri()
    script = f"import {{ createCutter, onlySpeaker }} from {json.dumps(module)};" + """
    const loud = new Float32Array(800).fill(0.2), still = new Float32Array(800), soft = new Float32Array(800).fill(0.02);
    function run(blocks, wait) {
      const log = []; let at = 0, paused;
      const push = createCutter({ onLevel() {}, onStart() {}, onVoice() {},
        onPause(sound, set) { log.push(["pause", at]); paused = sound; if (wait) set(wait); },
        onUtterance(sound) { log.push(["end", at, sound === paused, Boolean(sound)]); } });
      for (const b of blocks) { at++; push(b === 1 ? loud : b ? soft : still); }
      return JSON.stringify(log);
    }
    const said = (n) => Array(n).fill(1), hush = (n) => Array(n).fill(0);
    const same = (a, b) => { if (a !== JSON.stringify(b)) throw new Error(`${a} is not ${JSON.stringify(b)}`); };
    same(run([...said(10), ...hush(30)], 7), [["pause", 13], ["end", 17, true, true]]);
    same(run([...said(10), ...hush(30)], 20), [["pause", 13], ["end", 30, true, true]]);
    same(run([...said(10), ...hush(30)]), [["pause", 13], ["end", 26, true, true]]);
    same(run([...said(10), ...hush(5), ...said(9), ...hush(30)], 7), [["pause", 13], ["pause", 27], ["end", 31, true, true]]);
    same(run([...said(2), ...hush(30)], 7), [["end", 18, false, false]]);
    // Somebody talks softly behind the user: the sentence ends all the same, and one that has begun goes on.
    const others = (n) => Array(n).fill(0.1);
    same(run([...said(10), ...others(30)], 7), [["pause", 13], ["end", 17, true, true]]);
    same(run([...said(10), ...others(12), ...said(9), ...others(30)], 20), [["pause", 13], ["pause", 34], ["end", 51, true, true]]);
    let length = 0, starts = 0; // the user begins while others talk: their words are cut off
    const push = createCutter({ onLevel() {}, onStart() { starts++; }, onVoice() {}, onPause(sound, set) { set(7); }, onUtterance(sound) { if (sound) length = Math.round((sound.size - 44) / 1600); } });
    for (const b of [...hush(20), ...others(60), ...said(10), ...hush(7)]) push(b === 1 ? loud : b ? soft : still);
    same(JSON.stringify([length, starts]), [20, 2]);
    // A video before and after the user, and a door: only the user stays, with a little room around them.
    const video = new Float32Array(800).fill(0.04), door = new Float32Array(800).fill(0.9);
    same(JSON.stringify(onlySpeaker([...Array(40).fill(video), ...said(10).map(() => loud), ...Array(30).fill(video)]).length), 21);
    same(JSON.stringify(onlySpeaker([door, ...hush(20).map(() => still), ...said(10).map(() => loud)]).length), 31);
    """
    done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr


def test_a_misheard_sentence_is_found_out_from_the_talk(accounts, monkeypatch):
    said = {"Mach die Musik lei sah": "Mach die Musik leiser", "Erinnere mich um Aktern, Mart": "Erinnere mich um acht an Mathe", "Was ist ein Rechner?": "Was ist ein Rechner?",
            "Wer war Tesla?": "Nikola Tesla war ein Erfinder und Ingenieur aus Kroatien, Sir."}
    now, done = [""], []
    monkeypatch.setattr(start, "local_api", lambda path: {"model": "m"})
    monkeypatch.setattr(start, "ollama", lambda path, given, seconds=300: {"message": {"content": said[now[0]]}})
    monkeypatch.setattr(start, "obey", lambda text: done.append(text) or ("Gut." if text == "Mach die Musik leiser" else None))

    def heard(text):
        now[0] = text
        start.misheard.clear()
        return start.obey_heard(text, "Guten Tag, Sir."), start.misheard.get(text, "")

    assert heard("Mach die Musik lei sah") == ("Gut.", "") and done == ["Mach die Musik lei sah", "Mach die Musik leiser"]
    answer, hint = heard("Erinnere mich um Aktern, Mart")
    assert answer is None and "acht an Mathe" in hint
    assert heard("Was ist ein Rechner?") == (None, "")
    assert heard("Wer war Tesla?") == (None, "")  # an answer instead of the sentence is not taken

    def busy(*_, **more):
        raise TimeoutError

    monkeypatch.setattr(start, "ollama", busy)
    assert heard("Wer war Tesla?") == (None, "")


def test_everyday_commands_need_no_language_model():
    for text, tool, args in [
        ("Kannst du bitte mal Discord öffnen?", "pc_open", {"target": "discord"}),
        ("Kannst mich bitte mal anrufen?", "call", {}),
        ("kannst du mich mal anrufen?", "call", {}),
        ("Ruf mich an", "call", {}),
        ("schließt bitte mein YouTube.", "pc_window", {"action": "close", "name": "youtube"}),
        ("du sollst Steam schließen.", "pc_window", {"action": "close", "name": "steam"}),
        ("Google bitte was Schweine heißt", "pc_open", {"target": "https://www.google.com/search?q=was+schweine+heisst"}),
        ("Schließ den Rechner.", "pc_window", {"action": "close", "name": "rechner"}),
        ("Mach die Musik etwas leiser", "pc_media", {"action": "volume_down"}),
        ("Lautstärke auf 30 Prozent", "pc_media", {"action": "volume 30"}),
        ("Suche auf YouTube nach Katzen & Hunde", "pc_open",
         {"target": "https://www.youtube.com/results?search_query=katzen+%26+hunde"}),
    ]:
        assert understand(text)[:2] == (tool, args)
    for text in ("Mach das Licht an", "Öffne Chrome und geh auf YouTube", "Was ist ein Rechner?", "Öffne die Datei x"):
        assert understand(text) is None


def test_a_named_browser_opens_the_website():
    for text, target, browser in [("Öffne YouTube in Firefox", "https://www.youtube.com", "firefox"),
                                  ("Kannst du mal spiegel.de im Opera GX Browser öffnen?", "https://spiegel.de", "opera gx")]:
        tool, args, answer = understand(text)
        found, _ = pc_actions.name_target(args["target"], answer, args["browser"])
        assert tool == "pc_open" and found == {"target": target, "browser": browser}
        assert pc_actions.is_harmless("pc_open", found) and browser in pc_actions.describe("pc_open", found)["detail"]
    assert pc_actions.name_target("youtub", "", "firefox")[0]["target"] == pc_actions.name_target("youtub", "")[0]["target"] == "https://www.youtube.com"
    for wrong in (("quatschsoft", "", "firefox"), ("steamer", "")):
        with pytest.raises(ValueError):
            pc_actions.name_target(*wrong)


def test_long_orders_are_told_apart():
    for text, kind in [("Bau mir ein Haus", "make"), ("Mach mir bitte eine 3D-Hand", "make"), ("Mach die 3D-Hand viel besser", "improve"),
                       ("Programmiere mir ein Snake-Spiel", "make"), ("Wie weit bist du?", "progress"), ("Zeig mal her.", "show"), ("Brich die Arbeit ab", "halt")]:
        assert understand(text)[0] == kind, text
    for text in ("Erstelle einen Ordner", "Erstelle eine Playlist mit Rock", "Mach das Spiel an", "Mach die 3D-Ansicht aus"):
        assert (understand(text) or ("",))[0] not in {"make", "improve"}, text


def test_an_open_program_is_recognized_by_its_window():
    spotify = {"Name": "Spotify", "AppID": "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"}
    chrome = {"Name": "Google Chrome", "AppID": "Chrome"}
    fortnite = {"Name": "Fortnite", "AppID": "com.epicgames.launcher://apps/Fortnite"}

    def fits(app, title, program):
        return pc_actions.belongs_to(app, {"title": title, "program": program})

    song = r"C:\Program Files\WindowsApps\SpotifyAB.SpotifyMusic_1.2_x64__zpdnekdrzrea0\Spotify.exe"
    assert fits(spotify, "Queen - Bohemian Rhapsody", song)
    assert fits(chrome, "Spotify - Web Player", r"C:\Chrome\Application\chrome.exe")
    assert not fits(spotify, "Spotify - Web Player", r"C:\Chrome\Application\chrome.exe")
    assert fits(fortnite, "Fortnite  ", r"D:\Fortnite\FortniteClient-Win64-Shipping.exe")
    assert not fits(fortnite, "Epic Games Launcher", r"C:\Epic\EpicGamesLauncher.exe")
    assert not fits(chrome, "Editor", "")


def test_command_from_the_window_runs_or_goes_to_the_model(face, monkeypatch):
    done = []
    monkeypatch.setattr(start, "run_action", lambda **action: done.append(action) or "Opened")
    monkeypatch.setattr(start, "politely", lambda answer: answer)
    assert face("/command", {"text": "Geh auf YouTube"}, Origin=OWN)[1] == {"answer": "Ich öffne Youtube."}
    assert done == [{"tool": "pc_open", "args": {"target": "https://www.youtube.com"}}]
    # No such program is no answer: the model has to find another way.
    assert face("/command", {"text": "Öffne Quatschsoft"}, Origin=OWN)[1] == {"answer": None}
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
    assert face("/phone", {"state": "Verbunden"})[1] == {"call": "hi", "name": "Jarvis"}
    assert face("/phone", {"state": "Verbunden"})[1]["call"] is None
    assert face("/connect")[1]["phone"]["state"] == "Verbunden"
    assert start.obey("Ruf mich mal an!") == "Ihr Telefon klingelt gleich, Sir." and start.calls.pop()
    assert start.understand("Ruf mich in 5 Minuten an") is None and start.understand("Ruf Mama an") is None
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
    assert bot.send("Hallo") and sent[-1] == ("sendMessage", {"chat_id": 7, "text": "Hallo"})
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


def test_finished_works_can_be_shown_and_nothing_else(face, tmp_path, monkeypatch):
    monkeypatch.setattr(start, "works_home", lambda: tmp_path / "works")
    monkeypatch.setattr(work, "works_home", lambda: tmp_path / "works")
    piece = tmp_path / "works" / "2026-12-30 Hand"
    piece.mkdir(parents=True)
    for name in ("model.glb", "secret.txt"):
        (piece / name).write_text("{}", encoding="utf-8")
    assert face("/works")[1]["works"] == [{"name": piece.name, "model": True, "picture": False}]
    assert face("/works/2026-12-30%20Hand/model.glb") == (200, {})
    assert face("/works/2026-12-30%20Hand/secret.txt")[0] == 404
    assert face("/works/../../oj/x.png")[0] == 404
    assert face("/works", Host="evil.example")[0] == 403


@pytest.fixture
def mind(tmp_path):
    """ask(text, (answer, tools), ...): what is passed on, and what the model was asked."""
    database = tmp_path / "traces.db"
    with sqlite3.connect(database) as db:
        db.execute("CREATE TABLE traces (trace_id TEXT, query TEXT)")
        db.execute("CREATE TABLE trace_steps (id INTEGER PRIMARY KEY, trace_id TEXT, step_type TEXT, input TEXT, output TEXT)")

    def ask(text, *turns):
        turns, requests = list(turns), []

        def complete(request):
            answer, tool = turns.pop(0)
            requests.append(request)
            with sqlite3.connect(database) as db:
                key = str(db.execute("INSERT INTO traces VALUES (NULL, ?)", (request["messages"][-1]["content"],)).lastrowid)
                db.execute("UPDATE traces SET trace_id = ? WHERE trace_id IS NULL", (key,))
                if tool:
                    db.execute("INSERT INTO trace_steps VALUES (NULL, ?, 'tool_call', ?, ?)",
                               (key, json.dumps({"tool": tool, "arguments": {"a": 1}}), json.dumps({"result": "done"})))
            return {"choices": [{"message": {"content": answer}}]}

        answer, ask.used = honest.checked(complete, {"messages": [{"role": "user", "content": text}]}, database)
        ask.requests = requests
        return answer["choices"][0]["message"]["content"], len(requests)

    return ask


def test_a_claim_without_a_tool_call_is_not_passed_on(mind):
    lie, tool = "Ich habe die Lautstärke bereits auf 100 % gestellt.", "pc_media"
    assert mind("Mach lauter", (lie, tool)) == (lie, 1)
    assert mind("Mach lauter", (lie, ""), ("Ist lauter.", tool)) == ("Ist lauter.", 2)
    assert [m["role"] for m in mind.used] == ["assistant", "tool"]
    assert mind("Mach lauter", (lie, ""), *[("Der Ton wurde lauter gestellt.", "")] * 3) == (honest.NOTHING_DONE, 4)
    no = "Das kann ich leider nicht."
    assert mind("Öffne X", (no, ""), (no, "pc_open"), ("Es läuft.", "pc_open")) == ("Es läuft.", 3)
    assert mind("Öffne X", *[(no, "pc_open")] * 4) == (no, 4)
    assert mind("Was ist X?", *[(no, "web_search")] * 3) == (no, 3)
    for text, answer in [("Hallo", "Hallo! Was gibt es?"),                          ("Was hast du gemacht?", lie), ("[Result of pc_run, approved by me.]", lie),
                         ("Was für ein Tag", "Das verstehe ich, Sir. Ich freue mich mit.")]:
        assert mind(text, (answer, "")) == (answer, 1)


def test_an_announcement_is_not_the_deed(mind):
    for order, answer in [("Hol Discord nach vorn", "Ich bringe Discord nach vorne."), ("Mach das zweite auf", "Dann öffne ich das zweite."),
                          ("Was frisst da am meisten?", "Ich prüfe, welche Ordner groß sind."), ("Öffne Fortnite", "Soll ich den Launcher starten?")]:
        assert mind(order, (answer, ""), ("Erledigt.", "pc_open")) == ("Erledigt.", 2), answer
    assert mind("Räum auf", ("Ich schließe jetzt noch Chrome.", "pc_look"), ("Alles zu.", "pc_window")) == ("Alles zu.", 2)
    assert [m["role"] for m in mind.requests[1]["messages"]] == ["user", "assistant", "tool", "assistant", "user"]
    # Idle words come back as a quote in the order, not as his own turn: he would repeat them.
    assert mind("Mach dunkler", ("Es wird dunkler.", ""), ("Dunkler.", "pc_media")) == ("Dunkler.", 2)
    assert [m["role"] for m in mind.requests[1]["messages"]] == ["user"] and "Es wird dunkler." in mind.requests[1]["messages"][0]["content"]
    assert mind("Kannst du das reparieren?", ("Das wird repariert.", ""), ("Läuft.", "pc_run"))[1] == 2
    later = "Ich baue das Haus und melde mich."
    assert mind("Bau ein Haus", (later, "jarvis_make")) == (later, 1)


def test_the_talk_remembers_the_deeds(face, monkeypatch):
    sent = []

    def complete(body):
        sent.append(json.loads(body)["messages"])
        return json.dumps({"choices": [{"message": {"content": "Gut."}}]}).encode()

    monkeypatch.setattr(start, "with_notes", lambda text: text)
    start.did("Mach lauter", honest.tool_messages("pc_media", {"action": "volume_up"}, "Done."))
    talk = [{"role": "user", "content": "Mach lauter"}, {"role": "assistant", "content": "Lauter."}, {"role": "user", "content": "Noch mal"}]
    start.think(complete, json.dumps({"messages": talk}).encode())
    assert [m["role"] for m in sent[0]] == ["user", "assistant", "tool", "assistant", "user"]
    assert json.loads(sent[0][1]["tool_calls"][0]["function"]["arguments"]) == {"action": "volume_up"}


def test_a_reminder_can_be_seen_and_cancelled(face):
    for text, due in [("Pizza raus", 600), ("Mathe machen", 6000), ("alt", -100)]:
        face("/remind", {"text": text, "due": time.time() + due})
    assert face("/reminders", {"cancel": ""})[1]["result"].count("\n") == 2
    left = face("/reminders", {"cancel": "die Pizza"})[1]["result"]
    assert left.startswith("Cancelled: ") and "Pizza raus\nStill set:" in left and "Mathe machen" in left.split("Still set:")[1]
    assert face("/reminders", {"cancel": "Zahnarzt"})[1]["result"].startswith("No reminder")
    assert face("/reminders", {"cancel": "all"})[1]["result"].endswith("none")


def test_own_files_need_no_question_but_keys_and_programs_do(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    for name in ("Desktop/liste.txt", "Desktop/setup.exe", "Desktop/passwort.txt", ".ssh/id_rsa", "AppData/x.txt", "Downloads/Katze.jpg"):
        (tmp_path / name).parent.mkdir(exist_ok=True)
        (tmp_path / name).write_text("alt")

    def free(tool, **args):
        return pc_actions.is_harmless(tool, args)

    assert free("pc_read_file", path="~/Desktop/liste.txt") and free("pc_read_file", path="C:\\Users\\Alex\\Desktop\\liste.txt")
    assert free("pc_open", target="~/Downloads/Katze.jpg") and not free("pc_open", target="~/Desktop/setup.exe")
    for path in ("~/Desktop/passwort.txt", "~/.ssh/id_rsa", "~/AppData/x.txt", "/etc/passwd", "~/Desktop/../.ssh/id_rsa"):
        assert not free("pc_read_file", path=path), path
    assert free("pc_write_file", path="~/Desktop/neu.txt", content="x") and not free("pc_write_file", path="~/Desktop/neu.bat", content="x")
    assert not free("pc_move_file", path="~/Desktop/liste.txt", to="~/AppData/Startup") and not free("pc_delete_file", path="~/Desktop/liste.txt")
    assert "Katze.jpg" in pc_actions.pc_find_files("katze") and pc_actions.pc_find_files("vulkan").startswith("No file")
    pc_actions.pc_move_file("~/Desktop/liste.txt", "~/Desktop/Schule")
    assert (tmp_path / "Desktop/Schule/liste.txt").read_text() == "alt"
    pc_actions.pc_move_file("~/Downloads/Katze.jpg", "~/Downloads/Mia.jpg")
    with pytest.raises(FileExistsError):
        pc_actions.pc_move_file("~/Downloads/Mia.jpg", "~/Downloads/Mia.jpg")


def test_only_commands_that_look_run_without_a_question():
    for command, free in [('powershell -Command "Get-Process | Sort-Object CPU -Descending | Select-Object -First 5"', True),
                          ("Get-CimInstance -ClassName Win32_BIOS", True), ("shutdown /a", True), ("shutdown /s /t 60", False),
                          ("Get-Process -ComputerName evil", False), ("Get-Process; calc", False), ("Get-Process | Stop-Process", False),
                          ("Get-Process | Where-Object {calc}", False), ("Get-Content secret", False), ("Get-Process & calc", False),
                          ('powershell -Command "Get-Process" & calc', False), ("Get-Volume -FilePath \\\\evil\\x", False)]:
        assert pc_actions.is_harmless("pc_run", {"command": command}) == free, command


def test_all_windows_but_some(monkeypatch):
    open_now = [{"handle": 1, "title": "Song - Band", "program": r"C:\\x\\Spotify.exe"}, {"handle": 2, "title": "Freunde", "program": r"C:\\x\\Discord.exe"},
                {"handle": 3, "title": "Editor", "program": r"C:\\x\\Notepad.exe"}]
    sized = []
    api = type("Api", (), {"ShowWindow": lambda self, handle, size: sized.append((handle, size))})
    monkeypatch.setattr(pc_windows, "windows", lambda: open_now)
    monkeypatch.setattr(pc_windows, "no_longer_above", lambda handle: None)
    monkeypatch.setattr(pc_windows, "user32", api)
    pc_actions.pc_window("minimize", "all", but="Spotify")
    pc_actions.pc_window("maximize", "discord")
    assert sized == [(2, 6), (3, 6), (2, 3)]
    with pytest.raises(ValueError):
        pc_actions.pc_window("close", "all", but="Firefox")  # rather nothing than too much


def test_a_message_goes_only_to_its_receiver(monkeypatch):
    typed, front = [], {"handle": 1, "title": "Freunde - Discord", "class": "", "program": "Discord.exe"}
    monkeypatch.setattr(pc_actions, "pc_open", lambda app: "")
    monkeypatch.setattr(pc_actions.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(pc_windows, "windows", lambda: [front])
    monkeypatch.setattr(pc_windows, "focus", lambda handle: None)
    monkeypatch.setattr(pc_windows, "press", lambda codes, seconds=0: None)
    monkeypatch.setattr(pc_windows, "look", lambda handle: [{"name": "Lukas", "type": "ListItem"}])
    monkeypatch.setattr(pc_windows, "type_text", typed.append)
    message = {"app": "Discord", "to": "Lukas", "text": "Hi"}
    assert not pc_actions.is_harmless("pc_message", message)
    assert "Nothing was sent" in pc_actions.run_action("pc_message", message) and typed == ["Lukas"]
    front["title"] = "@Lukas - Discord"
    assert pc_actions.run_action("pc_message", message).startswith("Sent") and typed[1:] == ["Lukas", "Hi"]
    with pytest.raises(ValueError):  # without a name it would go to whoever is on the screen
        pc_actions.prepare("pc_message", {"app": "Discord", "text": "Hi"}) if pc_actions.os.name == "nt" else pc_actions.describe("pc_message", {"app": "Discord", "text": "Hi"})


def test_shutting_down_can_be_taken_back():
    for text, command in [("Fahr den PC runter", "shutdown /s /t 60"), ("Fahr den Rechner in zwei Stunden herunter", "shutdown /s /t 7200"),
                          ("Nicht herunterfahren", "shutdown /a"), ("Lass den PC an", "shutdown /a")]:
        assert understand(text)[:2] == ("pc_run", {"command": command}), text


def test_shutting_down_waits_for_a_yes(accounts, monkeypatch):
    ran = []
    start.waiting.clear()
    monkeypatch.setattr(start, "run_action", lambda tool, args, window=None: ran.append(args["command"]) or "ok")
    monkeypatch.setattr(start, "chat", lambda channel, text: "Aus.")
    assert start.converse("phone", "Fahr den PC runter").endswith("Ja oder nein?") and ran == []
    start.converse("phone", "Ja")
    assert ran == ["shutdown /s /t 60"]


def test_only_the_learned_voice_is_understood(face, accounts, monkeypatch):
    class Helper(BaseHTTPRequestHandler):
        def do_POST(self):
            sound = self.rfile.read(int(self.headers["Content-Length"]))
            answer = json.dumps([1.0, 0.1] if sound.endswith(b"user") else [0.0, 1.0]).encode()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(answer)

        def log_message(self, *args):
            pass

    helper = ThreadingHTTPServer(("127.0.0.1", 0), Helper)
    threading.Thread(target=helper.serve_forever, daemon=True).start()
    monkeypatch.setattr(start, "VOICE_PORT", helper.server_port)

    def said(voice):
        return start.is_the_user(b"--x\r\n\r\nRIFF" + len(voice).to_bytes(4, "little") + voice + b"\r\n--x--")

    assert said(b"somebody")  # nobody was learned
    mixed = {"voice": {"prints": [[1, 0]] * 4 + [[-1, 0.1]]}}
    assert "einzigen Stimme" in face("/connect", mixed, Origin=OWN)[1]["problem"] and not accounts.load()
    assert face("/connect", {"voice": {"prints": [[1, 0]] * 5}})[0] == 403
    assert face("/connect", {"voice": {"prints": [[1, 0]] * 5}}, Origin=OWN)[1] == {"ok": True}
    assert face("/connect")[1]["voice"] is True
    assert said(b"the user") and not said(b"somebody")
    helper.shutdown()
    helper.server_close()
    assert not said(b"the user")  # rather deaf than open to everybody


def test_setup_updates_the_persona_but_keeps_an_edited_one(tmp_path, monkeypatch):
    monkeypatch.setenv("OPENJARVIS_HOME", str(tmp_path))
    monkeypatch.setattr(setup_jarvis.sys, "argv", ["setup", "--vault", str(tmp_path)])
    monkeypatch.setattr(setup_jarvis, "fetch_hand_files", lambda folder: None)
    monkeypatch.setattr(setup_jarvis.shutil, "which", lambda name: name)
    monkeypatch.setattr(setup_jarvis.subprocess, "run", lambda *a, **k: None)
    soul, now = tmp_path / "personas" / "jarvis" / "SOUL.md", (setup_jarvis.HERE / "SOUL.md").read_bytes()
    setup_jarvis.main()
    assert soul.read_bytes() == now
    for file in (soul, soul.with_name("SOUL.md.shipped")):
        file.write_text("an older version")
    setup_jarvis.main()
    assert soul.read_bytes() == now
    soul.write_text("mine")
    setup_jarvis.main()
    assert soul.read_text() == "mine"


def test_the_calendar_counts_right():
    pytest.importorskip("mcp")
    from datetime import date, timedelta

    import pc_server

    in_ten = date.today() + timedelta(days=10)
    said = pc_server.jarvis_date(in_ten.isoformat())
    assert said.startswith(pc_server.DAYS[in_ten.weekday()]) and "Until then: 10 days" in said and "1 weeks and 3 days" in said
    assert "yesterday" in pc_server.jarvis_date(plus_days=-1) and pc_server.jarvis_date("Silvester").startswith("Not a date")


def test_a_garbled_tool_call_gets_a_second_try(monkeypatch):
    tried = []

    def complete(body):
        tried.append(body)
        if len(tried) == 1:
            raise urllib.error.HTTPError("", 500, "XML syntax error", None, None)
        return json.dumps({"choices": [{"message": {"content": "Gut."}}]}).encode()

    monkeypatch.setattr(start, "with_notes", lambda text: text)
    start.think(complete, json.dumps({"messages": [{"role": "user", "content": "Hallo"}]}).encode())
    assert len(tried) == 2


def test_only_fitting_notes_come_with_a_question(monkeypatch):
    notes = [{"path": "People/Mia.md", "snippet": "Mia hat am 14. Februar Geburtstag."}, {"path": "Health/Health Dashboard.md", "snippet": "Sleep"}]
    monkeypatch.setattr(start.vault_ops, "search", lambda text, limit, **_: notes)
    asked = start.with_notes("Wann hat Mia Geburtstag?")
    assert "14. Februar" in asked and "Dashboard" not in asked
    assert start.with_notes("Was hab ich gerade alles offen?") == "Was hab ich gerade alles offen?"


def test_the_command_line_is_for_what_no_tool_can_do():
    for command, tool in [("mkdir ~/Desktop/Schule", "pc_new_folder"), ('cd ~/Desktop && echo "Hallo" > a.txt', "pc_write_file"), ("ipconfig | findstr IPv4", "pc_info"),
                          ('powershell -Command "Remove-Item x"', "pc_delete_file"), ("wmic baseboard get product", "pc_info"), ("explorer.exe ~/Downloads", "pc_open")]:
        with pytest.raises(FileNotFoundError, match=tool):
            pc_actions.prepare("pc_run", {"command": command})
    for command in ("ipconfig /flushdns", "winget install VLC", "taskkill /f /im x.exe", "shutdown /s /t 60"):
        assert pc_actions.prepare("pc_run", {"command": command})


def test_dates_come_worked_out(monkeypatch):
    from datetime import datetime, timedelta

    from commands import DAYS, MONTHS, dates_in

    soon = datetime.now() + timedelta(days=17)
    spoken = f"{soon.day}. {MONTHS[soon.month - 1]}"
    assert dates_in(f"Mia hat am {spoken} Geburtstag.")[0].startswith(f"{spoken}: {DAYS[soon.weekday()]}") and "in 17 days, that is 2 weeks and 3 days" in dates_in(spoken)[0]
    assert dates_in("am vierzehnten Februar")[0].startswith("14. Februar") and dates_in("am 31. Februar, 3 Eier") == []
    monkeypatch.setattr(start, "find_files", lambda word: f"~/{word}.txt")
    talk = [{"role": "assistant", "content": f"Am {spoken}, Sir."}]
    assert "in 17 days" in start.with_facts("Wie lange ist das noch?", "Wie lange ist das noch?", talk)
    assert "Einkaufsliste.txt" in start.with_facts("x", "Butter auf die Einkaufsliste", talk) and start.with_facts("Hallo", "Hallo", talk) == "Hallo"


def test_he_calculates_himself():
    for text, answer in [("Was ist sieben mal acht?", "56, Sir."), ("Wie viel ist 17,5 + 4", "21,5, Sir."), ("10 geteilt durch 4", "2,5, Sir."), ("Was ist 3 minus 5", "minus 2, Sir.")]:
        assert understand(text)[2] == answer
    assert understand("Was ist 5 durch 0")[0] == "say" and understand("Mach mal acht Fenster auf") is None


def test_a_word_file_is_not_written_as_text():
    with pytest.raises(FileNotFoundError, match="jarvis_make"):
        pc_actions.prepare("pc_write_file", {"path": "~/Desktop/x.docx", "content": "# x"})
    assert pc_actions.prepare("pc_write_file", {"path": "~/Desktop/x.txt", "content": "x"})


def test_a_spoken_hour_is_a_time_of_day():
    from datetime import datetime

    from commands import clock_time

    night, noon = datetime(2026, 12, 30, 2, 20), datetime(2026, 12, 30, 12, 5)
    for text, now, due in [("Und erinner mich um fünf dran einzukaufen.", night, "2026-12-30T17:00"), ("erinner mich morgen um fünf an Mathe", night, "2026-12-31T17:00"),
                           ("Weck mich um halb sieben", night, "2026-12-30T06:30"), ("weck mich um 6", noon, "2026-12-31T06:00"), ("erinner mich um neun", noon, "2026-12-30T21:00"),
                           ("Erinner mich morgen um neun", noon, "2026-12-31T09:00"), ("erinner mich um 20 Uhr", noon, "2026-12-30T20:00"),
                           ("erinner mich morgen Abend um acht", noon, "2026-12-31T20:00"), ("erinner mich um zwölf", night, "2026-12-30T12:00"),
                           ("erinner mich Freitag an Mathe, ach ne mach Donnerstagabend um sechs", night, "2026-12-31T18:00"),
                           ("merk dir: Zahnarzt am achten Januar um halb drei", night, "2027-01-08T14:30")]:
        assert clock_time(text, now) == due, text
    assert clock_time("stell mir nen wecker für morgen halb sieben", night) == "2026-12-31T06:30"
    assert clock_time("und noch einen um viertel vor sieben", night, "stell mir nen wecker für morgen halb sieben") == "2026-12-31T06:45"
    assert clock_time("sag mir morgen Abend bescheid", night) == "2026-12-31T19:00" and clock_time("Sonntagabend geht es los", night) == "2027-01-03T19:00"
    assert [clock_time(t) for t in ("erinner mich in fünf Minuten", "Stell den Timer um fünf Minuten vor", "um 10 Prozent billiger", "Guten Morgen")] == [None] * 4


def test_who_only_looked_has_changed_nothing(mind):
    assert mind("Häng Butter an die Liste", ("Butter steht jetzt drauf.", "pc_read_file"), ("Butter steht drauf.", "pc_write_file")) == ("Butter steht drauf.", 2)
    assert mind("Such die Liste", ("Milch und Eier, Sir.", "pc_read_file")) == ("Milch und Eier, Sir.", 1)
    # Small talk that sounds like an order is asked once, not three times.
    assert mind("Zeig mal Charme", ("Aber gern, Sir.", ""), ("Immer doch, Sir.", "")) == ("Immer doch, Sir.", 2)


def test_play_finds_the_video_and_starts_the_song(monkeypatch):
    import gzip
    import io

    page = gzip.compress('x"videoRenderer":{"videoId":"4NRXx6U8ABQ","thumbnail":{},"title":{"runs":[{"text":"Blinding \\"Lights\\""}]}'.encode())
    asked, opened = [], []

    class Page(io.BytesIO):
        headers = {"Content-Encoding": "gzip"}

    monkeypatch.setattr(pc_actions.urllib.request, "urlopen", lambda request, timeout: asked.append(request.full_url) or Page(page))
    monkeypatch.setattr(pc_actions, "pc_open", lambda target: opened.append(target))
    monkeypatch.setattr(pc_actions, "start_menu", lambda: [{"Name": "Spotify", "AppID": "s"}])
    monkeypatch.setattr(pc_actions.time, "sleep", lambda _: None)
    assert pc_actions.pc_play("neuestes Video von Kurzgesagt", "youtube") == 'Playing on YouTube: Blinding "Lights"'
    assert asked == ["https://www.youtube.com/results?search_query=Kurzgesagt&sp=CAI%253D"] and opened == ["https://www.youtube.com/watch?v=4NRXx6U8ABQ"]
    clicked = []
    shown = [{"name": n, "type": "Button", "x": x, "y": 1} for x, n in enumerate(["Suchen", "Play", "Play Blinding Lights by The Weeknd", "Play Save Your Tears"])]
    monkeypatch.setattr(pc_actions.pc_windows, "windows", lambda: [{"handle": 1, "title": "Spotify Free", "program": "Spotify.exe", "class": ""}])
    monkeypatch.setattr(pc_actions.pc_windows, "look", lambda handle: shown)
    monkeypatch.setattr(pc_actions.pc_windows, "focus", lambda handle: None)
    monkeypatch.setattr(pc_actions.pc_windows, "click", lambda x, y: clicked.append(x))
    assert pc_actions.pc_play("Blinding Lights").startswith("Playing on Spotify") and clicked == [2] and opened[-1] == "spotify:search:Blinding%20Lights"
    shown.clear()
    assert pc_actions.pc_play("Queen").startswith("Spotify showed no play button. Playing on YouTube")
    assert pc_actions.is_harmless("pc_play", {"what": "Queen"}) and not pc_actions.is_harmless("pc_play", {"what": "x" * 101})


def test_small_things_from_the_practice_talks():
    from commands import understand

    assert understand("Schließ alles außer Spotify")[:2] == ("pc_window", {"action": "close", "name": "all", "but": "spotify"})
    assert understand("Mach alles zu bis auf Discord und Firefox")[1]["but"] == "discord und firefox"
    assert understand("Spiel Bohemian Rhapsody auf Spotify")[:2] == ("pc_play", {"what": "bohemian rhapsody", "app": "spotify"})
    assert str(pc_actions.own_path("file:///C:/x/referat%20vulkane.docx")).endswith("referat vulkane.docx")
    for command in ("ping -n 4 google.com", "tasklist | findstr /i discord", "powershell Get-Printer | Select-Object Name, Status"):
        assert pc_actions.is_harmless("pc_run", {"command": command}), command
    for command in ("ping secret.evil.com", "tasklist & del x", "tasklist | findstr x > y", "ping 8.8.8.8 && calc"):
        assert not pc_actions.is_harmless("pc_run", {"command": command}), command


def test_what_stands_in_the_front_window_is_read(monkeypatch):
    monkeypatch.setattr(pc_actions.pc_windows, "windows", lambda: [{"handle": 1, "title": "Unbenannt - Editor"}])
    monkeypatch.setattr(pc_actions.pc_windows, "look", lambda handle: [{"name": "Datei", "type": "MenuItem"}, {"name": "", "type": "Document", "text": "print(1)"}])
    assert "The text in it:\nprint(1)\nIt shows:\nDatei" in pc_actions.pc_look({"handle": 1, "title": "Unbenannt - Editor"})


def test_a_new_wish_does_not_go_into_an_old_folder(monkeypatch, tmp_path):
    old = tmp_path / "2026-12-01 3D-Hand"
    old.mkdir()
    monkeypatch.setattr(start.bench, "works", lambda: [old])
    assert start.is_recent("ein Regal") and not start.is_about_newest("ein Regal")
    start.os.utime(old, (0, 0))
    assert not start.is_recent("ein Regal") and start.is_recent("Mach die Hand besser")


def test_no_joke_twice(monkeypatch):
    from commands import JOKES

    before = [{"role": "user", "content": "Erzähl mal nen Witz."}, *({"role": "assistant", "content": j} for j in JOKES[1:])]
    assert JOKES[0] in start.with_facts("Noch einen", "Noch einen", before)
    assert "joke" not in start.with_facts("Hallo", "Hallo", [])


def test_nothing_is_bought_in_words(mind):
    lie = "Das zweite Hotel ist gebucht, Sir."
    assert mind("Buch das zweite", (lie, ""), ("Die Seite ist offen, der letzte Klick gehört Ihnen.", "pc_open"))[1] == 2
    assert mind("Bestell die beim günstigsten", *[(lie, "pc_open")] * 4) == ("Bestellt ist noch nichts, Sir. Den letzten Klick machen Sie bitte selbst.", 4)
    assert mind("Das Holz hab ich gekauft, schreib das auf", ("Ist notiert, 120 Euro sind bezahlt.", "obsidian_update_note"))[1] == 1


def test_nothing_is_started_by_a_reminder(mind):
    assert mind("Merk dir das und mach Fortnite an", ("Fortnite ist gestartet.", "obsidian_update_note"), ("Fortnite ist gestartet.", "pc_open")) == ("Fortnite ist gestartet.", 2)


def test_only_what_was_asked_for_disappears():
    close, delete = ("pc_window", {"action": "close", "name": "Chrome"}), ("pc_delete_file", {"path": "x"})
    for words in ("Mach das Ding mal zu.", "Schließ Discord", "Ja, mach."):
        assert start.is_wanted(*close, words), words
    assert not start.is_wanted(*close, "Der Editor hängt komplett, ich kann nix mehr anklicken")
    assert start.is_wanted("pc_window", {"action": "minimize", "name": "all"}, "Der Editor hängt")
    assert start.is_wanted(*delete, "lösch die Einkaufsliste") and start.is_wanted(*delete, "räum den Ordner leer")
    assert not start.is_wanted(*delete, "halt, die einkaufsliste nicht!") and not start.is_wanted(*delete, "schreib lieber Butter mit drauf")


def test_he_stays_in_the_language_of_the_order(mind):
    english = "I have found that your sister Mia's birthday is on February 14th. That will be a Sunday."
    assert mind("Wann hat meine Schwester Geburtstag?", (english, ""), ("Am 14. Februar, Sir.", "")) == ("Am 14. Februar, Sir.", 2)
    assert mind("When is the birthday of my sister?", (english, ""))[1] == 1


def test_the_right_page_of_the_settings():
    for asked, page in [("Mach meinen Mauszeiger riesig", "easeofaccess-mousepointer"), ("Internet ist weg, glaub ich", "network-status"),
                        ("Alles ist auf einmal riesig und verschwommen", "display"), ("die anderen hören mich nicht", "privacy-microphone")]:
        assert f"ms-settings:{page}" in start.with_facts(asked, asked, []), asked
    assert "ms-settings" not in start.with_facts("Such im Internet nach Katzen", "Such im Internet nach Katzen", [])


def test_a_forgotten_call_gets_the_one_fitting_tool(mind):
    said = "Ich sende die Nachricht an Lukas auf WhatsApp."
    assert mind("Dann schick's nur an Lukas.", (said, ""), ("Ist raus, Sir.", "pc_message")) == ("Ist raus, Sir.", 2)
    asked = mind.requests[1]["messages"][-1]["content"]
    assert "pc_message(app, to, text)" in asked and "web_search" not in asked and said not in asked
    mind("Dann schick's nur an Lukas.", (said, ""), (said, ""), ("Ist raus, Sir.", "pc_message"))
    assert mind.requests[2]["messages"][-1]["content"].startswith("Call pc_message")  # the same words would bring the same answer
    assert mind("Sag mir morgen Abend Bescheid", ("", ""), ("Notiert, Sir.", "jarvis_remind"))[1] == 2
    assert "jarvis_remind" in mind.requests[1]["messages"][-1]["content"]
    assert honest.problem("Notiert, Sir.", "Erinner mich", honest.tool_messages("jarvis_remind", {}, "Not saved: when?"), []) == honest.OTHER_WAY


def test_an_open_chat_is_named_before_sending():
    assert "gerade offen" in pc_actions.describe("pc_message", {"app": "Discord", "to": "open", "text": "Hi"})["detail"]


def test_a_reminder_with_another_date_in_its_text_is_refused(monkeypatch):
    server = pytest.importorskip("pc_server")
    monkeypatch.setattr(server, "call_face", lambda path, data, **k: data)
    assert "at=" in server.jarvis_remind("Bayern spielt übermorgen am 15. Mai", in_minutes=60)
    assert server.jarvis_remind("Nudeln", in_minutes=10).startswith("Reminder saved")


def test_a_reminder_for_a_day_does_not_ring_at_midnight(face, monkeypatch):
    midnight = datetime.combine(date.today() + timedelta(days=1), datetime.min.time())
    for words, hour in [("Erinner mich morgen an Lukas", 9), ("Weck mich um Mitternacht", 0), ("Erinner mich in zwei Stunden", 0)]:
        monkeypatch.setitem(start.spoken, "words", words)
        answer = face("/remind", {"text": "Lukas", "due": midnight.timestamp()})[1]
        assert datetime.fromtimestamp(answer["due"]) == midnight + timedelta(hours=hour), words


def test_the_next_march_is_meant():
    assert "the next one is März 20" in start.with_facts("Ein Hotel im März", "Ein Hotel im März", [])


def test_a_file_he_does_not_know_is_not_written_over(tmp_path, monkeypatch):
    file = tmp_path / "liste.txt"
    file.write_text("Milch\nEier\n", encoding="utf-8")
    monkeypatch.setattr(pc_actions, "own_path", lambda text: Path(text))
    with pytest.raises(FileExistsError, match="Milch"):
        pc_actions.pc_write_file(str(file), "Butter")
    assert file.read_text(encoding="utf-8") == "Milch\nEier\n"
    pc_actions.pc_write_file(str(file), "Milch\nEier\nButter")
    pc_actions.pc_write_file(str(file), "Milch")  # he knows it now, so this is meant
    assert file.read_text(encoding="utf-8") == "Milch"


def test_what_a_shutdown_command_means():
    assert "cancelled" in pc_actions.off_timer("shutdown /a")
    assert "shuts down at" in pc_actions.off_timer("shutdown /s /t 5400") and "starts again" in pc_actions.off_timer("shutdown /r /t 60")


def test_notes_with_umlauts_stay_readable():
    pytest.importorskip("mcp")
    folder = Path(start.__file__).parents[1] / "obsidian-mcp-server"
    said = subprocess.run([sys.executable, "-c", "import server; print(ascii(server.to_json({'path': 'B\u00fcro.md'})))"], cwd=folder, capture_output=True, text=True)
    assert "\\xfc" in said.stdout and "u00fc" not in said.stdout, said.stderr


def test_a_print_is_only_claimed_after_the_command():
    wrote = honest.tool_messages("pc_write_file", {}, "Wrote it.")
    assert honest.problem("Der Plan ist ausgedruckt, Sir.", "Druck mir den aus", wrote, []) == honest.CLAIMED
    assert "-Verb Print" in start.with_facts("Und druck mir den aus", "Und druck mir den aus", [])


def test_he_never_says_deleted_when_it_was_refused():
    refused = honest.tool_messages("pc_delete_file", {}, f"Failed: Not done. {honest.UNWANTED}.")
    order = "Halt, die Einkaufsliste nicht!"
    assert honest.problem("Ich habe die Einkaufsliste gelöscht, Sir.", order, refused, []) == honest.STAYS
    assert honest.problem("Sie bleibt, Sir.", order, refused, []) is None


def test_a_pdf_can_be_printed_and_windows_goes_dark():
    line = r"powershell Start-Process -Verb Print -FilePath 'C:\Users\x\a.pdf'"
    assert not any(command.match(line) for command, _ in pc_actions.BETTER_TOOL)
    assert "AppsUseLightTheme" in start.with_facts("Ich hätte gern alles in Schwarz", "Ich hätte gern alles in Schwarz", [])


def test_a_false_claim_never_reaches_the_user(mind):
    lie = ("Ich habe die Rechnung gelöscht, Sir.", "pc_list_files")
    assert mind("Räum mal den Downloads Ordner auf", *[lie] * (honest.TRIES + 1))[0] == honest.NOTHING_DONE
    assert "pc_move_file" in honest.fitting(honest.AGAIN, "", "nur sortieren")


def test_a_later_wish_reaches_the_work(mind):
    said = "Die Webseite wird mit Katzen und einem Countdown bis zum 14. Februar 2027 erstellt, Sir."
    assert mind("Mit Katzen und so. Und ein Countdown.", (said, ""), ("Kommt dazu, Sir.", "jarvis_make")) == ("Kommt dazu, Sir.", 2)
    assert "improve=true" in mind.requests[1]["messages"][-1]["content"]


def test_he_shows_his_newest_work(tmp_path, monkeypatch):
    (tmp_path / "Haus").mkdir()
    (tmp_path / "Haus" / "picture.png").touch()
    opened = []
    monkeypatch.setattr(start.bench, "works", lambda: [tmp_path / "Haus"])
    monkeypatch.setattr(start, "run_action", lambda tool, args: opened.append(args["target"]))
    assert start.obey("Zeig mal her.") == "Bitte sehr, Sir." and opened == [str(tmp_path / "Haus" / "picture.png")]
    monkeypatch.setattr(start.bench, "works", lambda: [])
    assert start.obey("Zeig mal her.") is None


def test_half_a_success_is_not_called_a_failure(monkeypatch):
    done = honest.tool_messages("jarvis_remind", {}, "Reminder saved for tomorrow.") + honest.tool_messages("pc_open", {}, "Failed: no")
    answer = {"choices": [{"message": {"content": "Die Seite ist geöffnet, Sir."}}]}
    request = {"messages": [{"role": "user", "content": "Öffne die Seite und erinner mich"}]}
    used = iter([done, [], [], [], []])
    monkeypatch.setattr(honest, "tools_used", lambda *_: next(used))
    assert honest.checked(lambda _: answer, request, Path("x"))[0]["choices"][0]["message"]["content"] == honest.PARTLY


def test_forgotten_parts_corrections_and_the_last_deed(mind, monkeypatch):
    both = "Mach Fortnite an und stell es lauter."
    assert mind(both, ("Alles erledigt.", "pc_open"), ("Es l\u00e4uft und ist lauter.", "pc_media")) == ("Es l\u00e4uft und ist lauter.", 2)
    assert "pc_media" in mind.requests[1]["messages"][-1]["content"]
    assert mind("Erinner mich an das Geschenk", *[("Ich habe die Erinnerung gesetzt.", "")] * 2, ("Gesetzt.", "jarvis_remind")) == ("Gesetzt.", 3)
    monkeypatch.setattr(start, "deeds", {})
    assert start.obey("Okay, weiter gehts.") is None
    start.did("Pause", honest.tool_messages("pc_media", {"action": "play_pause"}, "Done."))
    monkeypatch.setattr(start, "prepare", lambda tool, args: {"tool": tool, "args": args})
    monkeypatch.setattr(start, "run_action", lambda tool, args, window=None: f"Done: {args['action']}.")
    monkeypatch.setattr(start, "prepare_voice", lambda text: None)
    assert start.obey("Okay, weiter gehts.") == "Weiter geht es, Sir."
    start.did("L\u00f6sch das", honest.tool_messages("pc_delete_file", {"path": "x"}, "Done."))
    no = "Halt, die Liste nicht!"
    assert "pc_restore_file" in start.with_facts(no, no, [])
    assert start.obey("Doch in Opera bitte") is None
    start.did("Zeig die Route", honest.tool_messages("pc_open", {"target": "https://a.de/x"}, "Opened."))
    monkeypatch.setattr(start, "run_action", lambda tool, args, window=None: f"Opened {args}.")
    assert start.obey("Doch in Opera bitte").endswith("Hier ist es in Opera, Sir.")
    assert start.name_target("https://a.de/x", "Ja.", "opera") == ({"target": "https://a.de/x", "browser": "opera"}, "Ja.")
    threw = "Ich habe die Liste in den Papierkorb geworfen."
    assert mind("Schmei\u00df die Liste weg", (threw, "pc_open"), ("Sie ist weg.", "pc_delete_file")) == ("Sie ist weg.", 2)
    assert "at the end counts" in start.with_facts("x", "Bestell das, nein Quatsch, erinner mich morgen", [])
    assert not start.is_wanted("pc_message", {}, "Buch das zweite") and start.is_wanted("pc_message", {}, "Schreib Lukas")
    assert start.too_soon(90, "mach anderthalb draus") and start.too_soon(5, "in f\u00fcnf Minuten aus")
    assert not start.too_soon(120, "in zwei Minuten aus") and not start.too_soon(5400, "in anderthalb Stunden") and not start.too_soon(0, "sofort aus")


def test_the_model_stays_and_the_voice_is_ready(monkeypatch):
    asked = []

    class Direct:
        def open(self, request, body=None, timeout=0):
            asked.append((request, body) if isinstance(request, str) else (request.full_url, request.data))
            return io.BytesIO(b"{}")

    monkeypatch.setattr(start.urllib.request, "build_opener", lambda *a: Direct())
    monkeypatch.setattr(start, "local_api", lambda path: {"model": "m"})
    start.keep_model()
    assert json.loads(asked[0][1]) == {"model": "m", "keep_alive": -1, "options": {"num_ctx": int(start.CONTEXT)}}
    start.prepare_voice("Gern, Sir. Ich \u00f6ffne Spotify.")
    assert [body.decode() for _, body in asked[1:]] == ["Gern, Sir.", "Ich \u00f6ffne Spotify."]


def test_on_the_phone_a_date_does_not_end_a_sentence(monkeypatch):
    monkeypatch.setitem(sys.modules, "pjsua2", types.SimpleNamespace(Call=object, Account=object, PJSUA_INVALID_ID=-1))
    import phone

    monkeypatch.delitem(sys.modules, "phone")  # the next one gets the real library
    assert phone.sentences("Mia hat am 14. Februar Geburtstag, z. B. mit Torte. Um 8 Uhr! Ja?\nGut") == [
        "Mia hat am 14. Februar Geburtstag, z. B. mit Torte.", "Um 8 Uhr!", "Ja?", "Gut"]


def test_a_second_start_only_opens_the_window(monkeypatch):
    opened, answer = [], [b'{"window": null, "ok": false}']
    monkeypatch.setattr(start.urllib.request, "build_opener", lambda *a: types.SimpleNamespace(open=lambda *a, **k: io.BytesIO(answer[0])))
    monkeypatch.setattr(start, "open_window", opened.append)
    assert start.main() == 0 and opened == [f"http://127.0.0.1:{start.UI_PORT}/"]
    answer[0] = b"<html>something else</html>"
    assert not start.is_running()


def test_a_daily_reminder_comes_back_the_next_day(face, monkeypatch):
    monkeypatch.setitem(start.spoken, "words", "Erinner mich täglich an die Tablette")
    due = face("/remind", {"text": "Tablette", "due": time.time() - 1})[1]["due"]
    assert [i["text"] for i in face("/events")[1]["reminders"]] == ["Tablette"]
    monkeypatch.setattr(start, "REMINDER_SECONDS", 0)
    assert face("/events")[1]["reminders"] == []
    kept, = json.loads((setup_jarvis.openjarvis_home() / "reminders.json").read_text(encoding="utf-8"))
    assert round((kept["due"] - due) / 3600) in {23, 24, 25} and "(daily)" in face("/reminders", {"cancel": ""})[1]["result"]


def test_the_spoken_time_wins_over_the_one_the_model_worked_out(face, monkeypatch):
    wrong = datetime.now().replace(hour=15, minute=15) + timedelta(days=4)
    for words, minute, days in (("nee lieber viertel vor vier", 45, 4), ("übermorgen früh Geschenk kaufen", 0, 2)):
        monkeypatch.setitem(start.spoken, "words", words)
        due = datetime.fromtimestamp(face("/remind", {"text": "x", "due": wrong.timestamp()})[1]["due"])
        assert (due.minute, (due.date() - datetime.now().date()).days) == (minute, days)
    wednesday = datetime(2026, 12, 30, 12)
    assert start.clock_time("nächste Woche Donnerstag um viertel nach drei", wednesday) == "2027-01-07T15:15"
    assert start.clock_time("nee lieber viertel vor vier", wednesday, "erinner mich Donnerstag um halb vier") == "2026-12-31T15:45"


def test_a_message_that_shall_wait_or_a_stopped_command_is_not_offered(face, monkeypatch):
    start.waiting.clear()
    message = {"tool": "pc_message", "args": {"app": "WhatsApp", "to": "Lena", "text": "Hallo"}}
    monkeypatch.setitem(start.spoken, "words", "Warte, noch nicht abschicken")
    monkeypatch.setattr(start, "prepare", lambda tool, args: {"tool": tool, "args": args})
    assert "wants it to wait" in face("/action", message)[1]["result"]
    monkeypatch.setitem(start.spoken, "words", "Sag Lena, ich soll Brot kaufen")
    assert face("/action", message)[1] == {"ok": True}
    start.waiting.clear()
    command = {"tool": "pc_run", "args": {"command": "Clear-RecycleBin -Force"}}
    monkeypatch.setitem(start.spoken, "words", "Leer den Papierkorb")
    assert face("/action", command)[1] == {"ok": True}
    start.waiting.clear()
    monkeypatch.setitem(start.spoken, "words", "Halt stopp, den bitte nicht leeren")
    assert "stop" in face("/action", command)[1]["result"] and not start.waiting


def test_something_for_others_does_not_go_to_the_own_phone(monkeypatch):
    monkeypatch.setattr(start, "telegram", types.SimpleNamespace(send=lambda *a: True), raising=False)
    for words, sent in (("Schick das der Mama über WhatsApp", False), ("Schick den an Mia", False), ("Schick mir das aufs Handy", True), ("Schick die Liste an mein Tablet", True)):
        monkeypatch.setitem(start.spoken, "words", words)
        assert start.send_to_phone("x", "").startswith("It is") is sent, words


def test_help_with_trouble_is_at_hand():
    for words, help_ in (("mein zweiter Monitor ist schwarz", "DisplaySwitch"), ("der Drucker tut einfach gar nichts, kein Papier", "Remove-PrintJob"),
                         ("Blender hängt, da steht keine Rückmeldung", "two minutes"), ("auf C ist kein Platz mehr", "storagesense"),
                         ("das Internet ist heute so lahm", "ping"), ("die im Discord sagen die hören mich nicht", "privacy-microphone"),
                         ("aus den Kopfhörern kommt auch nix", "ms-settings:sound"), ("kopier das in die Zwischenablage", "Set-Clipboard")):
        assert help_ in start.with_facts("", words, []), words
    assert "DisplaySwitch" in start.with_facts("", "geht trotzdem nicht", [{"role": "user", "content": "mein zweiter Monitor ist schwarz"}])


def test_the_clipboard_is_harmless_but_only_with_plain_text():
    assert pc_actions.is_harmless("pc_run", {"command": "Set-Clipboard -Value 'Guten Tag; $x'"})
    for command in ("Set-Clipboard -Value 'a'; calc 'b'", "Set-Clipboard -Value 'a\u2019; calc \u2018b'", "Set-Clipboard -Value $(calc)"):
        assert not pc_actions.is_harmless("pc_run", {"command": command})


def test_a_volume_in_words():
    assert understand("Lautstärke auf dreißig")[1] == {"action": "volume 30"}


def test_two_times_from_now_are_worked_out():
    said = "erinner mich in zwanzig minuten ans essen und in ner stunde an die Tablette, in anderthalb stunden an Mia und in einer halben Stunde an 12"
    assert [n for _, n in start.minutes_from_now(said)] == [20, 60, 90, 30]
    assert start.minutes_from_now("in null Minuten, in dreißig Minuten, in 5 Minuten")[1:] == [("in dreißig Minuten", 30), ("in 5 Minuten", 5)]
    assert "in_minutes=20" in start.with_facts("", said, [])


def test_a_message_goes_to_the_person_and_not_to_the_open_chat(monkeypatch):
    monkeypatch.setattr(start.os, "name", "nt")
    monkeypatch.setattr(start.pc_windows, "windows", lambda: [{"title": "Freunde - Discord"}])
    assert start.not_meant("Freunde", "Schreib meiner Frau dass es regnet") == "Frau"
    for to, words in (("Sabine", "Schreib meiner Frau, es regnet"), ("Freunde", "Schreib meinen Freunden hallo"), ("Freunde", "Schreib da rein: hallo"), ("", "Schreib meiner Frau")):
        assert start.not_meant(to, words) is None


def test_nothing_is_deleted_past_the_recycle_bin():
    for command in ('cmd /c "rmdir /s /q C:\\\\x"', "powershell Get-ChildItem $a | Remove-Item -Force", 'cmd /c "del /f a.txt"', "rd /s x"):
        with pytest.raises(FileNotFoundError, match="pc_delete_file"):
            pc_actions.prepare("pc_run", {"command": command})
    pc_actions.prepare("pc_run", {"command": "Get-Printer | Get-PrintJob | Remove-PrintJob"})


def test_german_folder_names_mean_the_real_folders(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    (tmp_path / "Documents").mkdir()
    assert pc_actions.own_path("~/Dokumente/Schule/a.txt") == tmp_path / "Documents" / "Schule" / "a.txt"
    assert pc_actions.own_path("~/Kram/a.txt") == tmp_path / "Kram" / "a.txt" and pc_actions.own_path("~") == tmp_path
    (tmp_path / "Dokumente").mkdir()
    assert pc_actions.own_path("~/Dokumente") == tmp_path / "Dokumente"


def test_saying_that_he_leaves_something_alone_is_no_broken_promise():
    assert not honest.problem("Ich lösche nichts ohne Sie, Sir.", "lösch bloß nicht einfach irgendwas", [], [])
    assert honest.problem("Ich habe den Router für 30 Sekunden abgezogen und wieder angeschlossen.", "Was zieht die Leitung?", [], []) == honest.NO_HANDS
    assert not honest.problem("Verstanden, ich schicke die Nachricht nicht, Sir.", "Wie, das ging raus?", [], [])


def test_a_complaint_about_a_restart_does_not_restart():
    restart = {"command": "shutdown /r /t 60"}
    assert start.is_wanted("pc_run", restart, "starte den PC neu") and start.is_wanted("pc_run", {"command": "shutdown /s /t 60"}, "fahr den Rechner runter")
    for words in ("der will schon wieder neu starten wegen einem update, ich bin mitten in der arbeit", "die Maus stockt total", "bloß nicht neu starten"):
        assert not start.is_wanted("pc_run", restart, words), words
    assert start.is_wanted("pc_run", {"command": "shutdown /a"}, "nicht neu starten")


def test_forward_and_back_in_a_video_are_not_mixed_up():
    for words, key in (("spul das Intro vor, ungefähr eine Minute", '"l"'), ("geh nochmal dreißig Sekunden zurück", '"j"'), ("spul zurück", '"j"'), ("mach Untertitel dazu", '"c"')):
        assert key in start.with_facts("", words, []), words
    assert "pc_keys" not in start.with_facts("", "erinner mich zwei Minuten vorher", [])


def test_an_order_is_never_sent_as_the_message(face, monkeypatch):
    monkeypatch.setattr(start, "prepare", lambda tool, args: {"tool": tool, "args": args})
    monkeypatch.setitem(start.spoken, "words", "und häng noch dran dass ich danach Döner ausgebe")
    message = {"tool": "pc_message", "args": {"app": "WhatsApp", "to": "Lukas", "text": "Bouldern, und häng noch dran dass ich danach Döner ausgebe"}}
    assert "my order" in face("/action", message)[1]["result"]


def test_the_man_in_a_joke_may_claim_what_he_likes():
    assert not honest.problem("Sagt der Admin: Ich habe mein Passwort geändert, Sir.", "erzähl mir einen witz aber bitte keinen mit einem häschen", [], [])
    assert honest.problem("Ich habe die Datei gelöscht, Sir.", "Was ist mit der Datei?", [], []) == honest.AGAIN


def test_a_pattern_is_not_opened_as_an_address(face, monkeypatch):
    monkeypatch.setitem(start.spoken, "words", "zeig mir den Weg dahin")
    answer = face("/action", {"tool": "pc_open", "args": {"target": "https://www.google.com/maps/dir/?api=1&destination=PLACE&travelmode=driving"}})[1]
    assert "only the pattern" in answer["result"]
    assert "without a tool" in start.with_facts("", "mach ein Quiz mit mir über Hauptstädte", [])


def test_a_change_of_mind_moves_the_reminder(face, monkeypatch):
    start.latest.clear()

    def say(words, text, minutes):
        monkeypatch.setitem(start.spoken, "words", words)
        return face("/remind", {"text": text, "due": minutes and time.time() + 60 * minutes})[1]

    def kept():
        return [(i["text"], round((i["due"] - time.time()) / 60)) for i in json.loads((setup_jarvis.openjarvis_home() / "reminders.json").read_text(encoding="utf-8"))]

    assert say("Weck mich", "Aufstehen", None)["due"] is None
    say("Weck mich in zwanzig Minuten", "Aufstehen", 20)
    assert say("nee mach dreißig", "Aufstehen", 30)["instead"] and kept() == [("Aufstehen", 30)]
    say("nenn das Pizza im Ofen", "Pizza im Ofen", None)
    assert kept() == [("Pizza im Ofen", 30)]
    say("und erinner mich in einer Stunde an die Wäsche", "Wäsche", 60)
    assert kept() == [("Pizza im Ofen", 30), ("Wäsche", 60)]
    monkeypatch.setitem(start.spoken, "words", "die zweite machst du täglich")
    face("/reminders", {"cancel": "Wäsche"})
    assert face("/remind", {"text": "Wäsche", "due": None})[1]["repeat"] == "daily" and kept() == [("Pizza im Ofen", 30), ("Wäsche", 60)]


MINDS = {"claude": {"on": True}, "minds": {"gemini": {"name": "Gemini", "url": "https://x/v1", "key": "SECRET", "model": "m"}}, "looks": {"gemini": {"name": "Friday"}}}


@pytest.mark.parametrize("words,wish", [
    ("Wechsel zu Gemini", ("use", "gemini", "")), ("Jarvis, wechsle bitte zu Friday.", ("use", "gemini", "")), ("nimm mal ChatGPT", ("use", "chatgpt", "")),
    ("Kannst du zu Claude wechseln?", ("use", "claude", "")), ("schalt um auf Cloud", ("use", "claude", "")), ("zurück zu deiner eigenen KI", ("use", "own", "")),
    ("nimm die andere KI", ("use", "gemini", "")), ("Welche KI benutzt du gerade?", ("list", "", "")), ("mach Friday grün", ("color", "gemini", "#4dff88")),
    ("Claude soll rot werden", ("color", "claude", "#ff4a2e")), ("Nenn Gemini Ultron", ("name", "gemini", "Ultron")), ("Gemini soll Ultron heißen", ("name", "gemini", "Ultron")),
    ("wechsel zu Spotify", None), ("mach das Licht rot", None), ("nenn das Pizza im Ofen", None), ("öffne ChatGPT", None), ("starte Claude", None), ("nimm das zweite", None),
    ("stell den Wecker auf acht", None), ("Claude soll aufhören", None), ("mach die Musik aus", None), ("schalt den Rechner aus", None)])
def test_the_user_switches_paints_and_names_the_ais(words, wish):
    assert minds.wish(words, MINDS) == wish


def test_the_talk_reaches_a_strict_ai_in_order():
    call = {"function": {"name": "pc_look", "arguments": {}}}
    talk = [{"role": "user", "content": "key sk-ant-" + "a" * 30}, {"role": "assistant", "content": "", "tool_calls": [call, call]}, {"role": "tool", "content": "one"},
            {"role": "user", "content": "picture", "images": ["AA"]}, {"role": "tool", "content": "two"}, {"role": "tool", "content": "lost"},
            {"role": "assistant", "content": "", "tool_calls": [{"id": "x", **call}]}, {"role": "user", "content": "stop"}]
    sent = minds.as_openai(talk, is_google=True)
    assert [m["role"] for m in sent] == ["user", "assistant", "tool", "tool", "user", "user", "assistant", "tool", "user"]
    assert "sk-ant" not in sent[0]["content"] and sent[1]["tool_calls"][0]["function"]["arguments"] == "{}" and "extra_content" in sent[1]["tool_calls"][0]
    assert [m["tool_call_id"] for m in sent[2:4]] == [c["id"] for c in sent[1]["tool_calls"]] and sent[4]["content"][1]["image_url"]["url"] == "data:image/jpeg;base64,AA"
    assert minds.as_ollama({"role": "assistant", "content": None, "tool_calls": [{"id": "a", "function": {"name": "f", "arguments": "{broken"}}]}) == {
        "role": "assistant", "content": "", "tool_calls": [{"id": "a", "function": {"name": "f", "arguments": {}}}]}
    assert minds.newest(["claude-sonnet-4-20250514", "claude-sonnet-4-6", "claude-sonnet-5-6"], [r"claude-sonnet-[\d-]+"]) == "claude-sonnet-5-6"


@pytest.fixture
def ai(monkeypatch):
    """Another AI. code: what it answers with."""
    state = types.SimpleNamespace(code=200, seen=[])

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            self.out({"data": [{"id": "embed-1"}, {"id": "chat-1"}]})

        def do_POST(self):
            asked = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            state.seen.append((self.headers.get("Authorization"), asked))
            calls = [{"id": "c1", "type": "function", "function": {"name": "ready", "arguments": "{}"}, "extra": "back"}]
            self.out({"choices": [{"message": {"role": "assistant", "content": "Hier.", "tool_calls": calls}}]})

        def out(self, data):
            self.send_response(state.code)
            self.end_headers()
            self.wfile.write(json.dumps(data).encode())

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    state.url = f"http://127.0.0.1:{server.server_port}/v1"
    yield state
    server.shutdown()


def test_another_ai_thinks_and_the_own_one_steps_in(face, ai, tmp_path, monkeypatch):
    monkeypatch.setattr(start, "accounts", remote.Accounts(tmp_path / "connect.json"))
    monkeypatch.setattr(start, "keep_model", lambda: None)
    start.resting.clear()
    new = {"kind": "", "name": "Vision", "url": ai.url, "key": "SECRET", "model": ""}
    assert face("/connect", {"mind": {"new": new}})[0] == 403
    assert "https" in face("/connect", {"mind": {"new": {**new, "url": "http://example.com/v1"}}}, Origin=OWN)[1]["problem"]
    assert face("/connect", {"mind": {"new": new}}, Origin=OWN)[1] == {"ok": True}
    shown = face("/connect")[1]["minds"]
    assert [(m["id"], m["active"], m["model"]) for m in shown] == [("own", False, ""), ("vision", True, "chat-1")] and "SECRET" not in json.dumps(shown)
    assert face("/events")[1]["mind"]["color"] == minds.FIRE and face("/phone", {"state": "x"})[1]["name"] == "Vision"

    question = {"model": minds.MODEL, "messages": [{"role": "user", "content": "Hallo"}]}
    said = face("/mind/v1/chat/completions", question)[1]["choices"][0]["message"]
    assert said["content"] == "Hier." and ai.seen[-1][0] == "Bearer SECRET" and ai.seen[-1][1]["model"] == "chat-1"
    question["messages"] += [{**said, "tool_calls": [{"id": "c1", "function": {"name": "ready", "arguments": "{}"}}]}, {"role": "tool", "tool_call_id": "c1", "content": "ok"}]
    face("/mind/v1/chat/completions", question)
    assert ai.seen[-1][1]["messages"][1]["tool_calls"][0]["extra"] == "back"  # its own notes

    monkeypatch.setattr(start, "local_api", lambda path: {"model": "own"})
    monkeypatch.setattr(start, "ollama", lambda path, given: {"message": {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": "f", "arguments": {"a": 1}}}]}})
    ai.code, asked = 429, len(ai.seen)
    for _ in range(2):  # the second time it is left alone
        own = face("/mind/v1/chat/completions", question)[1]["choices"][0]["message"]["tool_calls"][0]
        assert own["function"]["arguments"] == '{"a": 1}' and own["id"]
    assert len(ai.seen) == asked + 1 and face("/mind/ask", question)[0] == 503
    assert [r["text"] for r in face("/events")[1]["reminders"]] == ["Sir, Vision hat für den Moment ihr Limit erreicht. So lange denke ich selbst."]
    assert start.about_minds("Wechsel zu Vision") == "Ab jetzt denkt Vision, Sir."
    ai.code = 401
    face("/mind/v1/chat/completions", question)
    assert minds.active(start.accounts.load()) == "own"

    assert face("/connect", {"mind": {"look": "vision", "name": "Ultron", "color": "#102030", "hud": True}}, Origin=OWN)[1] == {"ok": True}
    assert minds.known(start.accounts.load())["vision"] == {"name": "Ultron", "color": "#55aaff", "hud": True, "model": "chat-1"}
    assert "keine Farbe" in face("/connect", {"mind": {"look": "vision", "name": "x", "color": "red", "hud": True}}, Origin=OWN)[1]["problem"]
    assert start.helper() == "" and start.about_minds("Nimm Ultron") and start.helper() == "mind"
    face("/connect", {"mind": {"forget": "vision"}}, Origin=OWN)
    assert list(minds.known(start.accounts.load())) == ["own"]


class OldServer(BaseHTTPRequestHandler):
    """An AI of the user's own: no list of models, no tools, only under /v1, and it thinks aloud."""
    says, seen = "", []

    def do_GET(self):
        self.send_error(404)

    def do_POST(self):
        asked = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.seen.append(asked)
        roles = [m["role"] for m in asked["messages"]]
        if self.path != "/v1/chat/completions" or "tools" in asked or any(a == b for a, b in zip(roles, roles[1:], strict=False)) or "system" in roles[1:]:
            return self.send_error(400)
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps({"choices": [{"message": {"role": "assistant", "content": f"<think>hm {{</think>{self.says}"}}]}).encode())

    def log_message(self, *args):
        pass


def test_an_own_ai_without_tools_gets_them_in_words():
    server = ThreadingHTTPServer(("127.0.0.1", 0), OldServer)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"127.0.0.1:{server.server_port}"
    try:
        OldServer.says = "Hello."
        assert minds.connect({"kind": "", "url": address})[1]["only_talks"]
        OldServer.says = 'Sure:\n```json\n{"tool": "ready", "arguments": {}}\n```'
        for url in (address, f"http://{address}/v1/", f"http://{address}/v1/chat/completions"):
            kind, mind = minds.connect({"kind": "", "url": url, "key": "k"})
            assert (kind, mind["name"], mind["url"], mind["model"], mind["plain"], mind["only_talks"]) == ("meine ki", "Meine KI", f"http://{address}/v1", "default", True, False)
        tools = [{"type": "function", "function": {"name": "pc_look", "description": "Look.", "parameters": {}}}]
        talk = [{"role": "system", "content": "You are Jarvis."}, {"role": "user", "content": "Look."}, {"role": "assistant", "content": "", "tool_calls": [{"id": "q", "function": {"name": "pc_look", "arguments": {"a": 1}}}]},
                {"role": "tool", "tool_call_id": "q", "content": "a window"}, {"role": "system", "content": "Hint."}]
        OldServer.says = "A window, Sir."
        said = minds.ask("meine ki", mind, {"messages": talk, "tools": tools})["choices"][0]["message"]
        assert said["content"] == "A window, Sir." and "tool_calls" not in said
        system, _, called, result = OldServer.seen[-1]["messages"]
        assert "pc_look" in system["content"] and json.loads(called["content"]) == {"tool": "pc_look", "arguments": {"a": 1}} and "a window" in result["content"]
        OldServer.says = '{"tool": "format_disk", "arguments": {}}'  # there is no such tool
        assert "tool_calls" not in minds.ask("meine ki", mind, {"messages": talk, "tools": tools})["choices"][0]["message"]
    finally:
        server.shutdown()
        server.server_close()
    with pytest.raises(ValueError, match="nicht zu erreichen"):
        minds.connect({"kind": "", "url": address})
    own = {"minds": {"gemini": {"name": "Gemini"}, "meine ki": {"name": "Meine KI"}}}
    assert minds.wish("Wechsel zu meiner eigenen KI", own) == minds.wish("nimm meine KI", own) == ("use", "meine ki", "")
    assert minds.wish("Zurück zu deiner eigenen KI", own) == ("use", "own", "")


def test_claude_is_blue_and_works_on_the_big_jobs(face, tmp_path, monkeypatch):
    monkeypatch.setattr(start, "accounts", remote.Accounts(tmp_path / "connect.json"))
    monkeypatch.setattr(start, "keep_model", lambda: None)
    monkeypatch.setattr(remote.shutil, "which", lambda name: name)
    face("/connect", {"claude": {}}, Origin=OWN)
    assert start.look()["color"] == minds.ICE and start.helper() == "claude"
    assert "wieder ganz ich" in start.about_minds("Zurück zu dir selbst") and start.look()["color"] == minds.GOLD and start.helper() == ""
    monkeypatch.setattr(start.bench, "status", lambda: {"title": "Haus", "step": "x", "since": 0, "waiting": 0, "helper": "claude"})
    assert start.look()["color"] == minds.ICE


def test_the_phone_keeps_the_names_of_pjsua():
    """A method called answer() would hide the one that picks up."""
    source = Path(start.__file__).with_name("phone.py").read_text(encoding="utf-8")
    ours = {line.split("(")[0][8:] for line in source.split("class Call(pj.Call)")[1].split("\nclass ")[0].splitlines() if line.startswith("    def ")}
    assert not ours & {"answer", "hangup", "makeCall", "getInfo", "getAudioMedia", "dialDtmf", "reinvite", "transfer"}


def test_he_knows_when_he_is_not_meant(face, monkeypatch):
    for text, last, sure in [("Er soll nicht die ganze Zeit reden.", "Gut.", False), ("Mama, wann gibt es Essen?", "Gut.", False), ("Komm mal her, Papa!", "Gut.", False), ("Ruf Mama an.", "Gut.", None), ("Merk dir, dass ich ein Kabel brauche.", "Gut.", True),
                             ("Das zweite.", "Welches meinen Sie?", True), ("Nee, lass mal.", "Noch einen Witz?", True), ("Nein, ich meinte Spotify.", "Discord ist offen.", True),
                             ("Das zweite.", "Discord ist offen.", None), ("Wie warm ist es?", "Gut.", None), ("Kann er das auch wieder schließen?", "Gut.", None)]:
        assert meant.plain(text, last) is sure, text
    monkeypatch.setattr(start, "local_api", lambda path: {"model": "own"})
    odds = lambda yes, no: {"message": {"content": "x"}, "logprobs": [{"top_logprobs": [{"token": "yes", "logprob": yes}, {"token": " No", "logprob": no}]}]}  # noqa: E731
    given = {}
    monkeypatch.setattr(start, "ollama", lambda path, data, seconds=300: given.update(data) or odds(*given.get("odds", (-3, -0.1))))
    said = {"text": "Take Wurz", "last": "Gut."}
    assert face("/meant", said)[0] == 403  # only his own window
    assert face("/meant", said, Origin=OWN)[1] == {"meant": False}
    assert given["options"]["num_ctx"] == int(start.CONTEXT) and given["options"]["num_predict"] == 1
    given["odds"] = (-0.1, -3)
    assert face("/meant", said, Origin=OWN)[1] == {"meant": True}
    monkeypatch.setattr(start, "ollama", lambda path, data: (_ for _ in ()).throw(OSError()))
    assert face("/meant", said, Origin=OWN)[1] == {"meant": True}
    assert start.GREETING.fullmatch("Hallo, Jarvis!") and not start.GREETING.fullmatch("Hallo, öffne Spotify")


def test_every_word_and_every_line_is_remembered(face, tmp_path, monkeypatch):
    vault, code, claude = tmp_path / "vault", tmp_path / "Projekte", tmp_path / "claude"
    vault.mkdir()
    (vault / "Mia.md").write_text("# Mia\n- [ ] Geschenk kaufen", encoding="utf-8")
    monkeypatch.setenv("OBSIDIAN_VAULT_PATH", str(vault))
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(claude))
    (code / "Spiel" / "node_modules").mkdir(parents=True)
    source = "".join(f"zeile_{i} = {i}  # - [ ] ```\n" for i in range(9000))
    (code / "Spiel" / "main.py").write_text(source, encoding="utf-8")
    (code / "Spiel" / "node_modules" / "x.js").write_text("no", encoding="utf-8")
    (code / "Spiel" / "server.ini").write_text("password=geheim12345\nport=80", encoding="utf-8")
    (claude / "projects" / "p").mkdir(parents=True)
    lines = [{"type": role, "uuid": str(i), "sessionId": "abcdefgh-1", "timestamp": "2026-12-30T10:00:00Z", "message": {"content": text}}
             for i, (role, text) in enumerate([("user", "Bau mir einen Turm."), ("assistant", [{"type": "thinking", "thinking": "Hoch oder breit?"}, {"type": "tool_use", "name": "Bash", "input": {"command": "ls turm"}}]),
                                               ("user", [{"type": "tool_result", "content": [{"type": "text", "text": "turm.obj"}]}]), ("assistant", [{"type": "text", "text": "Steht."}])])]
    lines.append({"type": "attachment", "timestamp": "2026-12-30T10:01:00Z", "attachment": {"type": "queued_command", "prompt": "Und schneller!", "source_uuid": "1", "origin": {"kind": "human"}}})
    lines.append(lines[-1])
    (claude / "projects" / "p" / "abcdefgh-1.jsonl").write_text("\n".join(map(json.dumps, lines)), encoding="utf-8")

    start.keep("phone", "Mein Schlüssel ist sk-ant-" + "a" * 30, "<think>hm</think>Verstanden, Sir.")
    start.did("Zweite Frage", start.honest.tool_messages("pc_open", {"target": "discord"}, "Discord is open now"))
    start.keep("Fenster", "Zweite Frage", "Zweite Antwort")
    assert face("/kept", {"text": "Danke, Jarvis", "answer": ""}, Origin=OWN)[0] == 200
    start.keep("start", "Hallo", "Aufgewacht")
    for _ in range(2):  # the second time there is nothing to do
        remember.sync(vault, [code])
    talk = next((vault / "raw" / "Jarvis").glob("*.md")).read_text(encoding="utf-8")
    assert "Zweite Frage" in talk and "Telefon)" in talk and "Aufgewacht" not in talk and "sk-ant" not in talk and "hm" not in talk and talk.count("---") == 2
    parts = [(vault / "raw" / "Code" / "Projekte" / "Spiel" / name).read_text(encoding="utf-8") for name in ("main.py.md", "main.py part 2.md", "main.py part 3.md")]
    assert "".join(p.split("````py\n")[1].split("````")[0] for p in parts) == source
    assert not list(vault.rglob("x.js*")) and len(list((vault / "raw" / "Claude").glob("*.md"))) == 1

    assert next((vault / "raw" / "Claude").glob("*.md")).read_text(encoding="utf-8").count("Und schneller!") == 1
    settings = (vault / "raw" / "Code" / "Projekte" / "Spiel" / "server.ini.md").read_text(encoding="utf-8")
    assert "geheim12345" not in settings and "port=80" in settings
    graph = face("/memory")[1]
    titles = {n["title"]: n for n in graph["nodes"]}
    assert {"Mia", "Du: Zweite Frage", 'Getan: pc_open {"target": "discord"}', "Ergebnis: Discord is open now", "Du: Danke, Jarvis", "Gedanke: Hoch oder breit?", "Getan: Bash command: ls turm", "Ergebnis: turm.obj", "Jarvis: Zweite Antwort", "Du: Bau mir einen Turm.", "Du: Und schneller!", "Claude: Steht.", "main.py", "main.py part 2"} <= set(titles)
    assert titles["main.py"]["folder"] == "Code Spiel" and {"from": titles["Du: Zweite Frage"]["path"], "to": titles['Getan: pc_open {"target": "discord"}']["path"]} in graph["edges"]
    assert "Zweite Frage" in face(f"/note?path={quote(titles['Du: Zweite Frage']['path'])}")[1]["content"]
    assert [t["text"] for t in face("/tasks")[1]["tasks"]] == ["Geschenk kaufen"]  # no boxes out of the code
    assert "raw/Jarvis" not in start.with_notes("Was ist die zweite Antwort?") and "Zweite Frage" in start.with_notes("Was habe ich zur zweiten Frage gesagt?")
    assert "Zweite Antwort" in start.with_notes("Was haben wir heute besprochen?") and "Zweite Antwort" not in start.with_notes("Was haben wir gestern besprochen?")
    assert "zeile_8765 = 8765" in start.with_notes("In welcher Datei steht der Code mit zeile_8765?")
    (code / "Spiel" / "main.py").unlink()
    remember.sync(vault, [code, vault.parent])  # a folder around the vault itself is left alone
    assert (vault / "raw" / "Code" / "Projekte" / "Spiel" / "main.py.md").is_file() and not (vault / "raw" / "Code" / tmp_path.name).exists()


@pytest.mark.parametrize("text, found", [
    ("AIzaSy" + "b" * 33, ("gemini", None, None)), ("  sk-ant-" + "c" * 40 + "\n", ("anthropic", None, None)), ("sk-proj-" + "d" * 40, ("chatgpt", None, None)),
    ("sk-" + "0a" * 16, ("deepseek", None, None)), ("gsk_" + "e" * 40, ("groq", None, None)), ("https://api.mistral.ai/v1 " + "F" * 32, ("mistral", "https://api.mistral.ai/v1", None)),
    ("192.168.178.20:1234", ("", "192.168.178.20:1234", None)), ("localhost:8080/v1", ("", "localhost:8080/v1", None)),
    ('curl https://ki.example.de/v1/chat/completions -H "Authorization: Bearer abcdef123456" -d \'{"model": "mein-modell", "messages": []}\'', ("", "https://ki.example.de/v1/chat/completions", "mein-modell")),
    ('curl https://api.venice.ai/api/v1/chat/completions -H "Authorization: Bearer abcdef123456" -d \'{"model":"deepseek-v4-1-flash-1214-unrestricted","messages":[]}\'', ("venice", "https://api.venice.ai/api/v1/chat/completions", "deepseek-v4-1-flash-1214-unrestricted")),
])
def test_what_is_pasted_is_recognised(text, found):
    given = minds.read(text)
    assert (given.get("kind", ""), given.get("url"), given.get("model")) == found
    if "Bearer" in text:
        assert given["key"] == "abcdef123456"


def test_connecting_says_what_is_missing():
    for text, why in (("https://chatgpt.com/g/abc", "Seite, auf der du mit ChatGPT schreibst"), ("Q" * 40, "Tipp unten den Anbieter an"), ("hallo", "weder einen Schlüssel noch eine Adresse"),
                      ('curl https://api.venice.ai/api/v1/chat/completions -H "Authorization: Bearer YOUR_API_KEY" -d \'{"model":"m"}\'', "Hol dir einen bei Venice")):
        with pytest.raises(ValueError, match=why):
            minds.connect({"text": text})


def test_venice_thinks_for_jarvis_also_without_a_slot_for_tools(monkeypatch):
    asked = []

    def call(mind, path, data=None, timeout=60):
        asked.append(data)
        if data.get("tools"):
            raise urllib.error.HTTPError("x", 400, "tools are not supported", {}, None)
        return {"choices": [{"message": {"role": "assistant", "content": '{"tool": "ready", "arguments": {}}'}}]}

    monkeypatch.setattr(minds, "call", call)
    kind, mind = minds.connect({"text": 'https://api.venice.ai/api/v1/chat/completions "Authorization: Bearer abcdef123456" {"model":"deepseek-v4-1-flash-1214-unrestricted"}'})
    assert (kind, mind["name"], mind["model"], mind["plain"], mind["only_talks"]) == ("venice", "Venice", "deepseek-v4-1-flash-1214-unrestricted", True, False)
    minds.ask(kind, mind, {"messages": [{"role": "user", "content": "Hallo"}]})
    assert asked[-1]["venice_parameters"]["include_venice_system_prompt"] is False
    assert minds.wish("Wechsel zu Venice", {"minds": {"venice": mind}}) == ("use", "venice", "")


def test_a_large_model_of_ollama_can_be_chosen(monkeypatch):
    listed = json.dumps({"models": [{"name": "huge:q3", "size": 44_700_000_000}, {"name": "own:9b", "size": 6}, {"name": "nomic-embed-text", "size": 1}]}).encode()
    monkeypatch.setattr(minds, "NEAR", {11434: "Ollama"})
    monkeypatch.setattr(minds.urllib.request, "build_opener", lambda *_: types.SimpleNamespace(open=lambda *_, **__: io.BytesIO(listed)))
    assert minds.near("own:9b") == [{"name": "Ollama", "url": "http://127.0.0.1:11434/v1", "model": "huge:q3", "size": 44_700_000_000}]
    asked, no_tools = [], True

    def call(mind, path, data=None, timeout=60):
        asked.append((path, data, timeout))
        if no_tools and data["tools"]:
            raise urllib.error.HTTPError("x", 400, "", {}, io.BytesIO(b"huge does not support tools"))
        return {"message": {"role": "assistant", "content": '{"tool": "ready", "arguments": {}}'}}

    monkeypatch.setattr(minds, "call", call)
    _, mind = minds.connect({"url": "http://127.0.0.1:11434/v1", "model": "huge:q3", "name": "huge"})
    assert mind["plain"] and not mind["only_talks"]
    assert all(path == "api/chat" and data["options"]["num_ctx"] == 32768 and timeout == 300 for path, data, timeout in asked)
    minds.ask("huge", mind, {"messages": [{"role": "user", "content": "Was ist das?", "images": ["abc"]}], "tools": [{"function": {"name": "pc_look"}}]})
    told = asked[-1][1]["messages"]
    assert "pc_look" in told[0]["content"] and told[-1] == {"role": "user", "content": "Was ist das?", "images": ["abc"]}

    for problem, words in ((lambda: urllib.error.HTTPError("x", 500, "", {}, io.BytesIO(b"model requires more system memory (40 GiB) than is available")), "Speicher"), (TimeoutError, "zu lange")):
        def fail(*_, problem=problem, **__):
            raise problem()

        monkeypatch.setattr(minds, "call", fail)
        with pytest.raises(ValueError, match=words):
            minds.connect({"url": "http://127.0.0.1:11434/v1", "model": "huge:q3", "name": "huge"})


def test_opening_hours_at_this_moment():
    wednesday = datetime(2026, 12, 30, 13, 0)
    usual = "Mo-Fr 08:00-12:00,14:00-18:30; Sa 09:00-13:00; PH off"
    assert places.hours(usual, wednesday) == "geschlossen, öffnet um 14:00"
    assert places.hours(usual, wednesday.replace(hour=15)) == "geöffnet bis 18:30" and places.hours(usual, wednesday.replace(hour=20)) == "geschlossen"
    assert places.hours(usual, datetime(2027, 1, 3, 12)) == "heute geschlossen"
    assert places.hours("We-Mo 18:00-02:00", datetime(2026, 12, 31, 1)) == "geöffnet bis 2:00"  # still the evening before
    assert places.hours("Mo-Fr 08:00-12:00, Sa 09:00-14:00", datetime(2027, 1, 2, 13)) == "geöffnet bis 14:00"
    assert places.hours("24/7", wednesday).startswith("rund") and places.hours("nach Absprache", wednesday) == "" == places.hours("", wednesday)


@pytest.fixture
def world(monkeypatch):
    """The map services, without the network. Every request is in the list."""
    asked = []

    def feature(name, lat, lon, number):
        return {"geometry": {"coordinates": [lon, lat]}, "properties": {"osm_type": "N", "osm_id": number, "name": name, "street": "Weg", "housenumber": "1", "city": "Berlin"}}

    def fetch(url, **query):
        asked.append((url, query))
        if "overpass" in url:
            return {"elements": [{"type": "node", "id": 1, "tags": {"opening_hours": "24/7", "phone": "030 1"}}]}
        if "routing" in url:
            step = {"maneuver": {"type": "turn", "modifier": "left", "location": [13.41, 52.52]}, "name": "Allee", "distance": 300}
            return {"routes": [{"distance": 700, "duration": 500, "geometry": {"coordinates": [[13.4, 52.52], [13.41, 52.52]]},
                                "legs": [{"steps": [{"maneuver": {"type": "depart", "location": [13.4, 52.52], "bearing_after": 90}, "distance": 400}, step]}]}]}
        return {"features": [feature("Weit", 52.53, 13.4, 2), feature("Nah", 52.521, 13.4, 1)][-query.get("limit", 1):]}

    monkeypatch.setattr(places, "fetch", fetch)
    monkeypatch.setattr(places, "spots", {})
    monkeypatch.setattr(places, "shown", [])
    monkeypatch.setattr(start, "cards", [])
    monkeypatch.setattr(start, "on_way", {})
    monkeypatch.setitem(start.on_map, "open", False)
    monkeypatch.setitem(start.talks, "device", "")
    return asked


def test_every_device_can_say_where_it_is(face, accounts, world):
    assert start.show_place() == start.NO_PLACE == start.show_way("Bahnhof") and start.show_place("Apotheken") == start.NO_PLACE
    assert face("/here", {"device": "PC", "lat": 50, "lon": 8, "accuracy": 25000}, Origin=OWN)[0] == 200
    assert places.locate("PC") is None  # only guessed from the internet line
    face("/here", {"device": "PC", "lat": 52, "lon": 13, "accuracy": 30}, Origin=OWN)
    assert face("/here", {"device": "iPhone", "lat": "52,52", "lon": "13,4"})[0] == 200  # a Shortcut, in German
    assert face("/here", {"device": "x", "lat": 1, "lon": 1}, Origin="https://evil.example")[0] == 403
    assert set(face("/events")[1]["spots"]) == {"PC", "iPhone"}
    assert places.locate("PC")["device"] == "PC" and places.locate("Phone")["device"] == "iPhone"  # on the phone line: the one in the pocket
    places.spots["iPhone"]["at"] -= 3600
    assert places.locate("Phone")["device"] == "PC"
    del places.spots["PC"]
    assert places.locate("PC")["is_now"] is False and "vor 60 Minuten" in start.show_place("handy")
    face("/here", {"device": "iPhone"}, Origin=OWN)
    assert places.spots == {}


def test_jarvis_moves_the_map(face, accounts, world):
    with pytest.raises(ValueError):
        start.change_view("closer")  # nothing is open, so the words mean something else
    places.put("iPhone", 52.52, 13.4)
    said = start.show_place("restaurants in der nähe")
    assert said.startswith("Ich habe 2 gefunden. Nummer eins: Nah, 110 Meter, rund um die Uhr geöffnet") and world[0][1]["osm_tag"] == "amenity:restaurant"
    assert places.find("Nummer 2", None)[0]["name"] == "Weit" == places.find("zum zweiten", None)[0]["name"] and places.find("die erste", None)[0]["name"] == "Nah"
    assert start.change_view("satellite") and start.show_way("nummer 1", "bike").startswith("Nah in Weg 1, Berlin: 700 Meter, mit dem Rad etwa 8 Minuten. Zuerst Richtung Osten losfahren, dann nach 400 Meter links")
    assert [c["kind"] for c in face("/events")[1]["cards"]] == ["places", "view", "way"]
    assert face("/way", {"device": "iPhone", "lat": 52.6, "lon": 13.5}, Origin=OWN)[0] == 200 and start.cards[-1]["again"] and "13.5,52.6;13.4,52.521" in world[-1][0]
    assert face("/way", {"device": "iPhone", "lat": 1, "lon": 1})[0] == 403
    said = face("/show", {"kind": "map", "what": "", "how": "close"})[1]["result"]
    assert "Die Karte ist weg" in said and not start.on_map["open"]


@pytest.mark.parametrize("text, tool, args", [
    ("Zeig mir Restaurants in der Nähe", "show_place", {"what": "restaurants in der nähe", "many": True}),
    ("Zeig mir Berlin auf der Karte", "show_place", {"what": "berlin", "many": False}),
    ("Wo ist mein iPad?", "show_place", {"what": "ipad", "many": False}), ("Wo bin ich gerade?", "show_place", {}),
    ("Zoom näher ran", "change_view", {"view": "closer"}), ("Geh mal weiter raus", "change_view", {"view": "farther"}), ("Zeig es als Satellit", "change_view", {"view": "satellite"}),
    ("Mach die Karte in 3D", "change_view", {"view": "3d"}), ("Schließ die Karte", "change_view", {"view": "close"}), ("Starte die Navigation", "change_view", {"view": "follow"}),
    ("Wie komme ich zum Hauptbahnhof?", "show_way", {"to": "zum hauptbahnhof", "how": "foot"}), ("Führ mich mit dem Auto nach Köln", "show_way", {"to": "nach köln", "how": "car"}),
    ("Führ mich zu Nummer 2", "show_way", {"to": "zu nummer 2", "how": "foot"}), ("Zeig mir ein Bild vom Eiffelturm", "show_pictures", {"what": "Eiffelturm"}),
    ("Öffne YouTube auf dem iPad", "device", {"action": "open", "what": "youtube", "on": "ipad"}),
])
def test_places_pictures_and_devices_need_no_model(text, tool, args):
    assert understand(text)[:2] == (tool, args)


@pytest.mark.parametrize("text", ["Wo ist mein Ordner?", "Wie sieht mein Tag aus?", "Zeig mir das Wetter", "Wie komme ich an mehr Geld?", "Wie komme ich in die Einstellungen?", "Zeig mir meine Bilder"])
def test_other_questions_open_no_map(text):
    assert (understand(text) or ("",))[0] not in {"show_place", "show_way", "show_pictures", "change_view"}


def test_an_android_phone_is_steered_and_found(monkeypatch):
    sent = []

    def adb(*args, timeout=20):
        sent.append(args)
        if args == ("devices",):
            return "List of devices attached\nemulator-5554\tdevice\n192.168.1.5:5555\tdevice\n"
        if "uiautomator" in " ".join(args) or args[2] == "exec-out":
            return '<hierarchy><node text="Senden" clickable="true" bounds="[10,20][110,60]" /><node text="Hallo" clickable="false" bounds="[0,0][50,10]" /></hierarchy>'
        if "location" in args:
            return "last location=Location[gps 52.510000,13.390000 hAcc=12.0 et=+1d1h0m0s0ms alt=1.0]\n last=Location[network 52.500000,13.300000 hAcc=900.0 et=+2h0m0s0ms]"
        return "90600.5 1.0" if "/proc/uptime" in args else ""

    monkeypatch.setattr(mobile, "adb", adb)
    phone = {"address": "192.168.1.5:5555", "name": "Handy"}
    assert "Tapped Senden" in mobile.device("tap", "senden", "android", lambda: phone) and sent[-1][-2:] == ("60", "40") and sent[-1][1] == "192.168.1.5:5555"
    mobile.device("type", "a; reboot", "android", lambda: phone)
    assert "'" in sent[-1][-1]  # the phone's own shell gets it as one word
    lat, lon, accuracy, at = mobile.android_place(phone)
    assert (lat, lon, accuracy) == (52.51, 13.39, 12.0) and 590 < time.time() - at < 610
    with pytest.raises(ValueError):
        mobile.device("open", "youtube", "android", lambda: None)
    assert pc_actions.is_harmless("device", {"action": "open", "what": "youtube", "on": "ipad"}) and not pc_actions.is_harmless("device", {"action": "tap", "what": "Senden", "on": "android"})
    assert not pc_actions.is_harmless("device", {"action": "open", "what": "Haus aufschließen", "on": "ipad"})


PHONE_PAGE = """<hierarchy>
<node package="com.whatsapp" class="android.widget.EditText" resource-id="com.whatsapp:id/entry" text="" clickable="true" focused="true" password="false" bounds="[0,1800][800,1900]" />
<node package="com.whatsapp" class="android.widget.ImageButton" resource-id="com.whatsapp:id/send" text="" content-desc="Weiter" clickable="true" bounds="[900,1800][1000,2000]" />
<node package="com.whatsapp" class="android.widget.Button" text="Suche" clickable="true" bounds="[100,100][300,200]" /></hierarchy>"""
NOTICES = """  Notification List:
    NotificationRecord(0x0a: pkg=com.whatsapp user=UserHandle{0} id=1 flags=AUTO_CANCEL category=msg
      android.title=String (Mama)
      android.text=String (Kommst du
zum Essen?)
      android.x=Boolean (true)
    NotificationRecord(0x0b: pkg=com.whatsapp user=UserHandle{0} id=2 flags=0x200 category=msg
      android.title=String (WhatsApp)
      android.text=String (2 Chats)
    NotificationRecord(0x0c: pkg=com.google.android.gm user=UserHandle{0} id=3 flags=0x10
      android.title=String (Shop)
      android.text=SpannableString (Ihr Code ist 482913)
    NotificationRecord(0x0d: pkg=de.number26.android user=UserHandle{0} id=4 flags=0x10
      android.title=String (N26)
      android.text=String (Zahlung 12 Euro)
    NotificationRecord(0x0e: pkg=com.spotify.music user=UserHandle{0} id=5 flags=ONGOING_EVENT category=transport
      android.title=String (Lied)
"""


@pytest.fixture
def android(monkeypatch):
    """A pretended phone. says: what adb answers to a command that contains the words."""
    phone = type("Phone", (), {"says": {"devices": "192.168.1.5:5555\tdevice\n", "uiautomator": PHONE_PAGE}, "sent": [], "account": {"address": "192.168.1.5:5555", "name": "Handy"}})()

    def adb(*args, timeout=20):
        line = " ".join(args)
        phone.sent.append(line.removeprefix("-s 192.168.1.5:5555 shell "))
        return next((said for words, said in phone.says.items() if words in line), "")

    monkeypatch.setattr(mobile, "adb", adb)
    monkeypatch.setattr(mobile.time, "sleep", lambda _: None)
    phone.do = lambda action, what="": mobile.device(action, what, "android", lambda: phone.account)
    return phone


@pytest.mark.parametrize("text, action, what", [
    ("Stell den Wecker auf dem Handy auf 7:30 Uhr", "alarm", "07:30"), ("Stell am Handy einen Wecker für 6 Uhr", "alarm", "06:00"), ("Timer", None, None), ("Stell auf dem Handy einen Timer auf zehn Minuten", "timer", "600"),
    ("Taschenlampe an", "torch", "on"), ("Mach die Taschenlampe am Handy aus", "torch", "off"), ("Handy auf 40 Prozent", "volume", "40"), ("Mach das Handy lauter", "volume_up", ""), ("Wie viel Akku hat mein Handy noch?", "battery", ""),
    ("Lies meine Nachrichten vom Handy vor", "notifications", ""), ("Habe ich neue Nachrichten von Mama auf dem Handy?", "notifications", "mama"), ("Ruf Mama auf dem Handy an", "call", "mama"), ("Spiel Blinding Lights auf dem Handy", "music", "blinding lights"),
    ("Stell den Wecker am Handy auf Samstag 9 Uhr", None, None), ("Wo ist mein Handy?", None, None), ("Ruf mich auf dem Handy an", None, None), ("Stell den Wecker am Handy auf 7 Uhr dreißig", None, None), ("Lauter", None, None)])
def test_a_phone_obeys_at_once(text, action, what):
    tool, args, _ = understand(text) or ("", {}, "")
    assert (args["action"], args["what"]) == (action, what) if action else tool != "device"


def test_the_alarm_rings_on_the_day_that_was_meant():
    evening = datetime(2026, 12, 31, 20, 0)
    assert commands.alarm_time("wecker auf halb sieben", evening) == "06:30" and commands.alarm_time("wecker auf 7 uhr morgen", evening) == "07:00"
    assert commands.alarm_time("wecker auf 22 uhr morgen", evening) is None and commands.alarm_time("wecker auf 9 uhr abends", evening) == "21:00"


def test_the_phone_is_asked_for_what_it_can(android):
    assert "7:05" in android.do("alarm", "07:05 Mia's; reboot") and android.sent[-1].count("SET_ALARM") == 1 and "'Mia'\"'\"'s; reboot'" in android.sent[-1]
    android.says["SET_TIMER"] = "Error: Activity not started, unable to resolve Intent"
    assert "klingelt um" in android.do("timer", "600") and "SET_ALARM" in android.sent[-1]
    android.says["volume --stream 3 --get"] = "volume is 5 in range [0..15]"
    assert "40" in android.do("volume", "40") and android.sent[-1].endswith("--set 6")
    android.says["dumpsys battery"] = "  AC powered: true\n  level: 57\n"
    assert android.do("battery") == "Ihr Handy hat 57 Prozent und lädt, Sir."
    android.says["content query"] = "Row: 0 display_name=Mama, data1=+49 171 123\nRow: 1 display_name=Max Alt, data1=1234\nRow: 2 display_name=Max Neu, data1=5678\n"
    assert "Anrufen" in android.do("call", "mama") and android.sent[-1].endswith("tel:+49171123")
    with pytest.raises(ValueError, match="Max Alt, Max Neu"):
        android.do("call", "Max")
    for action, what in (("alarm", "25:00"), ("volume", "5; reboot"), ("torch", "maybe"), ("timer", "x")):
        with pytest.raises(ValueError):
            android.do(action, what)


@pytest.mark.parametrize("tile, taps", [('content-desc="Taschenlampe,Aus,Taste"', 1), ('content-desc="Taschenlampe,Ein,Taste"', 0), ('text="Taschenlampe" checkable="true" checked="true"', 0)])
def test_the_torch_is_only_switched_when_it_has_to_be(android, tile, taps):
    android.says["uiautomator"] = f'<hierarchy><node package="com.android.systemui" {tile} clickable="true" bounds="[0,0][20,20]" /></hierarchy>'
    assert "ist an" in android.do("torch", "on") and sum("input tap" in line for line in android.sent) == taps and "collapse" in android.sent[-1]


def test_notifications_are_read_without_codes_and_banks(android):
    android.says["dumpsys notification"] = NOTICES
    assert android.do("notifications") == "Whatsapp, Mama: Kommst du zum Essen? Gmail, Shop: ein Code, den ich nicht laut vorlese."
    assert "Mama" in android.do("notifications", "mama") and "nichts da" in android.do("notifications", "Papa")


def test_the_phone_keeps_its_secrets(android):
    android.says["uiautomator"] = PHONE_PAGE.replace("com.whatsapp", "com.paypal.android")
    for action in ("look", "tap", "type"):
        with pytest.raises(ValueError, match="Passwörter"):
            android.do(action, "Suche")
    android.says["uiautomator"] = PHONE_PAGE.replace('password="false"', 'password="true"')
    with pytest.raises(ValueError, match="selbst ein"):
        android.do("type", "geheim")
    android.says["uiautomator"] = PHONE_PAGE
    with pytest.raises(ValueError, match="full name|by that name"):
        android.do("tap", "Weiter")  # inside the app it is called send
    assert "Tapped Suche" in android.do("tap", "suche")


def test_the_phone_is_found_again_and_no_emulator_is_taken_for_it(android, monkeypatch):
    android.says["devices"] = "emulator-5554\tdevice\n"
    monkeypatch.setattr(mobile, "elsewhere", lambda: ["100.64.0.7:5555"])
    with pytest.raises(ValueError, match="no Android phone"):
        android.do("home")
    was = mobile.adb
    monkeypatch.setattr(mobile, "adb", lambda *args, timeout=20: android.says.update(devices="emulator-5554\tdevice\n100.64.0.7:5555\tdevice\n") or "" if args == ("connect", "100.64.0.7:5555") else was(*args))
    android.do("home")
    assert android.sent[-1] == "-s 100.64.0.7:5555 shell input keyevent 3"


def test_a_phone_in_another_network_is_connected_too(android, monkeypatch):
    android.says = {"devices": "emulator-5554\tdevice\nR58N\tdevice\n", "getprop": "SM-A536B\n", "ip route": "10.0.0.0/8 dev rmnet0 src 10.9.8.7\n"}
    monkeypatch.setattr(mobile, "elsewhere", lambda: ["100.64.0.7:5555"])
    was = mobile.adb

    def adb(*args, timeout=20):
        if args == ("connect", "10.9.8.7:5555"):
            raise mobile.subprocess.TimeoutExpired("adb", timeout)
        return "connected to 100.64.0.7:5555" if args == ("connect", "100.64.0.7:5555") else was(*args)

    monkeypatch.setattr(mobile, "adb", adb)
    assert mobile.android_account({}) == {"name": "SM-A536B", "address": "100.64.0.7:5555"} and "-s R58N tcpip 5555" in android.sent
    android.says["devices"] = "emulator-5554\tdevice\n"
    with pytest.raises(ValueError, match="kein Handy"):
        mobile.android_account({})


def test_on_the_phone_he_taps_what_the_phone_names(android, monkeypatch):
    picture = b"\x89PNG" + bytes(12) + (1000).to_bytes(4, "big") + (2000).to_bytes(4, "big")
    monkeypatch.setattr(mobile.subprocess, "run", lambda *args, **more: type("Done", (), {"stdout": picture}))
    monkeypatch.setattr(mobile, "program", lambda: "adb")
    monkeypatch.setattr(mobile.PhoneHands, "pause", dict.fromkeys(eyes.DOES, 0))
    log = seeing({"action": "click", "label": "suche", "x": 700, "y": 700}, {"action": "click", "label": "Pfeil", "x": 950, "y": 950})
    assert "brauche ich Ihr Ja" in log.eyes.start("Schreib Mama", mobile.PhoneHands(android.account))
    assert "Suche (200, 75)" in log.asked[0] and [line for line in android.sent if "tap" in line] == ["input tap 199 149"]
    android.says["dumpsys window"] = "mCurrentFocus=Window{1 u0 de.ingdiba.bankingapp/x.Main}"
    assert "fasse ich nicht an" in seeing().eyes.start("Sieh nach", mobile.PhoneHands(android.account))


def test_a_picture_is_looked_at_and_kept(face, accounts, tmp_path, monkeypatch):
    monkeypatch.setenv("OBSIDIAN_VAULT_PATH", str(tmp_path))
    monkeypatch.setattr(start, "see", lambda text, picture: "<think>hm</think>Ein Turm, Sir.")
    picture = start.base64.b64encode(b"\xff\xd8\xff rest").decode()
    assert face("/see", {"text": "Was ist das?", "picture": picture}, Origin=OWN)[1] == {"answer": "Ein Turm, Sir."}
    assert len(list((tmp_path / "raw" / "Jarvis" / "pictures").glob("*.jpg"))) == 1
    assert face("/see", {"text": "x", "picture": start.base64.b64encode(b"<svg>").decode()}, Origin=OWN)[0] == 400 and face("/see", {"text": "x", "picture": picture})[0] == 403


def test_the_window_he_changed_is_served_and_a_dead_one_goes_away(face, tmp_path, monkeypatch):
    faces = start.himself.Faces(tmp_path / "faces")
    monkeypatch.setattr(start, "faces", faces)
    timers = []
    monkeypatch.setattr(start.threading, "Timer", lambda wait, do, args: timers.append((do, args)) or start.threading.Thread(target=lambda: None))
    monkeypatch.setattr(start, "tell", lambda text: None)
    faces.prepare(tmp_path / "job")
    for name in ("orb.js", "index.html"):
        with (tmp_path / "job" / "ui" / name).open("a", encoding="utf-8") as file:
            file.write("\n<!-- zebra -->" if name.endswith("html") else "\n// zebra")
    faces.install(tmp_path / "job")
    assert face.raw("/orb.js").endswith("// zebra") and "zebra" not in face.raw("/core.js")
    assert "zebra" in face.raw("/") and "location.reload()" in face.raw("/")
    timers[0][0](*timers[0][1])  # it never asked for news
    assert faces.now()["number"] == 0 and "zebra" not in face.raw("/")
    faces.install(tmp_path / "job")
    face.raw("/")
    assert face("/events")[1]["face"] == faces.now()["number"] and faces.now()["is_sure"]


def test_only_his_own_window_paints_the_ball(face):
    assert face("/ball/frame", {"x": 1}, Origin="https://example.com")[0] == 403


def test_the_window_shows_a_skill_without_giving_it_anything(face, tmp_path, monkeypatch):
    monkeypatch.setattr(start, "own_skills", start.skills.Skills(tmp_path / "skills"))
    monkeypatch.setattr(start, "works_home", lambda: tmp_path / "works")
    assert start.about_himself("Mach die Lichterkette an") == "Lichterkette ist da, Sir." and [s["id"] for s in face("/events")[1]["skills"]] == ["lichterkette"]
    assert face("/skills/lichterkette/notes")[1] == {"notes": None}
    assert face("/skill", {"id": "lichterkette", "save": {"a": 1}}, Origin=OWN)[0] == 200 and face("/skills/lichterkette/notes")[1] == {"notes": {"a": 1}}
    assert face("/skill", {"id": "../../x", "save": 1}, Origin=OWN)[0] == 400 and face("/skill", {"id": "lichterkette", "save": 1}, Origin="null")[0] == 403  # a page cannot save for another one
    assert face("/skills/..%2F..%2Fconnect/page.html")[0] == 404 and face("/skills/new/../page.html")[0] == 404
    assert face("/ball", {"do": "small"}, Origin="null")[0] == 403
    said = start.about_himself("Wenn ich sage, ich gehe jetzt arbeiten, dann öffne Gmail und Spotify")
    done = []
    monkeypatch.setattr(start, "obey", lambda text: done.append(text) or "ok")
    monkeypatch.setattr(start.threading, "Thread", lambda target, args=(), **more: types.SimpleNamespace(start=lambda: target(*args)))
    assert "Notiert" in said and start.about_himself("Ich gehe jetzt arbeiten") and done == ["öffne Gmail", "öffne Spotify"]
    assert "Vergessen" in start.about_himself("Vergiss den Ablauf arbeiten") and start.about_himself("Ich gehe jetzt arbeiten") is None


def test_the_model_reaches_himself(face, monkeypatch):
    painted = []
    monkeypatch.setattr(start, "paint", lambda *a, **more: painted.append((a, more)) or "Ich male es, Sir.")
    assert face("/do", {"what": "picture", "how": "ein Hund"})[1]["result"] == "Ich male es, Sir." and painted[0][0][:2] == ("ein Hund", "picture")
    assert "8,05" in face("/do", {"what": "fact", "how": "5 Meilen in Kilometer"})[1]["result"] and face("/do", {"what": "fact", "how": "x"})[1]["result"].startswith("Failed")
    assert face("/do", {"what": "window", "how": "tanz"})[1]["result"].startswith("Failed") and face("/do", {"what": "fact", "how": "x"}, Origin="https://evil.example")[0] == 403


def test_he_says_once_when_something_hangs(monkeypatch):
    said, rounds = [], iter([{}, {"Spiel": "Es hängt."}, {"Spiel": "Es hängt."}, {"Spiel": "Es hängt."}])
    monkeypatch.setattr(start, "tell", lambda text, **more: said.append((text, more)))
    monkeypatch.setattr(start, "troubles", lambda: next(rounds))
    monkeypatch.setattr(start.Shoulder, "look", lambda self, now: "")
    monkeypatch.setattr(start.time, "sleep", lambda seconds: None)
    with pytest.raises(StopIteration):  # the rounds are over
        start.watch()
    assert said == [("Es hängt.", {"ask": True})]


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_on_the_way():
    script = f"""
import assert from "node:assert";
import {{ along, createGuide, createWatch }} from {json.dumps((Path(start.__file__).parent / "ui" / "way.js").as_uri())};
const line = [[52.52, 13.4], [52.52, 13.403], [52.522, 13.403]], said = [];
const half = along({{ lat: 52.52, lon: 13.4015 }}, line);
assert(half.off < 1 && Math.abs(half.left - 324) < 8 && Math.abs(half.bearing - 90) < 1 && half.rest.length === 3, JSON.stringify(half));
assert(along({{ lat: 52.521, lon: 13.4 }}, line).off > 100);
const steps = [{{ text: "los", lat: 52.52, lon: 13.4 }}, {{ text: "links", lat: 52.52, lon: 13.403 }}, {{ text: "da", lat: 52.522, lon: 13.403 }}];
const guide = () => createGuide({{ line, steps, how: "foot" }}, {{ onStep: (t) => said.push(t), onArrive: (t) => said.push("Ziel " + t), onLost: () => said.push("lost") }});
let go = guide();
for (const [lat, lon] of [[52.52, 13.401], [52.52, 13.4029], [52.521, 13.403], [52.5219, 13.403], [52.522, 13.403]]) go({{ lat, lon }});
go = guide();
for (let i = 0; i < 5; i++) go({{ lat: 52.525, lon: 13.4 }});
assert.deepEqual(said, ["links", "Ziel da", "lost"]);
const stops = [], watch = createWatch({{ onStop: (m) => stops.push(m) }});
for (let t = 0; t < 900; t += 15) watch({{ lat: 52.52, lon: 13.4 }}, t); // at home, never on the way
for (let i = 1; i < 8; i++) watch({{ lat: 52.52, lon: 13.4 + i * 0.001 }}, 900 + i * 60);
for (let t = 0; t < 900; t += 15) watch({{ lat: 52.52, lon: 13.407 }}, 1400 + t);
assert.deepEqual(stops, [3]);
"""
    done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_the_device_goes_on_without_the_pc():
    script = """
import assert from "node:assert";
const kept = new Map(), sent = [];
globalThis.caches = { open: async () => ({ match: async (k) => kept.get(k)?.clone(), put: async (k, v) => { kept.set(k, v); }, delete: async (k) => kept.delete(k) }) };
let says = "", refused = 0;
const house = (name, lon, id) => ({ geometry: { coordinates: [lon, 52.52] }, properties: { name, street: "Weg", housenumber: "1", city: "Berlin", osm_type: "N", osm_id: id } });
globalThis.fetch = async (url, options = {}) => {
  sent.push([String(url), options]);
  const ok = (value) => new Response(JSON.stringify(value));
  if (refused) return new Response("{}", { status: refused });
  if (url.endsWith("/models")) return ok({ data: [{ id: "models/gemini-flash-latest" }, { id: "models/gemini-2.5-pro" }] });
  if (url.includes(":generateContent")) return ok({ candidates: [{ content: { parts: [{ text: "secret", thought: true }, { text: "Es regnet, Sir." }] } }] });
  if (url.includes("/chat/completions")) return ok({ choices: [{ message: { content: says } }] });
  if (url.includes("photon")) return ok({ features: url.includes("osm_tag") ? [house("Fern", 13.42, 2), house("Nah", 13.401, 1)] : [house("Haus", 13.4, 3)] });
  const at = (min) => new Date(Date.now() + min * 60000).toISOString();
  if (url.includes("v5/plan")) return ok({ itineraries: [{ duration: 600, endTime: at(20), legs: [{ mode: "SUBURBAN", displayName: "S5", headsign: "Ost", from: { name: "Zoo", lat: 52.5, lon: 13.3 }, to: { name: "Alex", lat: 52.52, lon: 13.41 },
    startTime: at(5), scheduledStartTime: at(5), endTime: at(20), legGeometry: { points: "_p~iF~ps|U", precision: 5 } }] }] });
  if (url.includes("stoptimes")) return ok({ stopTimes: [{ mode: "BUS", displayName: "100", headsign: "Alex", place: { name: "Zoo", departure: at(4) } }] });
  if (url.includes("overpass")) return ok({ elements: [{ type: "node", id: 1, tags: { opening_hours: "Mo-Su 08:00-20:00; PH off" } }] });
  if (url.includes("routing")) return ok({ routes: [{ distance: 1520, duration: 600, geometry: { coordinates: [[13.4, 52.52], [13.42, 52.52]] }, legs: [{ steps: [
    { maneuver: { type: "depart", bearing_after: 90, location: [13.4, 52.52] }, name: "Hauptstraße", distance: 200 },
    { maneuver: { type: "turn", modifier: "left", location: [13.41, 52.52] }, name: "Lindenweg", distance: 1320 }, { maneuver: { type: "arrive", location: [13.42, 52.52] }, distance: 0 }] }] }] });
  throw new Error(url);
};
const { answer, unsent } = await import(AWAY);
const post = async (path, body) => (await answer(path, new Request("http://x" + path, { method: "POST", body: JSON.stringify(body) }))).json();
const get = async (path) => (await answer(path, new Request("http://x" + path))).json();
const ask = async (words, reply) => { says = reply; return (await post("/v1/chat/completions", { messages: [{ role: "user", content: words }] })).choices[0].message.content; };
const cards = async () => (await get("/events")).cards;

assert.match((await post("/v1/chat/completions", { messages: [{ role: "user", content: "Hallo" }] })).detail, /Verbinden/);
assert.match((await post("/connect", { mind: { new: { text: "hallo" } } })).problem, /Schlüssel/);
const key = "AIza" + "x".repeat(35);
refused = 400;
assert.match((await post("/connect", { mind: { new: { text: key } } })).problem, /nimmt diesen Schlüssel nicht an/);
refused = 0;
assert.deepEqual(await post("/connect", { mind: { new: { text: "key: " + key } } }), { ok: true });
const { minds } = await get("/connect");
assert.equal(minds[0].model, "gemini-flash-latest");
assert(!JSON.stringify(minds).includes(key));

assert.match(await ask("Apotheken hier", "[orte: Apotheken | amenity:pharmacy]"), /weiß gerade nicht, wo Sie sind/);
await post("/here", { device: "iPhone", lat: 52.52, lon: 13.4, accuracy: 9 });
assert.match(await ask("Fahr mich", "[weg: Haus | transit]"), /^Haus: ab Zoo um \\d\\d:\\d\\d S5 Richtung Ost bis Alex\\. Sie sind um/);
assert.equal((await cards()).at(-1).how, "transit");
assert.match(await ask("Was fährt hier?", "[abfahrten]"), /^Ab Zoo: \\d\\d:\\d\\d Bus 100 nach Alex\\.$/);
assert.match(await ask("Apotheken hier", "Sofort.\\n[orte: Apotheken | amenity:pharmacy]"), /^Ich habe 2 gefunden. Nummer eins: Nah, 70 Meter/);
assert.equal((await cards()).at(-1).places[0].hours, "Mo-So 08:00-20:00; Feiertag zu");
assert.equal(await ask("Führ mich zu Nummer 2", "[weg: Nummer 2 | foot]"), "Fern: 1,5 Kilometer, zu Fuß etwa 10 Minuten. Zuerst Richtung Osten losgehen auf Hauptstraße, dann nach 200 Meter links abbiegen auf Lindenweg.");
const way = (await cards()).at(-1);
assert(way.kind === "way" && way.device === "iPhone" && way.steps.length === 3 && way.line[1][1] === 13.42);
await post("/way", { device: "iPhone", lat: 52.521, lon: 13.4 });
assert.equal((await cards()).at(-1).again, true);
assert.equal(await ask("Merk dir das", "[merken: Der Hund heißt Balu.]"), "Sehr wohl, Sir.");
await ask("Wie heißt er?", "Balu, Sir.");
assert.match(sent.at(-1)[1].body, /Der Hund heißt Balu/);
assert.equal(await ask("Wie wird das Wetter?", ""), "Es regnet, Sir.");
assert.match(sent.at(-1)[1].body, /The user is at: Weg 1, Berlin/);
assert(sent.every(([url, { body }]) => !url.includes(key) && !String(body).includes(key))); // only ever in a header

let given = [];
await unsent(async (talks) => { given = talks; return { ok: false }; });
assert.equal(given.length, 8);
await unsent(async () => ({ ok: true }));
await unsent(async () => { throw new Error("sent twice"); });
""".replace("AWAY", json.dumps((Path(start.__file__).parent / "ui" / "away.js").as_uri())).replace("\\\\n", "\\n")
    done = subprocess.run(["node", "--input-type=module", "-e", script], capture_output=True, text=True)
    assert done.returncode == 0, done.stderr


def test_talks_without_the_pc_come_into_the_vault(tmp_path):
    remember.talk(tmp_path, "iPhone ohne PC", "Wo bin ich?", "In Berlin, Sir.", at=1767225600)
    note, = (tmp_path / "raw" / "Jarvis").iterdir()
    assert note.name.startswith(("2025-12-31", "2026-01-01")) and "iPhone ohne PC" in note.read_text(encoding="utf-8")


class Hands:
    """A pretended screen for eyes.py. may(): "Kaufen" needs a yes."""

    name, place, opens, pause = "pc", "computer", "an address", dict.fromkeys(eyes.DOES, 0)

    def __init__(self, title="Shop"):
        self.title, self.done, self.moved = title, [], False

    def front(self):
        return self.title

    def taken(self):
        return self.moved

    def shot(self):
        return b"picture"

    def same(self, before):
        return self.done[-1][0] == "scroll_down"

    def may(self, action, label, text):
        return label != "Kaufen"

    def do(self, action, x, y, text):
        if text == "broken":
            raise ValueError("no such key")
        self.done.append((action, x, y, text))


def seeing(*steps):
    """Eyes whose model answers with these steps, and what was asked, told and put to the user."""
    log = types.SimpleNamespace(asked=[], told=[], first=[])
    plan = iter(steps)

    def think(messages, shape):
        log.asked.append(messages[-1]["content"])
        return {"sees": "Eine Seite", "found": "", "label": "", "x": 500, "y": 500, "text": "", "risky": False, **next(plan)}

    log.eyes = eyes.Eyes(think, lambda text, asks: log.told.append((text, asks)), lambda *step: log.first.append(step))
    return log


def test_he_works_by_looking():
    hands, log = Hands(), seeing({"action": "click", "label": "Suche", "x": 100, "y": 200}, {"action": "keys", "text": "broken"}, {"action": "click", "label": "weg", "x": 4000}, {"action": "scroll_down", "found": "330 m, Wikipedia"}, {"action": "done", "text": "330 Meter, Sir."})
    assert log.eyes.start("Wie hoch ist er?", hands) == "Say this to the user: 330 Meter, Sir." and log.eyes.status() is None
    assert hands.done == [("click", 100, 200, ""), ("scroll_down", 500, 500, "")]
    assert "keys broken: failed, no such key" in log.asked[-1] and "x and y must be" in log.asked[-1] and "scroll_down: nothing on the screen changed | found: 330 m, Wikipedia" in log.asked[-1]


def test_working_by_sight_stays_careful():
    for hands, step in ((Hands(), {"action": "click", "label": "Kaufen"}), (Hands(), {"action": "click", "label": "Los", "risky": True}), (Hands("WhatsApp"), {"action": "keys", "text": "enter"})):
        log = seeing(step)
        assert "brauche ich Ihr Ja" in log.eyes.start("Mach das", hands) and hands.done == [] and log.first[0][:2] == ("Mach das", "pc")
    hands, log = Hands(), seeing({"action": "click", "label": "Kaufen"}, {"action": "click", "label": "Kaufen"})
    assert "Ihr Ja" in log.eyes.start("Kauf es", hands, allowed="Kaufen") and len(hands.done) == 1  # one yes is for one step
    hands = Hands()
    hands.moved = True
    assert "Maus genommen" in seeing().eyes.start("x", hands)
    assert "nicht weiter" in seeing(*[{"action": "click", "label": "tot"}] * 6).eyes.start("x", Hands())
    assert not pc_actions.is_harmless("pc_see", {"task": "x", "on": "pc", "allowed": "Kaufen"}) and pc_actions.is_harmless("pc_see", {"task": "x", "on": "pc"})
    with pytest.raises(ValueError, match="Apple"):
        pc_actions.pc_see("x", "ipad")


def test_long_work_at_the_screen_goes_on_and_can_be_stopped():
    log = seeing(*[{"action": "wait", "text": str(n)} for n in range(30)])
    hands = Hands()
    hands.pause = {"wait": 0.05}
    assert log.eyes.start("Such lange", hands, patience=0.1).startswith("You are working") and log.eyes.status()["step"] == "Eine Seite"
    assert log.eyes.start("Noch etwas", hands).startswith("Failed") and log.eyes.stop()
    for _ in range(100):
        if log.told:
            break
        time.sleep(0.02)
    assert log.told == [("Ich habe aufgehört, Sir.", False)] and log.eyes.status() is None


def test_a_picture_file_from_pixels():
    Image = pytest.importorskip("PIL.Image")
    picture = Image.open(io.BytesIO(eyes.png(4, 2, bytes(range(24)))))
    assert picture.size == (4, 2) and picture.getpixel((1, 0)) == (3, 4, 5) and picture.getpixel((3, 1)) == (21, 22, 23)


def test_keys_to_hold_are_understood():
    for said, wanted in {"Halt W gedrückt.": ("w", 600), "Jarvis, halte bitte die Leertaste fünf Sekunden gedrückt": ("space", 5), "Halt W und Shift gedrückt für 2 Minuten": ("w+shift", 120),
                         "Halt die Pfeiltaste nach links gedrückt": ("left", 600), "Halt die linke Maustaste 10 Sekunden lang gedrückt": ("mouseleft", 10), "Halte die Taste A gedrückt, bis ich stopp sage": ("a", 600)}.items():
        assert commands.held_keys(said) == wanted, said
    for said in ("Halt den Termin fest", "Halte das mal fest", "Halt mich auf dem Laufenden", "Halt W viele Sekunden gedrückt", "Stopp"):
        assert commands.held_keys(said) is None, said


@pytest.fixture
def board(monkeypatch):
    """A pretended keyboard: which keys are down, and which window is in front."""
    state = types.SimpleNamespace(down=[], front=7)

    def move(keys, up=False):
        for key in keys:
            if up:
                state.down.remove(key)
            elif key not in state.down:
                state.down.append(key)

    monkeypatch.setattr(pc_windows, "move", move)
    monkeypatch.setattr(pc_windows, "front_window", lambda: state.front)
    yield state
    pc_windows.grip.release()
    until(lambda: not pc_windows.grip.is_watched)


def until(what):
    for _ in range(100):
        if what():
            return True
        time.sleep(0.02)
    return False


def test_held_keys_always_come_up_again(board):
    grip = pc_windows.Grip()
    grip.hold({0x57: 60, 0x10: 60}, 7)
    grip.hold({0x57: 60, 0x41: 60}, 7)
    assert board.down == [0x57, 0x41] and grip.release() and board.down == [] and not grip.release()
    grip.hold({0x57: 60, 0x41: 0.1}, 7)
    assert until(lambda: board.down == [0x57])  # each has its own time
    board.front = 8
    assert until(lambda: not board.down) and until(lambda: not grip.is_watched)


def test_a_key_is_held_by_order_and_let_go_by_stop(board, monkeypatch):
    window = {"handle": 7, "title": "Rennen", "class": "UnrealWindow"}
    monkeypatch.setattr(pc_windows, "focus", lambda handle: None)
    assert "held down in Rennen" in pc_actions.pc_keys("w+shift", window, seconds="60") and board.down == [0x57, 0x10]
    monkeypatch.setattr(start, "about_minds", lambda text: None)
    assert start.obey("Stopp!") == "Losgelassen, Sir." and board.down == []
    assert pc_actions.is_harmless("pc_keys", {"keys": "w", "seconds": "5"}, window) and not pc_actions.is_harmless("pc_keys", {"keys": "mouseleft"}, window)
    assert pc_actions.describe("pc_keys", {"keys": "w", "seconds": "5"}, window)["detail"].startswith("w")


PLAN = {"me": "the red car", "goal": "", "danger": "", "left": "left", "right": "right", "up": "", "down": "", "forward": "", "dodge": "", "use": "", "always": []}


def test_a_look_at_a_live_game_is_read():
    assert games.boxes("A [100,800,160,900] B none C [500, 200, 560, 260]") == {"a": (100, 800, 160, 900), "b": None, "c": (500, 200, 560, 260)}
    assert games.boxes("a: [1,2,3,4]")["b"] is None and games.boxes("A none B none C none")["a"] is None and games.boxes("A [5,5,5,9]")["a"] is None
    assert games.boxes("A [1,2,3,4] C [1,2,3,4]")["c"] is None  # one thing taken for two
    for line in ("", "I see a car", "A is there"):
        with pytest.raises(ValueError):
            games.boxes(line)


def test_the_pilot_presses_the_right_keys():
    def keys(a, b=None, c=None, **more):
        return games.Pilot({**PLAN, **more}).keys({"a": a, "b": b, "c": c}, 100, 0)

    car = (450, 800, 510, 900)
    assert [*keys(car, c=(450, 300, 520, 400))] == ["right"] and [*keys(car, c=(420, 300, 490, 400))] == ["right"] and [*keys(car, c=(480, 300, 550, 400))] == ["left"]
    assert keys(car, c=(700, 300, 770, 400)) == {} and keys(car) == {} and keys(None) == {}
    assert [*keys((40, 800, 100, 900), c=(70, 300, 140, 400))] == ["right"]  # away from it would be out of the picture
    assert [*keys(car, b=(700, 300, 750, 350))] == ["right"] and [*keys(car, b=(100, 300, 150, 350), always=["w"])] == ["w", "left"]
    far, near = (700, 800, 740, 900), (560, 800, 600, 900)
    assert keys(car, c=far, dodge="space") == {} and [*keys(car, c=near, dodge="space")] == ["space"]
    view = {"me": "", "left": "turnleft", "right": "turnright", "use": "mouseleft"}
    assert [*keys(None, b=(700, 450, 760, 550), **view)] == ["turnright"] and "mouseleft" in keys(None, b=(480, 450, 540, 550), **view)
    short, long = keys(car, b=(500, 300, 550, 350))["right"], keys(car, b=(800, 300, 850, 350))["right"]
    assert short < 0.2 < long  # as long as the way is


def rush(plan, things, seconds=40, late=0.7):
    """A pretended game: things fall, the eyes are late and a little wrong. Returns how many were touched, of how many."""
    import random

    dice, pilot, me, wait, down, pictures = random.Random(4), games.Pilot(plan), 500.0, 0.0, {}, []
    falling, touched, passed = [], 0, 0
    for tick in range(int(seconds * 50)):
        now = tick / 50
        if tick % things == 0:
            falling.append([dice.uniform(330, 670), 0.0])
        for thing in falling:
            thing[1] += 200 / 50  # five seconds from top to bottom
        for thing in [t for t in falling if t[1] > 850]:
            falling.remove(thing)
            passed += 1
            touched += abs(thing[0] - me) < 30 + 40
        me += (down.get("right", 0) > now) * 9 - (down.get("left", 0) > now) * 9
        me = min(700, max(300, me))
        if now >= wait:
            if pictures:
                seen, taken = pictures.pop()
                down = {key: now + s for key, s in pilot.keys(seen, taken, now - taken).items()}
            nearest = max(falling, key=lambda t: t[1], default=None)

            def box(x, y, w, h):
                x, y = x + dice.uniform(-15, 15), y + dice.uniform(-15, 15)
                return x - w / 2, y - h / 2, x + w / 2, y + h / 2

            pictures.append(({"a": box(me, 850, 60, 120), "b": None, "c": None, plan["name"]: nearest and box(*nearest, 80, 100)}, now))
            wait = now + late
    return touched, passed


def test_the_pilot_plays_although_he_sees_late():
    hit, rocks = rush({**PLAN, "name": "c"}, 125)
    caught, apples = rush({**PLAN, "name": "b"}, 125)
    assert rocks == apples > 10 and hit <= rocks * 0.15 and caught >= apples * 0.85, (hit, caught, apples)


class GameHands(Hands):
    keys = games.PLAYABLE

    def __init__(self, title="Rennen"):
        super().__init__(title)
        self.held, self.seen, self.away = {}, [], False

    def grab(self):
        self.seen.append("grab")

    def is_away(self):
        return self.away

    small = None

    def glance(self):
        return b"small"

    def movement(self):
        return 0

    def steer(self, keys):
        self.held = keys
        self.seen.append([*keys])

    def let_go(self):
        self.held = {}


@pytest.fixture
def no_trying(monkeypatch, tmp_path):
    monkeypatch.setattr(games, "try_keys", lambda hands, measure, stopped: {})
    monkeypatch.setattr(games, "openjarvis_home", lambda: tmp_path)
    return tmp_path / "games"


def test_he_plays_live_and_lets_go(no_trying):
    def play(lines, *steps, hands=None):
        hands, log, lines = hands or GameHands(), seeing(*steps), iter(lines)

        log.rules = []

        def glance(messages):
            if "C:" not in messages[0]["content"]:  # where he himself is, once at the beginning
                return "A [450,800,510,900]"
            log.rules.append(messages[0]["content"])
            line = next(lines)
            if line == "away":
                hands.away = True
                line = "A none"
            if isinstance(line, Exception):
                raise line
            return line

        log.eyes.glance = glance
        said = log.eyes.start("Spiel das Rennen für mich", hands)
        for file in no_trying.glob("*"):
            file.unlink()
        assert hands.held == {}
        return said, hands, log

    live = {"action": "live", "text": "arrows steer the red car"}, {**PLAN, "danger": "the blue rock"}
    learned = {**PLAN, "danger": "the blue rock", "points": 0, "lesson": "Go aside sooner."}
    rock, gone = "A [450,800,510,900] C [440,300,510,400]", ["A none B none C none"] * 4
    said, hands, log = play([rock, OSError("busy"), "nonsense", "A [450,800,510,900] C none", *gone], *live, learned, {"action": "done", "text": "Zweiter Platz, Sir."})
    rules = log.rules[0]
    assert "C: the blue rock" in rules and "B:" not in rules and rules.endswith("A [x1,y1,x2,y2] C [x1,y1,x2,y2]")
    assert "Zweiter Platz" in said and hands.seen[:5] == ["grab", ["right"], [], [], []] and "it is not running" in log.asked[-1] and "Lesson: Go aside sooner." in log.asked[-1]
    assert "gebe Ihnen das Spiel" in play([rock, "away", "never asked"], *live)[0]
    assert "Betrug" in play([], hands=GameHands("VALORANT"))[0]
    assert "nicht in den Griff" in play(gone * 5, *live, learned, *[live[0], learned] * 4)[0]
    assert "not running" in play([rock] * 9, *live, learned, {"action": "done"})[2].asked[-1]  # nothing moves any more


def scene(yaw=0.0, near=1.0):
    """A pretended 3D view of pillars, turned and gone ahead."""
    rows = [[600] * games.WIDE for _ in range(games.HIGH)]
    for at, height, shade in ((-30, 20, 50), (-8, 12, 200), (12, 24, 120), (33, 15, 0)):
        for x in range(games.WIDE):
            if abs((x - games.WIDE / 2) / near - at + yaw) < 3:
                for y in range(games.HIGH):
                    if abs(y - games.HIGH / 2) < height * near / 2:
                        rows[y][x] = shade
    return rows


def test_he_sees_what_a_key_does():
    assert [games.drift(scene(), view) for view in (scene(8), scene(-8), scene(near=1.16), scene(near=1 / 1.16), scene())] == ["right", "left", "ahead", "back", ""]
    assert games.changed(scene(), scene()) == 0 < games.changed(scene(), scene(8))
    grey = games.small(bytes([10, 20, 30]) * (192 * 108), 192, 108)
    assert len(grey) == games.HIGH and {n for row in grey for n in row} == {60}


def test_he_tries_the_keys_of_a_new_game():
    state = types.SimpleNamespace(yaw=0.0, near=1.0)

    class Hands3D(GameHands):
        def steer(self, keys):
            state.yaw += 8 * (("d" in keys) - ("a" in keys))
            state.near *= 1.16 if "w" in keys else 1

    hands = Hands3D()

    def measure():
        hands.small = scene(state.yaw, state.near)
        return {"a": None}

    stopped = types.SimpleNamespace(is_set=lambda: False, wait=lambda seconds: None)
    effects = games.try_keys(hands, measure, stopped)
    assert {k: v for k, v in effects.items() if v != "nothing"} == {"a": "left", "d": "right", "w": "ahead", "me": "never seen"}
    plan = games.with_effects({**PLAN, "forward": "up"}, effects)
    assert (plan["left"], plan["right"], plan["forward"]) == ("a", "d", "w")
    assert games.with_effects({**PLAN, "me": "a red ball", "goal": "red balls"}, {})["me"] == "" and games.with_effects({**PLAN, "goal": "red balls"}, {})["me"] == "the red car"


def test_a_plan_is_put_right():
    plan = games.with_effects({**PLAN, "me": "", "goal": "red balls", "danger": "empty", "left": "left", "forward": ""}, {"a": "left", "d": "right", "w": "nothing", "left": "nothing", "right": "nothing"})
    assert (plan["danger"], plan["left"], plan["right"], plan["forward"]) == ("", "a", "d", "w")
    plan = games.with_effects({**PLAN, "me": "view", "left": "a", "right": "d", "forward": "up"}, {"a": "left", "d": "right", "w": "nothing", "up": "nothing"})
    assert (plan["me"], plan["forward"]) == ("", "w")
    assert games.with_effects({**PLAN, "me": ""}, {"left": "left", "right": "right", "up": "nothing"})["forward"] == "up"
    plan = games.with_effects({**PLAN, "me": "", "left": "left", "right": "right", "forward": "w"}, {"a": "something", "d": "right", "left": "nothing", "right": "nothing"})
    assert (plan["left"], plan["right"]) == ("a", "d")  # the partner of the key that was found, not of the one that was assumed
    assert games.with_effects({**PLAN, "left": "a"}, {"right": "right", "left": "nothing", "a": "nothing"})["left"] == "left"
    assert games.with_effects({**PLAN, "me": ""}, {"w": "ahead", "left": "nothing", "right": "nothing"})["left"] == "turnleft"


def test_he_turns_back_from_an_edge():
    pilot, road = games.Pilot({**PLAN, "danger": "the rock"}), {"b": None}
    edge = (710, 800, 770, 900)
    assert [*pilot.keys({**road, "a": edge, "c": (655, 300, 725, 400)}, 1, 0)] == ["right"]
    pilot.keys({**road, "a": edge, "c": (655, 350, 725, 450)}, 2, 0)
    assert [*pilot.keys({**road, "a": edge, "c": (655, 400, 725, 500)}, 3, 0)] == ["left"]


def test_chance_is_not_taken_for_a_key():
    import random

    dice, place, hands = random.Random(2), types.SimpleNamespace(x=500), GameHands()

    def steer(keys):
        place.x += 120 * (("right" in keys) - ("left" in keys))

    def measure():
        wrong = dice.choice([0, 0, 0, 200])  # the eyes are far off now and then
        return {"a": (place.x + wrong, 800, place.x + wrong + 60, 900)}

    hands.steer = steer
    effects = games.try_keys(hands, measure, types.SimpleNamespace(is_set=lambda: False, wait=lambda seconds: None))
    assert effects["left"] == "left" and effects["right"] == "right" and sum(v != "nothing" for v in effects.values()) <= 4 and games.with_effects({**PLAN, "forward": "w"}, effects)["forward"] == ""
    pilot = games.Pilot({**PLAN, "goal": "the ball"})
    pilot.keys({"a": (450, 800, 510, 900), "b": (600, 100, 650, 150), "c": None}, 1, 0)
    assert [*pilot.keys({"a": (600, 200, 650, 250), "b": (450, 800, 510, 900), "c": None}, 2, 0)] == ["right"]  # the two names were mixed up


def test_he_finds_his_way_in_three_dimensions():
    import random

    dice, pilot = random.Random(3), games.Pilot({**PLAN, "me": "", "goal": "the red ball", "left": "a", "right": "d", "forward": "w"})
    x = y = yaw = 0.0
    ball, got, now, pressed = (6.0, 6.0), 0, 0.0, {}
    while now < 180:  # a look every 0.9 seconds
        way = math.atan2(ball[0] - x, ball[1] - y) - yaw
        way, far = (way + math.pi) % (2 * math.pi) - math.pi, math.dist((x, y), ball)
        box = None
        if abs(way) < 0.7:
            middle, size = 500 + math.tan(way) * 600 + dice.uniform(-15, 15), 600 / max(0.5, far)
            box = middle - size / 2, 500 - size / 2, middle + size / 2, 500 + size / 2
        coming = pilot.keys({"a": None, "b": box, "c": None}, now, 0.9)
        for _ in range(45):  # the keys of the look before still work while he looks
            yaw += 0.02 * 1.2 * ((pressed.get("d", 0) > 0) - (pressed.get("a", 0) > 0))
            if pressed.get("w", 0) > 0:
                x, y = x + math.sin(yaw) * 0.06, y + math.cos(yaw) * 0.06
            pressed = {k: s - 0.02 for k, s in pressed.items()}
            if math.dist((x, y), ball) < 0.8:
                got, ball = got + 1, (dice.uniform(-8, 8), dice.uniform(-8, 8))
        now, pressed = now + 0.9, coming
    assert got >= 8 and got * 0.7 <= pilot.reached <= got, (got, pilot.reached)


def test_he_learns_from_every_round(tmp_path):
    def think(answer):
        return lambda messages, shape: asked.append(messages[0]["content"]) or {**PLAN, **answer}

    asked, game = [], games.Experience("Rennen 3D - 60 FPS", tmp_path)
    assert game.plan is None
    game.effects = {"a": "left", "left": "nothing"}
    good = {**PLAN, "danger": "the blue rock"}
    assert game.learn(think({"points": 50, "lesson": "Good.", "danger": "the wall"}), "x", good, 30, "over", b"") == "Good."
    again = games.Experience("Rennen 3D - 58 FPS", tmp_path)  # the next day
    assert again.plan["danger"] == "the wall" and again.plan["left"] == "a" and again.rounds == 1
    again.learn(think({"points": 3, "lesson": "Worse.", "danger": "the sky"}), "x", again.plan, 9, "over", b"")
    again.learn(think({"points": 2, "lesson": "Worse again.", "danger": "the sun"}), "x", again.plan, 8, "over", b"")
    assert "50 points, 0 goals reached: Good." in asked[-1] and again.plan == good  # back to what worked


def test_a_goal_that_works_is_not_turned_round(tmp_path):
    game, plan = games.Experience("Wiese", tmp_path), {**PLAN, "me": "", "goal": "red balls", "forward": "w"}
    asked = lambda messages, shape: {**PLAN, "goal": "avoid red balls", "danger": "red balls", "points": 0, "lesson": "Do not touch."}  # noqa: E731
    game.learn(asked, "x", plan, 60, "time", b"", reached=10)
    assert (game.plan["goal"], game.plan["danger"]) == ("red balls", "")


def test_stop_ends_a_live_game_at_once(no_trying):
    hands, log = GameHands(), seeing({"action": "live", "text": "w drives"}, {**PLAN, "always": ["w"]}, {"action": "wait"})
    count = iter(range(1000))

    def glance(messages):
        time.sleep(0.02)
        return f"A [450,{next(count)},510,1000]"

    log.eyes.glance = glance
    assert log.eyes.start("Spiel das Rennen für mich", hands, patience=0.2).startswith("You are working") and [*hands.held] == ["w"] and log.eyes.stop()
    assert until(lambda: log.told) and log.told == [("Ich habe aufgehört, Sir.", False)] and hands.held == {}


def test_the_order_to_play_what_is_on_the_screen():
    for said in ("Spiel Solitär für mich", "Spiel das Spiel auf dem Bildschirm", "Jarvis, spiel mal das Spiel weiter", "Übernimm das Spiel"):
        assert start.PLAY_FOR_ME.fullmatch(said), said
    assert not start.PLAY_FOR_ME.fullmatch("Spiel Blinding Lights") and not start.PLAY_FOR_ME.fullmatch("Spiel das neueste Video von Kurzgesagt")


class Kitchen:
    """A small 3D game: w walks, the mouse turns, f takes the cup at the shelf and fills it at the machine. Its clock runs only when somebody waits."""

    def __init__(self):
        self.x = self.y = self.yaw = 0.0
        self.things = {"the shelf": (6.0, 2.0), "the machine": (-5.0, 5.0)}
        self.hidden = []
        self.has, self.made, self.now, self.keys, self.menu, self.log = False, 0, 0.0, {}, False, []
        self.title, self.held, self.before, self.mouse = "Kitchen", {}, None, False
        self.stopped = types.SimpleNamespace(is_set=lambda: False, set=lambda: None, wait=self.run)

    def run(self, seconds):
        for _ in range(round(seconds / 0.02)):
            self.now += 0.02
            self.keys = {k: s - 0.02 for k, s in self.keys.items() if s > 0.02}
            if "w" in self.keys:
                to = self.x + math.sin(self.yaw) * 0.06, self.y + math.cos(self.yaw) * 0.06
                if all(math.dist(to, at) > 1.2 for at in self.things.values()):
                    self.x, self.y = to

    def box(self, name):
        at = self.things.get(name)
        if not at or self.menu:
            return None
        way, far = math.atan2(at[0] - self.x, at[1] - self.y) - self.yaw, math.dist((self.x, self.y), at)
        way = (way + math.pi) % (2 * math.pi) - math.pi
        middle, size = 500 + math.tan(way) * 500, 500 / far
        return (middle - size / 2, 500 - size / 2, middle + size / 2, 500 + size / 2) if abs(way) < 0.7 else None

    front = lambda self: self.title  # noqa: E731
    is_game = lambda self: True  # noqa: E731
    is_away = taken = points = lambda self: False  # noqa: E731
    shot = grab = lambda self: b""  # noqa: E731
    may = lambda self, action, label, text: True  # noqa: E731

    def glance(self, wide=768):
        self.before, self.last = getattr(self, "last", None), (round(self.x, 2), round(self.y, 2), round(self.yaw, 2), self.has, self.made, self.menu)
        self.views = [*getattr(self, "views", [])[-6:], self.yaw]
        self.small = scene((self.yaw * 48 + 20) % 40 - 20)
        return b"picture"

    def movement(self):
        return 0 if self.before == self.last else 0.5 if not self.before or self.before[3:] != self.last[3:] or math.dist(self.before[:3], self.last[:3]) > 0.15 else 0.02

    def steer(self, keys):
        self.keys = {k: s for k, s in keys.items() if k not in games.TURNS}
        self.yaw += 1.5 * (keys.get("turnright", 0) - keys.get("turnleft", 0))
        if "esc" in keys:
            self.menu = not self.menu
        if "f" in keys:
            self.log.append("f")
            near = min(self.things, key=lambda n: math.dist(self.things[n], (self.x, self.y)))
            if math.dist(self.things[near], (self.x, self.y)) < 1.6:
                self.made += near == "the machine" and self.has
                self.has = near == "the shelf"

    def let_go(self):
        self.keys = {}

    def do(self, *step):
        self.log.append(step[0])


def quest(**fields):
    return {"do": "done", "what": "", "key": "", "seconds": 0, "x": 0, "y": 0, **fields}


@pytest.fixture
def kitchen(monkeypatch, tmp_path):
    """The game and Eyes whose quick look measures it. plan: what the thinking model answers, one list of steps after the other."""
    game = Kitchen()
    monkeypatch.setattr(games, "openjarvis_home", lambda: tmp_path)
    monkeypatch.setattr(quests.time, "monotonic", lambda: game.now)
    game.plan, game.asked, game.looked_up, game.kinds = [], [], [], ["world"]
    game.goals, game.pages = [("take", "the shelf"), ("wait", "a moment"), ("use", "the machine")], ["menu", "list of keys"]
    monkeypatch.setattr(guides, "find", lambda title, what: (game.looked_up.append((title, what)), "")[1])

    def think(messages, shape):
        game.run(1.5)
        game.asked.append(messages[-1]["content"])
        if shape is quests.BOARD:
            return {"bottom": game.bottom, "bbox_2d": [200, 0, 1000, 800]}
        if shape is quests.KIND:
            return {"sees": "", "kind": game.kinds.pop(0) if len(game.kinds) > 1 else game.kinds[0], "entry": "Continue"}
        if shape is quests.SURVEY:
            name, now, seen = messages[-1]["content"].split("shows this best: ")[1].split(". 0 if")[0], game.yaw, []
            for game.yaw in game.views:
                seen.append(bool(game.box(name)))
            game.yaw = now
            return {"thing": seen.index(True) + 1 if any(seen) else 0, "door": 0}
        if shape is quests.WORKED:
            return {"sees": "", "done": game.has or game.made > game.wanted}
        if shape is quests.IS_DONE:
            return {"sees": "", "missing": "", "done": game.made > game.wanted}
        if shape is quests.PLAN_SHAPE:
            return {"objective": "make coffee", "fetch": "", "last": "", "proof": "a cup", "plan": [{"act": act, "thing": thing, "seconds": 2} for act, thing in game.goals]}
        if shape is quests.STUDY:
            return {"keys": [{"what": "sprint", "key": "shift"}], "facts": ["Cups break."], "how": ["Take a cup from the shelf."]}
        if shape is quests.NEEDED:
            return {"needed": game.needed}
        if shape is quests.OPEN:
            return {"menu": game.menu}
        if shape is quests.MENU_SHAPE:
            return {"entries": ["Resume", "Controls"], "page": game.pages.pop(0), "entry": "Controls"}
        if shape is quests.LIST_SHAPE:
            return {"keys": [{"what": "Use", "key": "F"}, {"what": "Attack", "key": "Left Mouse Button"}]}
        if "in_game" in shape["properties"]:
            return {"in_game": "Kaffee" in messages[-1]["content"], "known": "", "name": "make coffee"}
        return {"sees": "a kitchen", "objective": "make coffee", "steps": game.plan.pop(0)}

    def measure(plan, hands):
        game.run(0.3)
        hands.glance()
        return {"a": None, "b": game.box(plan["goal"]), "c": None, "line": "x"}

    game.eyes = eyes.Eyes(think, lambda *said: None, lambda *step: None, lambda messages: "nothing" if "player's own hand" in messages[-1]["content"] else "yes")
    game.eyes.where = lambda name, picture: (5, 5)
    game.eyes.measure, game.eyes.stopped, game.wanted, game.needed = measure, game.stopped, 0, [1, 2, 4, 5]
    return game


def test_he_learns_an_order_in_a_game_and_gets_quicker(kitchen):
    took = []
    for n in range(5):
        begin, kitchen.wanted = kitchen.now, n
        said, asks = kitchen.eyes.run("Jarvis, mach mir einen Kaffee!" if n % 2 else "Mach einen Kaffee", kitchen)
        assert said.startswith("Erledigt") and not asks and kitchen.made == n + 1, (n, said)
        took.append(kitchen.now - begin)
    assert took[1] < took[0] - 4 and took[4] < took[1], took  # without thinking, then with shorter pauses
    assert sum("You plan what" in asked for asked in kitchen.asked) == 1  # he thought only the first time
    way = quests.Memory("Kitchen").ways["make coffee"]
    assert [s["do"] for s in way["steps"]] == ["go", "press", "go", "press"] and way["pace"] < 0.3 and len(way["times"]) == 5 and {s["key"] for s in way["steps"]} == {"", "f"}
    assert "statt" in said or took[4] > took[3] - 1


def test_a_way_that_fails_is_mended(kitchen):
    memory = quests.Memory("Kitchen")
    memory.learn("make coffee", "Mach einen Kaffee", [quest(do="go", what="the fridge"), quest(do="press", key="f")], 9)
    memory.save()
    assert kitchen.eyes.run("Mach einen Kaffee", kitchen)[0].startswith("Erledigt") and kitchen.made == 1
    assert "did not work this time: step 1 (go the fridge): not found" in "".join(kitchen.asked)
    assert quests.Memory("Kitchen").ways["make coffee"]["steps"][0]["what"] == "the shelf"


def test_he_reads_the_keys_in_the_settings_and_tries_his_own_ways(kitchen):
    kitchen.goals, kitchen.plan = [("take", "the fridge")], [[quest(do="press", key="e")]] + [[quest(do="stuck", what="Ich finde nichts.")]] * 3
    assert kitchen.eyes.run("Mach einen Kaffee", kitchen) == ("Ich finde nichts.", True)
    assert quests.Memory("Kitchen").keys == {"use": "f", "attack": "mouseleft"} and not kitchen.menu and "use: f" in kitchen.asked[-1] and "the fridge: not found" in kitchen.asked[-1]


def test_he_looks_up_how_others_do_it(kitchen, monkeypatch):
    monkeypatch.setattr(guides, "find", lambda title, what: f"PAGE {title} {what}: take a cup")
    kitchen.eyes.run("Mach einen Kaffee", kitchen)
    memory = quests.Memory("Kitchen")
    assert memory.how["make coffee"] == ["Take a cup from the shelf."] and "Cups break." in memory.notes and memory.keys == {"sprint": "shift", "use": "f", "attack": "mouseleft"}
    assert {*memory.studied} == {"", "make coffee"} and any("How others do it: Take a cup" in asked for asked in kitchen.asked)
    assert guides.is_about("all passengers buckle up demo", "How to play All Passengers, Buckle Up!") and not guides.is_about("all passengers buckle up demo", "Buckle your belt")


def test_orders_without_a_thing(kitchen, monkeypatch):
    """He does them at once, without thinking. He once went to a door instead of turning round, and said it was done."""
    pressed, tap = [], quests.Player.tap
    monkeypatch.setattr(quests.Player, "tap", lambda self, key, seconds=0.12: pressed.append(key) or tap(self, key, seconds))
    assert kitchen.eyes.run("Jarvis, dreh dich um, lauf vor und spring", kitchen)[0].startswith("Erledigt")
    assert pressed[-2:] == ["w", "space"] and abs(abs(kitchen.yaw) - math.pi) < 0.4 and not kitchen.asked
    assert quests.simple("Dreh dich nach links.") == [("turn", "left")] and quests.simple("Geh mal zurück") == [("move", "back")]
    assert not quests.simple("Dreh dich um und lösch das Feuer") and not quests.simple("Lauf zur Tür") and not quests.simple("")
    assert quests.key_of("LMB") == quests.key_of("Left click") == "mouseleft" and quests.key_of("E key") == "e" and quests.key_of("Leertaste") == "space"


def test_what_is_in_his_own_hand_is_not_in_the_room(kitchen):
    """The cup in the hand stays on the same place of the picture, wherever he turns."""
    room = kitchen.box

    def box(name):
        if name == "the cup" and not kitchen.hidden:
            return 700, 800, 900, 1000
        return room(name)

    kitchen.box = box
    player = quests.Player(kitchen.eyes, kitchen)
    result, is_good = player.do(quest(do="go", what="the cup"))
    assert not is_good and "already in the player's hand" in result and len(kitchen.hidden) == 1 and abs(player.tilt) < 0.1
    black = games.hide(bytes([9] * 30 * 20 * 3), 30, 20, [(500, 500, 1000, 1000)])
    assert black[:3] == b"\x09" * 3 and black[-3:] == b"\x60" * 3 and len(black) == 1800


def test_a_fridge_that_gives_the_meal_at_once(kitchen):
    """The plan opens, takes, opens and puts. The game does each two of them with one key, and he does not do them again."""
    fridge, box, hand, acts = "the shelf", "the machine", [""], []
    kitchen.goals = [("open", fridge), ("take", "the meal"), ("open", box), (quests.PUT, box)]
    kitchen.made, think = 1, kitchen.eyes.think

    def cooking(messages, shape):
        if shape is not quests.WORKED:
            return think(messages, shape)
        acts.append(messages[-1]["content"].split("Did this work: ")[1].split("?")[0])
        hand[0] = ["frozen meal", ""][len(acts) - 1]
        return {"sees": "", "done": False}

    kitchen.eyes.think = cooking
    kitchen.eyes.glance = lambda messages: hand[0] or "Nothing." if "player's own hand" in messages[-1]["content"] else "yes"
    assert kitchen.eyes.run("Mach eine warme Mahlzeit", kitchen)[0].startswith("Erledigt")
    assert acts == ["open the shelf", "open the machine"]


def test_a_learned_way_knows_where_the_hand_is(kitchen):
    """Without it he takes the red extinguisher in his hand for the fire."""
    player = quests.Player(kitchen.eyes, kitchen)
    hand = [(600, 700, 1000, 1000)]
    assert player.walk_way([quest(do="go", what="the shelf"), quest(do="press", what="take", key="f", hidden=hand), quest(do="wait")])[1] and kitchen.hidden == hand


def test_every_kind_of_game_is_played_its_own_way(kitchen, monkeypatch):
    """A board game waits for a move, a jumping game does not, and neither is a room to walk through."""
    clicks, kitchen.points, kitchen.made = [], lambda: True, 1
    kitchen.do = lambda what, x, y, text: clicks.append((what, x, y))
    kitchen.kinds = ["menu", "turns"]
    kitchen.plan = [[quest(do="click", what="white pawn", x=500, y=700), quest(do="click", what="the square before it", x=500, y=600)], [quest(do="done")]]
    assert kitchen.eyes.run("Mach einen Zug", kitchen)[0].startswith("Erledigt") and clicks == [("click", 5, 5), ("click", 500, 700), ("click", 500, 600)]
    assert quests.Memory("Kitchen").kind == "turns" and not any("You plan what" in asked for asked in kitchen.asked) and "waits for your move" in kitchen.asked[-1]
    kitchen.title, kitchen.kinds, kitchen.plan, played = "Dash", ["fast"], [[quest(do="press", key="space"), quest(do="stuck", what="Zu schwer.")]] + [[quest(do="stuck", what="Zu schwer.")]] * 3, []
    kitchen.eyes.live = lambda task, *more: played.append(task) or "it is over"
    assert kitchen.eyes.run("Schaff das Level", kitchen)[1] and played == ["Schaff das Level"] and quests.Memory("Dash").kind == "fast"


def test_squares_of_a_board_are_worked_out(kitchen):
    player = quests.Player(kitchen.eyes, kitchen)
    player.memory.kind, kitchen.bottom = "turns", "white"
    assert player.square("the white pawn on e2") == (650, 650) and player.square("the pawn") is None
    kitchen.bottom = "black"
    assert player.square("e2") == (550, 150)
    player.memory.kind = "world"
    assert player.square("e2") is None
    kitchen.kinds, kitchen.movement, player.memory.kind = ["turns"], lambda: 0.2, ""
    assert player.kind() == "fast"  # it does not wait


def test_taking_the_tool_is_not_the_work(kitchen):
    """The plan that is made later forgets the end, and the judge is too kind: the first plan counts."""
    plans = iter([[("take", "the shelf"), ("use", "the fridge")], [("take", "the shelf")]])
    think = kitchen.eyes.think

    def forgetful(messages, shape):
        if shape is quests.PLAN_SHAPE:
            kitchen.goals = next(plans, [("go", "the shelf")])
        return {"sees": "", "missing": "", "done": True} if shape is quests.IS_DONE and "strict judge" in messages[-1]["content"] else think(messages, shape)

    kitchen.eyes.think, kitchen.plan = forgetful, [[quest(do="stuck", what="Nein.")]] * 3
    assert kitchen.eyes.run("Mach einen Kaffee", kitchen) == ("Nein.", True) and any("still to do: use the fridge" in asked for asked in kitchen.asked)
    assert quests.alike("the red fire extinguisher", "extinguisher") and not quests.alike("red fire extinguisher", "fire") and quests.alike("hot meal from microwave", "microwave")


def test_he_opens_what_stands_in_his_way(kitchen):
    door, free = {"open": False}, kitchen.run

    def run(seconds):
        before = kitchen.y
        free(seconds)
        kitchen.y = kitchen.y if door["open"] else min(kitchen.y, max(before, 2.0))

    steer = kitchen.steer
    kitchen.run = kitchen.stopped.wait = run
    kitchen.steer = lambda keys: (door.update(open=True) if "e" in keys and kitchen.y > 1.9 else None, steer(keys))
    kitchen.things = {"the fire": (0.5, 9.0)}
    player = quests.Player(kitchen.eyes, kitchen)
    player.memory.keys = {"interact": "e"}
    assert player.do(quest(do="go", what="the fire")) == ("you stand in front of it", True) and door["open"] and kitchen.y > 7


def test_only_orders_for_the_game_go_to_the_game(kitchen, monkeypatch):
    started = []
    monkeypatch.setattr(kitchen.eyes, "start", lambda text, hands, patience: started.append(text) or "You are working")
    assert kitchen.eyes.order("Mach einen Kaffee", kitchen) and not kitchen.eyes.order("Wie wird das Wetter?", kitchen) and started == ["Mach einen Kaffee"]
    assert quests.plain("Jarvis, mach mir bitte einen Kaffee!") == quests.plain("mach Kaffee")
    kitchen.title = "Fortnite"
    assert kitchen.eyes.run("Mach einen Kaffee", kitchen) == (games.NOT_ONLINE, False)


def test_in_a_menu_he_clicks_nothing_that_ends_the_game(kitchen):
    kitchen.points = lambda: True
    player = quests.Player(kitchen.eyes, kitchen)
    for name in ("Quit to desktop", "Spiel beenden", "Neues Spiel", "Delete save"):
        assert player.do(quest(do="click", what=name, x=5, y=5)) == ("you must not click that", False)


def test_another_order_gets_another_goal(no_trying):
    hands, log = GameHands(), seeing({**PLAN, "goal": "the door"})
    game = games.Experience("Rennen")
    game.learn(lambda messages, shape: {**PLAN, "points": 0, "lesson": "x"}, "Fahr", PLAN, 5, "time", b"")
    log.eyes.glance = lambda messages: (log.eyes.stop(), "A none")[1]
    log.eyes.live("Geh zur Tür", "", hands, time.time() + 1)
    assert "Geh zur Tür" in log.asked[0]


def test_a_known_way_has_to_fit_the_order(monkeypatch, tmp_path):
    """The model once took "open microwave" for "put out the fire", because it was on the list."""
    monkeypatch.setattr(games, "openjarvis_home", lambda: tmp_path)
    memory = quests.Memory("Cabin")
    memory.learn("open microwave", "", [], 0)
    memory.learn("brew coffee", "", [], 0)
    memory.save()
    think = lambda name, known: lambda messages, shape: {"in_game": True, "name": name, "known": known}  # noqa: E731
    assert quests.order(think("put out the fire", "open microwave"), "Cabin", "Lösch das Feuer") == {"name": "put out the fire"}
    assert quests.order(think("make coffee", "brew coffee"), "Cabin", "Mach einen Kaffee") == {"name": "brew coffee"}


def test_keys_by_name():
    for said, wanted in {"Drück die Leertaste": ("space", 1), "Du sollst einfach nur Leertaste drücken!": ("space", 1), "Drück zweimal E": ("e", 2), "Drück Leertaste 5 mal": ("space", 5), "Leertaste": ("space", 1),
                         "Drück mir die Daumen": None, "Drück auf Start": None, "Drück Alt F4": None, "Halte W gedrückt": None}.items():
        assert commands.tapped(said) == wanted, said


def test_windows_go_anywhere():
    for said, wanted in {"Mach das YouTube-Video klein oben rechts in die Ecke": ("das youtube video", "small top right", ""), "Pack Spotify auf die linke Hälfte": ("spotify", "left", ""),
                         "Mach das Fenster auf 25 Prozent unten rechts": ("das fenster", "25 bottom right", ""), "Mach das Licht aus": None, "Dreh dich nach links": None,
                         "Spiel Blinding Lights auf YouTube klein oben rechts": ("blinding lights auf youtube", "small top right", "spiel blinding lights auf youtube")}.items():
        assert commands.placing(said) == wanted, said
    screen = (0, 0, 2560, 1400)
    assert pc_windows.spot("left", screen) == (0, 0, 1280, 1400) and pc_windows.spot("middle", screen) == (512, 140, 1536, 1120)
    x, y, wide, high = pc_windows.spot("small top right", screen)
    assert (x + wide, y, wide) == (2560, 0, 768) and high < 500 and pc_windows.is_small("small top right") and not pc_windows.is_small("right")
    assert pc_windows.spot("nowhere", screen) is None


def test_a_game_is_called_like_its_folder(monkeypatch):
    hands = pc_actions.PcHands.__new__(pc_actions.PcHands)
    window = {"handle": 1, "title": "TrashJet  ", "class": "UnrealWindow", "program": r"D:\Steam\steamapps\common\ALL PASSENGERS BUCKLE UP Demo\TrashJet\Binaries\Win64\TrashJet.exe"}
    monkeypatch.setattr(pc_windows, "windows", lambda: [window])
    monkeypatch.setattr(pc_windows, "cursor_is_shown", lambda: True)
    assert hands.front() == "ALL PASSENGERS BUCKLE UP" and hands.is_game()
    for title, program, wanted in (("Steam", r"D:\Steam\bin\cef\cef.win64\steamwebhelper.exe", False), ("Schach gegen den Computer", r"C:\x\DuckDuckGo.exe", True), ("Nachrichten", r"C:\x\firefox.exe", False)):
        window |= {"title": title, "program": program, "class": "SDL_app" if title == "Steam" else "x"}
        assert hands.is_game() == wanted, title


def test_chess_orders():
    for said in ("Mach den nächsten Zug", "Spiel Schach für mich", "Jarvis, mach den besten Zug", "Spiel Schach gegen den Computer"):
        assert chessboard.is_order(said), said
    for said in ("Wann fährt der nächste Zug nach Berlin?", "Erklär mir die Regeln von Schach", "Mach das Licht an", "Öffne Schach"):
        assert not chessboard.is_order(said), said


class ChessHands:
    """A board drawn with plain shapes, the user's own pieces below. A click on a piece and one on a square make a move."""

    SHAPES = {"k": (30, 10), "q": (24, 22), "r": (14, 24), "b": (18, 8), "n": (10, 16), "p": (12, 4)}

    def __init__(self, rows):
        self.rows, self.chosen, self.clicks = [list(row) for row in rows], None, []

    def sharp(self):
        pixels = bytearray(b"\x20" * (600 * 500 * 3))
        for y in range(480):
            for x in range(480):
                row, column = y // 60, x // 60
                piece, dx, dy = self.rows[row][column], abs(x % 60 - 30), y % 60
                color = (181, 136, 99) if (row + column) % 2 else (240, 217, 181)
                if piece != "." and 8 < dy < 54 and dx < (self.SHAPES[piece.lower()][0] if dy < 30 else self.SHAPES[piece.lower()][1]) * 0.8:
                    color = (250, 250, 250) if piece.isupper() else (25, 25, 25)
                at = ((y + 10) * 600 + x + 50) * 3
                pixels[at:at + 3] = bytes(color)
        return bytes(pixels), 600, 500

    def shot(self):
        return b""

    def front(self):
        return "Schach gegen den Computer"

    def taken(self):
        return False

    def do(self, action, x, y, text):
        square = int((y / 2 - 10) // 60), int((x * 0.6 - 50) // 60)
        self.clicks.append(square)
        if self.chosen:
            (row, column), self.chosen = self.chosen, None
            self.rows[square[0]][square[1]], self.rows[row][column] = self.rows[row][column], "."
        else:
            self.chosen = square


def test_he_makes_a_chess_move_on_the_screen(tmp_path):
    seen = {"bbox_2d": [80, 24, 886, 984], "bottom": "white", "opponent": "computer"}
    sight = type("Eyes", (), {"now": None, "stopped": threading.Event(), "think": lambda self, messages, shape: seen})()

    def calculate(rows, side, without, was):
        assert rows == chessboard.START and side == "w"
        return {"state": "play", "move": "e2e4", "piece": "p", "takes": False, "castles": False, "after": "play", "rows": []}

    hands = ChessHands(chessboard.START)
    reader = chessboard.Reader(sight.think, tmp_path / "chess.json")
    assert chessboard.Chess(sight, hands, lambda *_: b"", reader, calculate, lambda seconds: None).play("Mach den nächsten Zug") == ("Bauer nach e4, Sir.", False)
    assert hands.clicks == [(6, 4), (4, 4)] and hands.rows[4][4] == "P"
    # He knows these pieces from now on, wherever they stand and without the model.
    hands.rows = [list(row) for row in ("....k...", "........", ".q......", "........", "...N....", "........", "....P...", "R...K...")]
    player = chessboard.Chess(sight, hands, lambda *_: b"", chessboard.Reader(None, tmp_path / "chess.json"))
    player.grid = chessboard.find_grid(chessboard.Picture(*hands.sharp()), seen["bbox_2d"])
    assert player.see() == ["".join(row) for row in hands.rows]
    seen["opponent"] = "person"  # never against a human being
    hands.front = lambda: "Play Chess Online"
    clicks = len(hands.clicks)
    assert chessboard.Chess(sight, hands, lambda *_: b"", reader, calculate).play("Mach den nächsten Zug") == (chessboard.FAIR, False) and len(hands.clicks) == clicks


def test_words_on_the_screen(tmp_path):
    for said, wanted in {"Mach den Text weg": "unwrite", "Lösch den Text vom Bildschirm": "unwrite", "Schreib mit, was du sagst": "says", "Deine Untertitel aus": "says", "Mach die Schrift größer": "letters"}.items():
        assert (ball.wish(said) or [None])[0] == wanted, said
    for said, wanted in {"Schreib mir das Rezept auf den Bildschirm": True, "Schreib oben links auf den Bildschirm Hallo": True, "Was siehst du auf dem Bildschirm?": False, "Schreib Lukas eine Nachricht": False}.items():
        assert bool(start.ON_SCREEN.search(said)) == wanted, said
    sheets = ball.Ball(tmp_path / "ball.json")
    sheets.write(" Milch, Eier ", "oben rechts")
    assert sheets.news(-1)["note"] == "Milch, Eier" and sheets.kept["note_at"] == [1.0, 0.0]
    sheets.sheet("note", 2, b"\0" * 16)
    assert sheets.sheets["note"][:2] == (2, 2)
    sheets.write("")
    assert sheets.sheets["note"] is None
    with pytest.raises(ValueError):
        sheets.sheet("note", 3, b"\0" * 16)
    assert ball.beside((0, 0, 1000, 800), 100, (880, 700), 300, 90) == (570, 705) and ball.beside((0, 0, 1000, 800), 100, (10, 0), 300, 200) == (120, 0)


def test_orders_that_say_what_to_do():
    wanted = {"goal": "", "look": ["down"], "tap": [], "hold": ["sneak", "key mouseleft"], "again": [], "wander": False, "seconds": moves.FOREVER}
    for said in ("Schau nach unten, sneake und halte die linke Maustaste die ganze Zeit gedrückt, bis ich Stopp sage",
                 "Java soll nach unten schauen, sneaken und die linke Maustaste die ganze Zeit drücken, bis ich Stopp sage"):
        assert moves.parse(said) == ([wanted], True), said
    parts, is_sure = moves.parse("Lauf zum Baum, schau nach oben und halte die linke Maustaste gedrückt")
    assert not is_sure and parts[0] == {"goal": "lauf zum baum"} and parts[1]["look"] == ["up"] and parts[1]["hold"] == ["key mouseleft"]
    parts, is_sure = moves.parse("Lauf 10 Sekunden vorwärts, dann dreh dich um und spring zweimal")
    assert is_sure and (parts[0]["hold"], parts[0]["seconds"]) == (["walk"], 10) and (parts[1]["look"], parts[1]["tap"]) == (["around"], ["jump", "jump"])
    assert moves.parse("Lauf in der Welt herum")[0][0]["wander"] and moves.parse("Spring immer wieder")[0][0]["again"] == ["jump"]
    for said in ("Mach einen Kaffee", "Geh zur blauen Tür", "Schau dir das Bild an", "Mach das Licht aus", "Wie geht es dir?", "Spiel Musik", "Geh schlafen"):
        assert moves.parse(said) is None, said
    for said, is_it in {"Stopp": True, "Jarvis, stopp": True, "Hör auf": True, "Halt die Leertaste gedrückt": False, "Danke": False}.items():
        assert moves.is_stop(said) == is_it, said
    assert moves.key_for("sneak", {}, "Minecraft 1.21") == "shift" and moves.key_for("sneak", {}, "Crysis") == "ctrl" and moves.key_for("sneak", {"crouch": "c"}, "Crysis") == "c"


class HeldKeys:
    """Hands that only note what goes down, in the order it does."""

    game, name = {"handle": 1}, "pc"

    def __init__(self):
        self.keys, self.seen, self.now, self.freed = {*quests.TAPS}, [], {}, 0

    def front(self):
        return "Minecraft 1.21.4"

    def grab(self):
        pass

    def is_away(self):
        return False

    def steer(self, keys):
        self.now = keys
        self.seen.append({*keys})

    def let_go(self):
        self.now, self.freed = {}, self.freed + 1


def test_he_holds_the_keys_until_stop(monkeypatch, tmp_path):
    monkeypatch.setattr(games, "openjarvis_home", lambda: tmp_path)
    sight, hands = eyes.Eyes(None, lambda *_: pytest.fail("he has answered the stop already"), None, None), HeldKeys()
    assert sight.order("Schau nach unten, sneake und halte die linke Maustaste gedrückt, bis ich Stopp sage", hands)
    time.sleep(0.6)
    assert hands.seen[0] == {"turndown"} and {*hands.now} == {"shift", "mouseleft"} and hands.freed == 0 and sight.status()
    sight.drop()
    assert hands.now == {} and hands.freed == 1 and not sight.status()


def test_a_newer_version_is_noticed(monkeypatch):
    assert not start.is_outdated()
    monkeypatch.setattr(start, "STARTED", 0)
    assert start.is_outdated()
