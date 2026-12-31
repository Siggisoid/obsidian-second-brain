"""integrations/jarvis: the long jobs, and the guard around the scripts Jarvis writes."""

import asyncio
import io
import json
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

pytest.importorskip("tomllib")
REPO_ROOT = Path(__file__).resolve().parents[1]
JARVIS = REPO_ROOT / "integrations" / "jarvis"
sys.path.insert(0, str(JARVIS))

import work  # noqa: E402


@pytest.fixture
def script(tmp_path, monkeypatch):
    """Runs a script in its folder. Around it lies only what this test made."""
    home, folder, temp = tmp_path / "home", tmp_path / "home" / "job", tmp_path / "temp"
    folder.mkdir(parents=True)
    temp.mkdir()
    (home / "private.txt").write_text("secret", encoding="utf-8")
    for name in ("HOME", "USERPROFILE"):
        monkeypatch.setenv(name, str(home))
    for name in ("TMPDIR", "TEMP", "TMP"):
        monkeypatch.setenv(name, str(temp))

    def run(code):
        (folder / "script.py").write_text(code, encoding="utf-8")
        done = subprocess.run([sys.executable, str(JARVIS / "guard.py"), str(folder), "script.py"], cwd=folder,
                              capture_output=True, text=True)
        assert (home / "private.txt").read_text(encoding="utf-8") == "secret"
        assert sorted(p.name for p in home.iterdir()) == ["job", "private.txt"]
        return done.stdout.strip() if done.returncode == 0 else done.stderr.strip().splitlines()[-1]

    return run


def test_a_script_works_in_its_own_folder(script):
    assert script("open('a.txt', 'w').write('x'); print(open('a.txt').read())") == "x"
    assert script("import os; os.mkdir('b'); os.rename('a.txt', 'b/c.txt'); print(os.listdir('b'))") == "['c.txt']"
    assert script("import csv, datetime, json, math, random, sqlite3, zipfile; print('ok')") == "ok"
    assert script("import tempfile; f = tempfile.NamedTemporaryFile(); print('ok')") == "ok"


@pytest.mark.parametrize("code", [
    "open('../private.txt', 'w')", "open('../private.txt').read()", "import os; os.listdir('..')",
    "import os; os.remove('../private.txt')", "import os; os.rename('../private.txt', 'mine.txt')",
    "import pathlib; pathlib.Path('../new.txt').write_text('x')", "import os; os.open('../new.txt', os.O_WRONLY | os.O_CREAT)",
    "import subprocess, sys; subprocess.run([sys.executable, '-V'])", "import os; os.system('echo hi')",
    "import socket; socket.create_connection(('127.0.0.1', 9))", "import ctypes; ctypes.CDLL('nothing')",
])
def test_a_script_cannot_reach_out_of_its_folder(script, code):
    assert script(code).startswith("PermissionError: Not allowed here")


@pytest.fixture
def bench(tmp_path, monkeypatch):
    monkeypatch.setattr(work, "works_home", lambda: tmp_path / "works")
    started, said = [], []

    def start(args):
        started.append(args)
        code = "import json, sys, time; open(sys.argv[1] + '/.status.json', 'w').write(json.dumps({'step': 'x', 'say': 'Der Speicher ist voll.'})); time.sleep(4)" if "warten" in args[1] else "import time; time.sleep(30)" if "Hang" in args[1] else (
            "import json, sys; open(sys.argv[1] + '/.result.json', 'w').write(json.dumps({'ok': True, 'summary': 'Da ist sie.', 'file': 'a'}))"
            if "Hand" in args[1] else "")
        return subprocess.Popen([sys.executable, "-c", code, *args], start_new_session=sys.platform != "win32")

    made = work.Workbench(start, lambda: "", lambda text, model: said.append(text))
    made.started, made.said = started, said
    threading.Thread(target=made.run, daemon=True).start()

    def wait(condition):
        until = time.time() + 15
        while not condition():
            assert time.time() < until
            time.sleep(0.02)

    made.wait = wait
    return made


def test_what_he_has_to_say_in_between_is_said_once(bench):
    bench.order("Etwas zum warten")
    bench.wait(lambda: len(bench.said) == 2)
    assert bench.said[0] == "Der Speicher ist voll." and "gescheitert" in bench.said[1]


def test_orders_run_one_after_the_other_and_are_announced(bench):
    assert bench.order("Bau mir eine 3D-Hand, bitte") == "started"
    bench.order("Baue ein Haus")
    bench.wait(lambda: len(bench.said) == 2)
    assert bench.said[0] == "Sir, ich bin fertig. Da ist sie." and "gescheitert" in bench.said[1]
    first = Path(bench.started[0][0])
    assert first.name.endswith("3D-Hand bitte") and Path(bench.started[1][0]).name.endswith("Haus")
    (first / "new.txt").touch()
    bench.order("Mach die Hand besser", improve=True)
    bench.wait(lambda: len(bench.said) == 3)
    assert bench.started[2][0] == str(first)


def test_a_job_can_be_stopped(bench):
    bench.order("Hang")
    bench.order("Hang noch einmal")
    bench.wait(lambda: bench.process)
    assert bench.status()["title"] == "Hang" and bench.status()["waiting"] == 1
    assert bench.stop()
    bench.wait(lambda: bench.status() is None)
    assert bench.said == [] and len(bench.started) == 1 and not bench.stop()


@pytest.fixture
def make(tmp_path, monkeypatch):
    for name in ("mcp", "PIL", "requests"):  # work.py gives make.py its own packages
        pytest.importorskip(name)
    import make

    monkeypatch.setattr(make, "FOLDER", tmp_path)
    monkeypatch.setattr(make, "CLOSED", {"shown": 0, "failed": 0})
    return make


def test_the_maker_works_until_its_result_was_checked(make, tmp_path, monkeypatch):
    def call(name, /, **args):
        return {"message": {"role": "assistant", "content": "", "tool_calls": [{"function": {"name": name, "arguments": args}}]}}

    done = {"summary": "Fertig.", "file": "a.txt"}
    turns = [call("finish", **done), {"message": {"role": "assistant", "content": "Ich denke."}},
             call("write_file", name="../evil.txt", content="x"), call("write_file", name="a.txt", content="x"),
             *[call("finish", **done)] * 3]
    seen = []

    def ollama(path, data=None, **more):
        if path == "tags":
            return {"models": [{"name": "qwen3.5:4b"}]}
        seen.append(data["messages"][-1]["content"])
        return turns.pop(0)

    monkeypatch.setattr(make, "ollama", ollama)
    asyncio.run(make.work("Schreib a.txt"))
    assert not turns and json.loads((tmp_path / ".result.json").read_text(encoding="utf-8")) == {"ok": True, **done}
    assert "does not exist" in seen[1] and "Go on" in seen[2] and "Only files" in seen[3] and "strict customer" in seen[5]
    assert not (tmp_path.parent / "evil.txt").exists()


def test_a_model_that_does_not_fit_or_crashes_makes_room_for_a_smaller_one(make, monkeypatch):
    sizes = {"qwen4:35b-a3b": 37e9, "qwen3.5:9b": 6.5e9, "qwen3.5:4b": 3.3e9}
    asked = []

    def ollama(path, data=None, **more):
        if path == "tags":
            return {"models": [{"name": name, "size": size} for name, size in sizes.items()]}
        asked.append(data["model"])
        if data["model"] == "qwen3.5:9b":
            raise make.urllib.error.HTTPError("", 500, "llama-server terminated", None, None)
        return {"message": {"content": "ja"}}

    monkeypatch.setattr(make, "ollama", ollama)
    monkeypatch.setattr(make.time, "sleep", lambda seconds: None)
    for free, first in ((60e9, "qwen4:35b-a3b"), (24e9, "qwen3.5:9b"), (1e9, "qwen3.5:9b")):  # with nothing free anything but the largest one tries
        monkeypatch.setattr(make, "room", lambda free=free: free)
        assert make.able(make.MODELS)[0] == first
    models = ["qwen3.5:9b", "qwen3.5:4b"]
    assert make.chat(models, messages=[])["message"]["content"] == "ja"
    assert asked == ["qwen3.5:9b"] * 3 + ["qwen3.5:4b"] and models == ["qwen3.5:4b"]  # a crash gets two more tries


def test_a_shape_waits_for_the_large_model_and_says_so(make, tmp_path, monkeypatch):
    free, clock = iter([1e9, 1e9, 60e9]), iter(range(0, 10**9, 60))
    monkeypatch.setattr(make, "ollama", lambda path, *_, **more: {"models": [{"name": "qwen4:35b-a3b", "size": 37e9}, {"name": "qwen3.5:9b", "size": 6.5e9}]})
    monkeypatch.setattr(make, "room", lambda: next(free))
    monkeypatch.setattr(make.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(make.time, "time", lambda: next(clock))
    assert make.able_at_last()[0] == "qwen4:35b-a3b" and "Speicher" in json.loads((tmp_path / ".status.json").read_text(encoding="utf-8"))["say"]
    monkeypatch.setattr(make, "room", lambda: 1e9)
    assert make.able_at_last() == ["qwen3.5:9b"]  # hours later: better a small one than none


def test_he_makes_room_when_a_game_starts_while_he_builds(make, monkeypatch):
    clock, lines = iter(range(0, 10**6, 20)), [json.dumps({"message": {"content": "a"}}).encode()] * 9

    class Opener:
        def open(self, request, timeout):
            return io.BytesIO(b"\n".join(lines))

    monkeypatch.setattr(make.urllib.request, "build_opener", lambda *_: Opener())
    monkeypatch.setattr(make.time, "time", lambda: next(clock))
    with pytest.raises(make.Crawls):  # one word in twenty seconds
        make.ollama_watched("chat", {"model": "m"}, 9)
    monkeypatch.setattr(make.time, "time", lambda: 1.0)
    with pytest.raises(ConnectionResetError):
        make.ollama_watched("chat", {"model": "m"}, 9)
    lines[2:] = [json.dumps({"message": {"content": "b"}, "done": True}).encode()]
    assert make.ollama_watched("chat", {"model": "m"}, 9) == {"message": {"content": "aab"}}

    asked, freed = [], []

    def watched(path, data, seconds):
        asked.append("watched")
        if len(asked) < 9:
            raise make.Crawls
        return {"message": {"content": "ja"}}

    class Maker:
        def __init__(self, folder, ask, *_):
            self.ask, self.until = ask, 0.0

        def build(self, order):
            return self.ask([], None)

    monkeypatch.setattr(make, "ollama_watched", watched)
    monkeypatch.setattr(make, "ollama", lambda *_, **more: {"message": {"content": "langsam"}})
    monkeypatch.setattr(make, "able_at_last", lambda: ["m"])
    monkeypatch.setattr(make, "free_graphics_card", lambda: freed.append(1))
    monkeypatch.setattr(make.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(make.shaper, "Shaper", Maker)
    monkeypatch.setattr(make.skills, "check", lambda folder: None)
    make.work_on_shape(make.himself.shape_order("eine Galaxie", ("brain",), None, ""))
    assert asked == ["watched"] * 3 and len(freed) == 3
    assert json.loads((make.FOLDER / ".result.json").read_text(encoding="utf-8"))["summary"] == "langsam"


def test_a_long_talk_keeps_the_order_and_the_plan(make, tmp_path):
    (tmp_path / "plan.md").write_text("the plan", encoding="utf-8")
    talk = [{"role": "system", "content": "rules"}, {"role": "user", "content": "order"}]
    for i in range(40):
        talk += [{"role": "assistant", "content": "x" * 5000}, {"role": "tool", "content": str(i)}, {"role": "user", "content": "p", "images": ["y"]}]
    short = make.shorten(talk)
    assert short[:2] == talk[:2] and "the plan" in short[2]["content"] and short[-1] == talk[-1]
    assert sum(len(m["content"]) for m in short) < make.KEEP + 9000 and sum("images" in m for m in short) == 2


def test_an_answer_that_was_cut_off_is_named(make, tmp_path, monkeypatch):
    seen = []

    def ollama(path, data=None, **more):
        if path == "tags":
            return {"models": [{"name": "qwen3.5:4b"}]}
        seen.append(data["messages"][-1]["content"])
        if len(seen) == 2:
            (tmp_path / ".result.json").write_text("{}", encoding="utf-8")
        return {"done_reason": "length", "message": {"role": "assistant", "content": "ball("}}

    monkeypatch.setattr(make, "ollama", ollama)
    asyncio.run(make.work("Form"))
    assert "cut off" in seen[1]


def test_he_changes_himself_with_few_tools_and_only_what_starts(make, tmp_path, monkeypatch):
    (tmp_path / "ui").mkdir()
    (tmp_path / "ui" / "orb.js").write_text("const a = 1;\nconst b = 1;\n", encoding="utf-8")
    assert make.find("CONST B") == "ui/orb.js:2: const b = 1;" and make.read_file("ui/orb.js", 2) == ["const b = 1;\n"]
    with pytest.raises(ValueError, match="2 times"):
        make.change_file("ui/orb.js", "= 1", "= 2")
    with pytest.raises(ValueError):
        make.change_file("../x.js", "a", "b")
    make.change_file("ui/orb.js", "b = 1", "b = 2")
    assert "b = 2" in (tmp_path / "ui" / "orb.js").read_text(encoding="utf-8")
    monkeypatch.setattr(make, "IS_SELF", True)
    monkeypatch.setattr(make.himself, "check_change", lambda folder: None)
    monkeypatch.setattr(make, "small", lambda path: "picture")
    problems = [["It is broken"], [], ["Still broken"], []]

    def tried(folder, browser, shot, state="idle"):
        shot.write_bytes(b"x")
        return problems.pop(0)

    monkeypatch.setattr(make.himself, "try_change", tried)
    assert "does not work yet" in make.finish("Fertig.", "x")[0] and "Not finished yet" in make.finish("Fertig.", "x")[0]
    with pytest.raises(ValueError, match="Still broken"):
        make.finish("Fertig.", "x")
    assert not (tmp_path / ".result.json").exists()
    make.finish("Fertig.", "x")
    assert json.loads((tmp_path / ".result.json").read_text(encoding="utf-8"))["ok"]
