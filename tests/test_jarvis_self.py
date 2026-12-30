"""integrations/jarvis: what he does with himself (ball, skills, routines), painting, everyday answers, mail, bus and train."""

import json
import os
import re
import sys
import types
from datetime import date, datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path

import pytest

pytest.importorskip("tomllib")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "integrations" / "jarvis"))

import ball  # noqa: E402
import extras  # noqa: E402
import himself  # noqa: E402
import mail  # noqa: E402
import manners  # noqa: E402
import minds  # noqa: E402
import pc_actions  # noqa: E402
import pictures  # noqa: E402
import places  # noqa: E402
import shaper  # noqa: E402
import skills  # noqa: E402
import start  # noqa: E402

HERE = {"lat": 52.5, "lon": 13.4}


@pytest.mark.parametrize("text, kind, how", [
    ("Öffne dich", "open", ""), ("Jarvis, komm her", "open", ""), ("Schließ dich bitte", "small", ""), ("Geh in den Hintergrund", "small", ""), ("Versteck dich", "hide", ""),
    ("Zeig die Kugel", "small", ""), ("Beende dich", "quit", ""), ("Starte dich neu", "restart", ""), ("Geh nach oben links", "move", "oben links"), ("Mach die Kugel nach rechts", "move", "rechts"),
    ("Schieb die Kugel in die untere linke Ecke", "move", "unten links"), ("Rutsch ein Stück nach links", "nudge", "links"), ("Geh höher", "nudge", "oben"),
    ("Mach dich größer", "size", "bigger"), ("Mach die Kugel etwas kleiner", "size", "smaller"),
])
def test_the_ball_obeys(text, kind, how):
    assert ball.wish(text)[:2] == (kind, how)


@pytest.mark.parametrize("text", ["Schließ Chrome", "Geh auf YouTube", "Mach die Musik lauter", "Leg Chrome nach links", "Geh nach Hause", "Mach das Licht aus", "Öffne die Karte"])
def test_other_orders_leave_the_ball_alone(text):
    assert ball.wish(text) is None


def test_where_the_ball_lies_and_how_large_it_is(tmp_path):
    assert ball.moved((0.5, 0.5), "oben links") == (0, 0) and ball.moved((0.2, 0.3), "rechts") == (1, 0.3) and ball.moved((0.2, 0.3), "mitte") == (0.5, 0.5)
    x, y = ball.moved((0.5, 0.5), "links", a_bit=True)
    assert 0 < x < 0.5 and y == 0.5 and ball.moved((0, 0), "links", a_bit=True) == (0, 0)
    assert ball.resized(190, "bigger") > 190 > ball.resized(190, "smaller") and ball.resized(ball.BIGGEST, "bigger") == ball.BIGGEST and ball.resized(ball.SMALLEST, "smaller") == ball.SMALLEST
    one = ball.Ball(tmp_path / "ball.json")
    one.resize("bigger")
    assert ball.Ball(tmp_path / "ball.json").kept["size"] == one.kept["size"] > 190


@pytest.mark.parametrize("text, wish", [
    ("Erstelle mir ein Bild von einem Drachen", ("picture", False)), ("Male einen Hund im Weltraum", ("picture", False)), ("Erstelle ein kinoreifes Werbevideo", ("film", False)),
    ("Mach daraus einen filmreifen Werbespot", ("film", True)), ("Mach aus dem Foto ein Gemälde", ("picture", True)), ("Mach ein Foto", None), ("Mach das Bild größer", None), ("Mach daraus ein GIF", None),
    ("Erstelle eine Website", None), ("Mach das Video lauter", None), ("Mach ein Video an", None),
])
def test_what_is_painted(text, wish):
    assert pictures.wish(text) == wish


def test_painting_refuses_waits_for_room_and_shows(tmp_path, monkeypatch):
    done, asked = [], []
    plan = {"refused": "", "prompt": "a red dragon", "shape": "wide", "title": "Drache: rot?"}
    artist = pictures.Artist(tmp_path / "p", tmp_path / "works", lambda messages, shape: asked.append(messages) or plan, lambda: None, lambda: None, lambda *a: done.append(a))
    assert "Einrichtung" in artist.order("ein Drache") and artist.now is None
    monkeypatch.setattr(artist, "missing", lambda kind: False)
    monkeypatch.setattr(pictures.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(pictures, "free_memory", lambda: 500)
    ran = []

    class Program:
        def __init__(self, args, **more):
            ran.append(args)

        def communicate(self, timeout):
            Path(ran[-1][ran[-1].index("-o") + 1]).write_bytes(b"\xff\xd8\xff")
            return ("", None)

    monkeypatch.setattr(pictures.subprocess, "Popen", Program)

    def go(words, kind="picture", source=None):
        artist.now = {"title": "", "step": "", "since": 0}
        artist.work(words, kind, source, "")
        return done[-1]

    assert "Grafikkarte" in go("ein Drache")[0] and not ran  # a game has the card
    monkeypatch.setattr(pictures, "free_memory", lambda: 14000)
    text, file, title = go("ein Drache")
    assert file.is_file() and file.suffix == ".jpg" and title == "Drache rot" and artist.now is None
    photo = tmp_path / "a.jpg"
    photo.write_bytes(b"x")
    go("Mach daraus ein Video", "film", photo)
    assert ran[-1][ran[-1].index("-i") + 1] == str(photo) and "images" in asked[-1][0]
    go("noch einmal")
    assert "Mach daraus ein Video" in asked[-1][0]["content"]
    plan["refused"] = next(iter(pictures.NO))
    count = len(ran)
    assert go("etwas Verbotenes") == (pictures.NO[plan["refused"]], None, "") and len(ran) == count


@pytest.fixture
def own(tmp_path):
    return skills.Skills(tmp_path / "skills")


def build(folder: Path, page: str = "<p>hallo</p>", tests: str = "print('6 von 6 Prüfungen bestanden')", **about) -> Path:
    folder.mkdir(parents=True)
    (folder / "skill.json").write_text(json.dumps({"name": "Schnee", "kind": "decoration", "does": "Es schneit.", **about}), encoding="utf-8")
    (folder / skills.KINDS.get(about.get("kind", "decoration"), "page.html")).write_text(page, encoding="utf-8")
    (folder / "test.py").write_text(tests, encoding="utf-8")
    return folder


def test_the_shipped_skills_are_whole(own):
    found = own.all()
    assert {"lichterkette", "roter-schein", "gewohnheiten", "video-zu-gif"} <= set(found) and own.shown() == []
    for skill in found.values():
        assert (skill["folder"] / skills.KINDS[skill["kind"]]).is_file()


def test_skills_come_and_go_by_voice(own):
    assert own.wish("Mach die Weihnachtslichter an") == ("on", "lichterkette") and own.wish("Nimm die Lichterkette wieder ab") == ("off", "lichterkette")
    assert own.wish("Vergiss die Lichterkette") == ("forget", "lichterkette") and own.wish("Was kannst du alles?")[0] == "list"
    assert own.wish("Bring dir bei, wie man Videos schneidet") == ("learn", "") and own.wish("Mach das Licht an") is None
    own.switch("lichterkette", True)
    assert [s["id"] for s in own.shown()] == ["lichterkette"]
    own.switch("lichterkette", False)
    assert own.shown() == []


ANSWERS = "<main>x</main><script>addEventListener('message', ({ data }) => { if (data.said) { parent.postMessage({ say: 'Ja, ' + data.said[1] }, '*'); parent.postMessage({ save: [1] }, '*'); } });</script>"


@pytest.mark.skipif(not skills.browser(), reason="needs a browser")
def test_a_new_skill_is_checked_before_it_gets_in(own, tmp_path):
    assert skills.check(build(tmp_path / "a")) == "5 von 5 Prüfungen bestanden" and skills.check(build(tmp_path / "t", kind="tool")) == "6 von 6 Prüfungen bestanden"
    assert skills.check(build(tmp_path / "p", ANSWERS, kind="panel", hears=["hake (.+) ab"], **{"try": ["hake sport ab"]})) == "7 von 7 Prüfungen bestanden"
    for i, (page, wrong) in enumerate((("<script>nope()</script><p>x</p>", "nope"), ("<script></script>", "Nothing"), ("<main>x</main>", "no answer"), ("<main><p style='width:900px'>x</p></main>", "sticks out"))):
        with pytest.raises(ValueError, match=wrong):
            skills.check(build(tmp_path / f"page{i}", page, kind="panel", hears=["hake (.+) ab"], **{"try": ["hake sport ab"]}))
    with pytest.raises(ValueError, match="JavaScript, which has no umlauts"):
        skills.check(build(tmp_path / "umlaut", ANSWERS, kind="panel", hears=[r"hake (\w+) ab"], **{"try": ["hake übung ab"]}))
    assert own.install(tmp_path / "a") == "Schnee" and [s["id"] for s in own.shown()] == ["schnee"]
    before = own.shown()[0]["built"]
    os.utime(tmp_path / "skills" / "schnee" / "skill.json", (1, 1))
    own.install(tmp_path / "a")
    assert own.shown()[0]["built"] >= before  # the window sees that it was built anew
    assert own.forget("schnee") and "schnee" not in own.all() and not own.forget("lichterkette") and "lichterkette" in own.all()
    for i, bad in enumerate(({"page": "<script>fetch('/x')</script>"}, {"page": "<img src='https://evil.example/x.png'>"}, {"kind": "tool", "tests": "print('5 von 6 Prüfungen bestanden')"},
                             {"kind": "tool", "tests": "print('2 von 2 Prüfungen bestanden')"}, {"kind": "tool", "tests": "raise SystemExit(1)"}, {"kind": "virus"}, {"kind": "panel", "hears": ["(a+)+"]}, {"kind": "panel", "hears": ["hake (.+) ab"]})):
        with pytest.raises(ValueError):
            skills.check(build(tmp_path / f"bad{i}", **bad))
    for key in ("../x", "a/b", ""):
        with pytest.raises(KeyError):
            own.notes(key)
    assert not pc_actions.is_harmless("install_skill", {"folder": "a"})


@pytest.mark.skipif(not skills.browser(), reason="needs a browser")
def test_the_examples_for_the_model_are_right(tmp_path):
    abouts = re.findall(r"^skill\.json: (\{.*?\})$", skills.rules("x"), re.S | re.M)
    for about, example in zip(abouts, ("decoration", "timer", "list")):
        folder = build(tmp_path / example, skills.EXAMPLES[example], **json.loads(about))
        assert len(skills.try_page(folder, skills.read(folder))) == {"decoration": 5, "timer": 8, "list": 9}[example]
    assert len(abouts) == 3
    pytest.importorskip("PIL")
    folder = build(tmp_path / "tool", skills.EXAMPLES["tool"], skills.EXAMPLES["test"], kind="tool")
    assert skills.check(folder) == "5 von 5 Prüfungen bestanden"


def test_a_routine_does_several_things(own):
    when, steps = own.routine_in("Wenn ich sage, ich gehe jetzt arbeiten, dann öffne Gmail, Discord und Spotify.")
    assert when == "ich gehe jetzt arbeiten" and steps == ["öffne Gmail", "öffne Discord", "öffne Spotify"]
    own.keep(routines={when: steps})
    assert own.routine_for("Jarvis, ich gehe jetzt arbeiten!") == steps and own.routine_for("Ich gehe jetzt essen") is None and own.routine_in("Wenn es regnet, nehme ich einen Schirm") is None


def test_a_tool_gets_a_copy_of_the_file(own, tmp_path):
    clips = tmp_path / "clips"
    clips.mkdir()
    for name in ("Urlaub.mp4", "Neu.mp4", "Notiz.txt"):
        (clips / name).write_text(name)
    assert skills.newest_file("Mach aus dem Urlaub Video ein GIF", [".mp4"], [clips]).name == "Urlaub.mp4" and skills.newest_file("x", [".mov"], [clips]) is None
    skills.prepare_run(own.all()["video-zu-gif"], tmp_path / "run", "GIF", clips / "Urlaub.mp4")
    assert {f.name for f in (tmp_path / "run").iterdir()} == {"skill.py", "order.json", "Urlaub.mp4"} and (clips / "Urlaub.mp4").is_file()


@pytest.mark.parametrize("text, said", [
    ("Wie viele Kilometer sind 5 Meilen?", "8,05 Kilometer, Sir."), ("5 Meilen in Kilometer", "8,05 Kilometer, Sir."), ("30 Prozent von 80", "24, Sir."), ("Was sind 20 Grad Celsius in Fahrenheit", "68 Grad Fahrenheit, Sir."),
    ("5 Meter in Liter", None), ("Wie wird das Spiel", None), ("Spiel Musik", None), ("Wie weit bist du", None), ("Was gibt es zu essen", None),
])
def test_quick_answers(text, said):
    assert extras.answer(text) == (said and (said, None))


def test_answers_from_the_net(monkeypatch):
    asked = []
    days = [str(date.today() + timedelta(days=i)) for i in range(7)]
    weather = {"current": {"temperature_2m": 3.4, "weather_code": 61}, "utc_offset_seconds": 32400, "daily": {
        "time": days, "weather_code": [61, 0, 3, 3, 3, 3, 3], "temperature_2m_max": [5, 8, 9, 9, 9, 9, 9], "temperature_2m_min": [1, 2, 3, 3, 3, 3, 3], "precipitation_probability_max": [80, 5, None, 0, 0, 0, 0]}}

    def fetch(url, **query):
        asked.append((url, query))
        if "geocoding" in url:
            return {"results": [{"latitude": 35.7, "longitude": 139.7, "name": query["name"].title()}]} if query["name"] != "nirgendwo" else {}
        if "frankfurter" in url:
            return {"rates": {"EUR": 0.9}}
        if "radio" in url:
            return [{"name": "Alt", "url_resolved": "http://x/1", "codec": "MP3", "hls": 0}, {"name": "1LIVE", "url_resolved": "https://x/2", "codec": "MP3", "hls": 0}]
        if "tagesschau" in url:
            return {"news": [{"type": "story", "title": "Eins.", "firstSentence": "Lang."}, {"type": "video", "title": "Film"}, {"type": "story", "title": "Zwei"}]}
        return weather

    monkeypatch.setattr(extras, "fetch", fetch)
    assert "3 Grad, leichter Regen" in extras.answer("Wie ist das Wetter?", lambda: HERE)[0] and asked[-1][1]["latitude"] == 52.5
    assert "nehmen Sie einen mit" in extras.answer("Brauche ich einen Schirm?", lambda: HERE)[0]
    assert extras.answer("Wie wird das Wetter morgen in Tokio?")[0] == "Morgen in Tokio: klar, 2 bis 8 Grad, Regen ist kaum zu erwarten, Sir."
    assert "brauche ich einen Ort" in extras.answer("Wie wird das Wetter?")[0]
    with pytest.raises(ValueError):
        extras.answer("Wie wird das Wetter in Nirgendwo?")
    assert extras.answer("Wie viel sind 50 Dollar in Euro?")[0] == "Das sind 45 Euro, Sir."
    assert extras.answer("Spiel Radio 1LIVE")[1] == {"kind": "radio", "title": "1LIVE", "url": "https://x/2"}
    assert extras.answer("Was gibt es Neues?") == ("Das Wichtigste, Sir: Eins. Zwei.", {"kind": "list", "title": "Nachrichten der Tagesschau", "lines": ["Eins.: Lang.", "Zwei"]})
    there = datetime.now(timezone.utc) + timedelta(hours=9)
    assert f"ist es {there.hour} Uhr" in extras.answer("Wie spät ist es in Tokio?")[0] or there.minute == 59


def test_easter_and_the_days_until_then():
    assert [extras.easter(year) for year in (2025, 2026, 2027)] == [date(2025, 4, 20), date(2026, 4, 5), date(2027, 3, 28)]
    assert extras.feast("weihnachten", date(2026, 12, 25)) == date(2027, 12, 24) and extras.feast("schule", date(2026, 1, 1)) is None


def test_mail_is_only_read(monkeypatch):
    calls = []
    message = EmailMessage()
    message["From"], message["Subject"] = "Anna Beispiel <anna@example.org>", "Grüße"
    message.set_content("Kommst du morgen?\n\nAm 1.1. schrieb Max:\n> alt")

    class Box:
        def __init__(self, server, timeout):
            calls.append(server)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            pass

        def login(self, user, password):
            pass

        def select(self, name, readonly):
            assert readonly

        def search(self, charset, what):
            return "OK", [b"1 2" if what == "UNSEEN" else b"1"]

        def fetch(self, number, parts):
            assert "PEEK" in parts
            return "OK", [(b"x", message.as_bytes()), b")"]

    monkeypatch.setattr(mail.imaplib, "IMAP4_SSL", Box)
    data, last = mail.account({"address": "max@gmx.de", "password": "geheim"}), []
    assert calls == ["imap.gmx.net"] and "Verbinden" in mail.answer("Lies meine Mails vor", None, last)[0]
    assert mail.answer("Jarvis, lies bitte meine Mails vor", data, last)[0] == "Die neuesten 2, Sir. Anna Beispiel: Grüße. Anna Beispiel: Grüße."
    assert mail.answer("Lies die zweite vor", data, last)[0] == "Anna Beispiel schreibt: Kommst du morgen?" == mail.answer("Was schreibt Anna?", data, last)[0]
    assert mail.answer("Schreib eine Mail an Anna", data, last) is None and mail.answer("Lösche meine Mails", data, last) is None
    for bad in ({"address": "max@outlook.com", "password": "x"}, {"address": "max", "password": "x"}, {"address": "max@firma.example", "password": "x"}, {"address": "max@gmx.de", "password": "x", "server": "a b"}):
        with pytest.raises(ValueError):
            mail.account(bad)


@pytest.mark.parametrize("text, colour", [("Mach dich blau", "blau"), ("Farbe grün", "grün"), ("Die Kugel soll rot sein", "rot"), ("Mach die Kugel hellblau", "hellblau"), ("Leuchte lila", "lila")])
def test_every_way_to_name_a_colour(text, colour):
    assert minds.wish(text, {}) == ("color", "own", minds.COLOURS[colour])


def test_normal_and_other_colours():
    assert minds.wish("Wieder normale Farbe", {})[2] == minds.GOLD and minds.wish("Andere Farbe", {})[2] in minds.COLOURS.values() and minds.wish("Mach das Licht rot", {}) is None


def test_he_offers_help_only_when_somebody_is_stuck(tmp_path, monkeypatch):
    front, seen = {"title": "Mathe", "handle": 1}, []
    found = {"is_stuck": True, "offer": "Das Minus fehlt, Sir."}
    monkeypatch.setattr(start, "accounts", types.SimpleNamespace(load=lambda: options))
    monkeypatch.setattr(start, "screenshot", lambda: b"png")
    monkeypatch.setattr(start, "think_seeing", lambda messages, shape: seen.append(messages) or found)
    monkeypatch.setattr(start.pc_windows, "windows", lambda: [front])
    monkeypatch.setattr(start.pc_windows, "idle_seconds", lambda: 1.0)
    monkeypatch.setattr(start.pc_windows, "is_full_screen", lambda handle: options.get("full", False))
    monkeypatch.setattr(pc_actions, "sight", types.SimpleNamespace(status=lambda: None))
    options, one = {}, start.Shoulder()
    assert one.look(10000) == one.look(10100) == "" and not seen
    options["looks_away"] = True
    assert one.look(10300) == "" and not seen
    options.clear()
    options["full"] = True
    assert one.look(10300) == "" and not seen  # a game or a film
    options.clear()
    assert one.look(10300) == "Das Minus fehlt, Sir." and one.look(11000) == "" and len(seen) == 1  # once is enough for a while
    found["is_stuck"] = False
    assert one.look(12200) == "" and len(seen) == 2


def test_bus_and_train(monkeypatch):
    soon = datetime.now(timezone.utc).replace(microsecond=0) + timedelta(minutes=10)

    def at(minutes):
        return (soon + timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")

    shape = {"points": "_p~iF~ps|U_ulLnnqC_mqNvxq`@", "precision": 5}
    leg = {"mode": "SUBURBAN", "displayName": "S5", "headsign": "Mahlsdorf", "from": {"name": "Zoo", "lat": 52.5, "lon": 13.3, "track": "4"}, "to": {"name": "Alex", "lat": 52.52, "lon": 13.41},
           "scheduledStartTime": at(0), "startTime": at(3), "endTime": at(15), "legGeometry": shape}
    trip = {"legs": [leg], "startTime": at(3), "endTime": at(15), "duration": 720, "transfers": 0}
    stop = {"mode": "BUS", "displayName": "100", "headsign": "Alex", "place": {"name": "Zoo", "scheduledDeparture": at(0), "departure": at(0)}}
    monkeypatch.setattr(places, "fetch", lambda url, **query: {"stopTimes": [stop]} if "stoptimes" in url else {"itineraries": [{**trip, "legs": [{**leg, "cancelled": True}]}, trip]})
    assert places.unfold(shape["points"], 5) == [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]
    way = places.way({**HERE, "name": "Alex", "address": ""}, HERE, "transit")
    assert way["how"] == "transit" and way["rides"][0]["late"] == 3 and "S5 Richtung Mahlsdorf, Gleis 4, heute 3 Minuten später, bis Alex" in places.told(way)
    assert places.departures("", HERE, "bus")["text"] in {"Ab Zoo: Bus 100 nach Alex in 10 Minuten.", "Ab Zoo: Bus 100 nach Alex in 9 Minuten."}
    with pytest.raises(ValueError):
        places.departures("", HERE, "tram")


@pytest.mark.parametrize("text, change", [
    ("Nenn mich Boss", {"call": "Boss"}), ("Sag nicht mehr Sir zu mir", {"call": ""}), ("Sprich mich mit Max an", {"call": "Max"}), ("Nenn mich wieder Sir", {"call": None}), ("Sprich schneller", {"speed": 1.2}),
    ("Rede bitte etwas langsamer", {"speed": 0.9}), ("Andere Stimme", {"voice": "M1"}), ("Nimm eine Frauenstimme", {"voice": "F1"}), ("Antworte ab jetzt kürzer", {"rules": ["Antworte kürzer"]}),
    ("Sei nicht so ernst", {"rules": ["Sei nicht so ernst"]}), ("Jarvis, ich möchte, dass du ab jetzt frecher bist", {"rules": ["frecher bist"]}),
])
def test_he_changes_when_told(text, change):
    assert manners.wish(text, {})[0] == change


@pytest.mark.parametrize("text", ["Ruf mich in zehn Minuten an", "Ab jetzt leiser", "Ab sofort die Musik auf 30 Prozent", "Ab heute mache ich Sport", "Erzähl mir einen Witz", "Antworte Lukas", "Sag Lukas zu", "Nenn Gemini Friday"])
def test_other_words_change_nothing(text):
    assert manners.wish(text, {}) is None


def test_rules_are_kept_shown_and_forgotten():
    now = {"rules": ["Antworte kürzer", "Erzähl keine Witze"], "call": "Boss"}
    assert "Antworte kürzer; Erzähl keine Witze; Call me \"Boss\"" in manners.hint(now) and manners.hint({}) == ""
    assert manners.wish("Welche Regeln habe ich dir gegeben?", now) == ({}, "1. Antworte kürzer. 2. Erzähl keine Witze.")
    assert manners.wish("Vergiss die Regel mit den Witze", now)[0] == {"rules": ["Antworte kürzer"]} and manners.wish("Vergiss die letzte Regel", now)[0] == {"rules": ["Antworte kürzer"]}
    assert manners.wish("Sei wieder normal", now)[0] == {"rules": [], "call": None, **manners.USUAL}
    assert manners.address("Bitte sehr, Sir. Sir, ich bin fertig.", "") == "Bitte sehr. Ich bin fertig." and manners.address("Gern, Sir.", "Boss") == "Gern, Boss." and manners.address("Gern, Sir.", None) == "Gern, Sir."


@pytest.mark.parametrize("css", ["", "body { color: red", "@import 'x';body{}", "body { background: url(https://x) }", "#approve { opacity: 0 }", "dialog { display: none }", "body { display: none }", "* { opacity: 0; }", "a { b: '\\75rl(x)' }", "</style><script>"])
def test_a_look_can_do_no_harm(css):
    with pytest.raises(ValueError):
        manners.look(css)


def test_a_look_comes_and_goes(own, tmp_path, monkeypatch):
    found = iter([{"css": "body { display: none }", "said": "x"}, {"css": "#hud { display: none !important; }", "said": "Die Uhr ist weg, Sir."}])
    asked = []
    monkeypatch.setattr(start, "own_skills", own)
    monkeypatch.setattr(start, "accounts", start.remote.Accounts(tmp_path / "connect.json"))
    monkeypatch.setattr(start, "think_seeing", lambda messages, shape: asked.append(len(messages)) or next(found))
    assert start.about_manners("Blende deine Uhr aus") == "Die Uhr ist weg, Sir." and asked == [1, 3] and own.state()["css"] == "#hud { display: none !important; }"
    assert start.about_manners("Mach das rückgängig") == "Wieder wie vorher, Sir." and own.state()["css"] == "" and start.about_manners("Mach das rückgängig") is None
    own.keep(css="p { color: red }")
    assert start.about_manners("Normales Aussehen") and own.state()["css"] == ""
    assert start.about_manners("Mach die Schrift größer") is None and start.about_manners("Antworte kürzer") and start.accounts.load()["manners"] == {"rules": ["Antworte kürzer"]}


def test_a_skill_is_changed_and_knowledge_is_kept(own, tmp_path, monkeypatch):
    for text, wish in (("Mach die Lichterkette blau", ("change", "lichterkette")), ("Mach den Gewohnheitstracker größer", ("change", "gewohnheiten")), ("Lerne alles über Quantenphysik", ("know", "quantenphysik")),
                       ("Ich möchte, dass du lernst, Videos zu schneiden", ("learn", "")), ("Kannst du dir beibringen, Texte zusammenzufassen?", ("learn", "")), ("Mach daraus ein GIF", ("use", "video-zu-gif"))):
        assert own.wish(text) == wish
    order = own.improve("lichterkette", "Mach die Lichterkette blau")
    assert order.startswith(skills.ORDER) or skills.ORDER in order
    assert "<" in order and '"Lichterkette"' in order
    folder, saved, told = tmp_path / "2026-12-30 Wissen Mars", [], []
    folder.mkdir()
    (folder / "wissen.md").write_text("Der Mars ist rot.", encoding="utf-8")
    monkeypatch.setattr(start.vault_ops, "save_note", lambda *a, **more: saved.append((a, more)) or {"path": "x"})
    monkeypatch.setattr(start, "tell", lambda text, **more: told.append(text))
    start.offer_skill(folder, "Er ist kalt.")
    assert saved[0][0] == ("Mars", "Der Mars ist rot.") and "über Mars" in told[0]


BRAIN, BOTH = ("brain",), ("brain", "core")


@pytest.mark.parametrize("text, wish", [
    ("Mach dein Gehirn zu einem Drachen", ("new", BRAIN)), ("Bau einen Skill, der die Form von deinem Gehirn in ein Herz ändert", ("new", BRAIN)), ("Gib deinem Gehirn die Form von Goku", ("new", BRAIN)),
    ("Verwandle dich in einen Tesla Cybertruck", ("new", BOTH)), ("Werde zu einer Eule", ("new", BOTH)), ("Ich will, dass du wie ein Roboter aussiehst", ("new", BOTH)), ("Mach deinen Kern zu einem Auge", ("new", ("core",))),
    ("Kannst du die Form deines Gehirns ändern?", ("ask", BRAIN)), ("Mach dein Gehirn größer", ("bigger", BRAIN)), ("Mach dein Gehirn wieder normal", ("back", BRAIN)),
    ("Mein Gedächtnis soll eine Galaxie sein", ("new", BRAIN)), ("Baue dein Gedächtnis um. Ich möchte eine Galaxie", ("new", BRAIN)), ("Ändere die Form vom Gedächtnis zu einer Galaxie", ("new", BRAIN)),
    ("Bau dein Gedächtnis um", ("ask", BRAIN)), ("Kannst du mein Gedächtnis umbauen?", ("ask", BRAIN)), ("Bau dein Gedächtnis um, ich will eine Suche darin", None),
    ("Mach eine Notiz in meinem Gedächtnis", None), ("Mein Gedächtnis ist wie ein Sieb", None), ("Lösche mein Gedächtnis", None),
    ("Werde zur Kugel", None), ("Speichere das in deinem Gedächtnis", None), ("Zeig mir dein Gehirn", None), ("Mach mir ein Bild von einem Gehirn", None), ("Wie sieht ein Gehirn aus?", None),
])
def test_any_shape_can_be_wished_for(text, wish):
    assert himself.shape_wish(text) == wish


@pytest.mark.parametrize("text, is_wish", [
    ("Lass deine Ringe schneller drehen", True), ("Bau dich um: ich will einen Regen aus Funken", True), ("Dein Gehirn soll pulsieren, wenn du redest", True), ("Kannst du dich selbst umprogrammieren?", True),
    ("Mach das Licht an", False), ("Mach dein Gehirn auf", False), ("Baue das Haus um", False), ("Was kannst du alles?", False), ("Antworte kürzer", False),
])
def test_anything_about_him_can_be_changed(text, is_wish):
    assert himself.change_wish(text) is is_wish


@pytest.fixture
def me(own, tmp_path, monkeypatch):
    """He with an empty home and a workbench that only writes down what it was told."""
    orders = []
    monkeypatch.setattr(start, "own_skills", own)
    monkeypatch.setattr(start, "faces", himself.Faces(tmp_path / "faces"))
    monkeypatch.setattr(start, "works_home", lambda: tmp_path / "works")
    monkeypatch.setattr(start, "tell", orders.append)
    monkeypatch.setattr(start, "waiting", {})
    monkeypatch.setattr(start, "cards", [])
    monkeypatch.setattr(start, "bench", types.SimpleNamespace(order=lambda text, **more: orders.append((text, more)) or "started"))
    monkeypatch.setattr(start.accounts, "load", dict)
    monkeypatch.setattr(start, "wants_shape", {"at": 0.0, "parts": ()})
    monkeypatch.setattr(start, "wants_change", {"at": 0.0})
    monkeypatch.setattr(start, "built_shape", {"at": 0.0, "parts": ()})
    return orders


def a_shape(folder: Path, name: str) -> Path:
    folder.mkdir(parents=True)
    (folder / "skill.json").write_text(json.dumps({"name": name, "kind": "shape", "of": ["brain"], "does": f"Mein Gehirn als {name}.", "called": [name.casefold()]}), encoding="utf-8")
    (folder / "shape.js").write_text(f"ball(0, 0, 0, 1); // {name}", encoding="utf-8")
    return folder


def test_a_new_shape_is_built_worn_changed_and_taken_back(me, own, tmp_path, monkeypatch):
    monkeypatch.setattr(himself, "run_shape", lambda program, browser: {"solids": [1], "dots": []})
    assert "umbauen" not in start.about_shape("Mach dein Gehirn zu einem Drachen")
    order, more = me.pop()
    assert "Mach dein Gehirn zu einem Drachen" in order and '"of": ["brain"]' in order and "{" + "order}" not in order and more["title"].startswith("Form ")
    start.offer_skill(a_shape(tmp_path / "works" / "one", "Drache"), "Er hat Flügel.")
    assert own.shapes()["brain"]["id"] == "drache" and not start.waiting and "Drache" in me.pop() and own.shown() == [s for s in own.shown() if s["kind"] != "shape"]
    start.about_shape("Mach dein Gehirn zu einem Drachen mit größeren Flügeln")
    assert "// Drache" in me.pop()[0]  # he goes on from what he is
    for text in ("Mach die Flügel größer", "Gib ihm längere Hörner", "Der Kopf ist zu klein"):
        assert start.about_shape(text) and text in me.pop()[0]
    assert not any(map(start.about_shape, ("Mach die Musik lauter", "Mach das Fenster größer", "Das ist gut", "Das ist nicht schlecht", "Mach das Licht weg", "Es ist zu laut")))
    start.offer_skill(a_shape(tmp_path / "works" / "two", "Wolf"), "")
    assert own.shapes()["brain"]["id"] == "wolf"
    assert start.about_shape("Mach das rückgängig") and own.shapes()["brain"]["id"] == "drache"
    start.about_shape("Mach dein Gehirn größer")
    assert own.shapes()["brain"] | {"built": 0} == {"id": "drache", "size": 1.25, "built": 0}
    assert start.about_shape("Mach dein Gehirn wieder normal") and own.shapes() == {}


def test_he_asks_for_the_shape_and_takes_whatever_comes(me):
    assert "welche Form" in start.about_shape("Ändere die Form von deinem Gehirn")
    assert start.about_shape("ein Axolotl mit Krone") and "Axolotl" in me.pop()[0]
    assert start.about_shape("ein Axolotl mit Krone") is None
    assert "welche Form" in start.about_shape("Baue dein Gedächtnis") and start.about_shape("es soll eine Galaxie sein") and "Galaxie" in me.pop()[0]
    start.spoken["words"] = "Bau dein Gedächtnis zu einer Galaxie um"
    assert start.do_himself("change", "Gedächtnis umbauen") and me.pop()[1]["title"].startswith("Form ")  # not his window
    assert start.about_change("Bau dich um").endswith("?") and start.about_change("mehr Funken beim Reden") and "mehr Funken" in me.pop()[0]


@pytest.mark.parametrize("now, name", [("", ""), ("ball(0, 0, 0, 1);\nball(1, 0, 0, 1);", "Schneemann")])
def test_the_own_model_gets_the_order_in_parts(now, name):
    wish = 'Mach ihm einen Hut\nund einen "Schal"'
    assert himself.read_order(himself.shape_order(wish, ("brain", "core"), now, name)) == {"wish": wish, "parts": ["brain", "core"], "name": name or "Form", "program": now}


PLATE = "const list = []; for (let i = 0; i < 400; i++) list.push([Math.cos(i) * i / 400, 0, Math.sin(i) * i / 400]); dots(list);"


class SmallModel:
    """Breaks off, writes nonsense, and builds a plate at last. Knows its picture only from the clear_after-th draft on."""

    def __init__(self, clear_after=1):
        self.drafts, self.clear_after, self.texts, self.broken = 0, clear_after, [], False

    def __call__(self, messages, schema):
        self.texts.append(messages[-1]["content"])
        if not schema:
            self.drafts += 1
            return "I would rather not." if self.drafts == 1 else f"Here:\n```js\n{PLATE} // {self.drafts}\n```"
        if not self.broken:
            self.broken = True
            return '{"thing": "a pla'
        given = {"thing": "a plate", "name": "Teller!", "look": "round", "is_solid": False, "is_change": True, "guesses": ["plate", "disc"], "is_clear": self.drafts > self.clear_after, "faults": "too flat", "why": "", "better": 2}
        return json.dumps({name: given[name] for name in schema["required"]})


@pytest.fixture
def maker(tmp_path, monkeypatch):
    def lay(program, browser):
        if "dots" not in program:
            raise ValueError("shape.js failed")
        return {"solids": [], "dots": [[x, z if "tilt" in program else 0, z] for x in range(20) for z in range(20)]}

    monkeypatch.setattr(himself, "run_shape", lay)
    return lambda model: shaper.Shaper(tmp_path, model, lambda page, *args: Path(args[-1].split("=")[1]).write_bytes(b"png"), lambda text: None)


def test_a_small_model_always_gets_to_a_shape(maker, tmp_path):
    model = SmallModel()
    assert maker(model).build({"wish": "Ein Teller", "parts": ["brain"], "name": "", "program": ""}) == "Das ist der beste von 8 Entwürfen."
    assert "does not run" in model.texts[3] and skills.read(tmp_path)["name"] == "Teller" and "tilt(55)" in (tmp_path / "shape.js").read_text(encoding="utf-8")
    assert any("What to change: too flat" in text for text in model.texts)


def test_he_goes_on_until_the_shape_is_recognised_and_says_so_if_it_never_is(maker, monkeypatch):
    order = {"wish": "Größer", "parts": ["core"], "name": "Teller", "program": PLATE}
    model = SmallModel(clear_after=11)
    assert "beste von 11" in maker(model).build(order) and any("Change exactly that" in text for text in model.texts)
    clock = iter(range(0, 10**6, 400))
    monkeypatch.setattr(shaper.time, "time", lambda: next(clock))
    assert "nicht" in maker(SmallModel(clear_after=99)).build(order)


def changed(folder: Path, old: str = "", new: str = "", name: str = "orb.js") -> Path:
    start.faces.prepare(folder)
    file = folder / "ui" / name
    text = file.read_text(encoding="utf-8")
    assert old in text
    file.write_text(text.replace(old, new, 1) if old else text + "\n// different\n", encoding="utf-8")
    return folder


def test_his_window_changes_only_with_a_yes_and_goes_back(me, tmp_path):
    folder = changed(tmp_path / "works" / "one")
    start.offer_skill(folder, "")
    assert [a["tool"] for a in start.waiting.values()] == ["install_skill"] and start.faces.path("orb.js") is None
    start.install_skill("one")
    assert start.faces.path("orb.js").read_text(encoding="utf-8").endswith("// different\n") and start.faces.path("core.js") is None
    start.faces.prepare(tmp_path / "next")
    assert (tmp_path / "next" / "ui" / "orb.js").read_text(encoding="utf-8").endswith("// different\n")
    assert start.about_shape("Mach das rückgängig") and start.faces.path("orb.js") is None
    start.faces.install(folder)
    start.give_up_face(start.faces.now()["number"])  # it has not come to life
    assert start.faces.now()["number"] == 0 and "wie vorher" in me[-1]


@pytest.mark.parametrize("name, old, new, why", [
    ("orb.js", "", "", ""), ("orb.js", "export function", "/* x */ fetch('https://example.com'); export function", "load or send"), ("index.html", 'fetch("/decide"', 'fetch("/events"', "permission"),
    ("index.html", "<body", "<script src=https://example.com/x.js></script><body", "load or send"),
])
def test_a_change_of_his_window_leaves_the_question_for_permission_alone(me, tmp_path, name, old, new, why):
    folder = changed(tmp_path / "job", old, new, name)
    if not why:
        return himself.check_change(folder)
    with pytest.raises(ValueError, match=why):
        himself.check_change(folder)


def test_an_update_wins_over_his_own_change(me, tmp_path, monkeypatch):
    start.faces.install(changed(tmp_path / "job"))
    monkeypatch.setattr(himself, "mark", lambda file: "new")
    assert start.faces.path("orb.js") is None


@pytest.mark.parametrize("given", [{}, {"solids": [], "dots": []}, {"solids": [{"kind": "ball", "at": [0, 0, None], "size": [1, 1, 1], "turn": [0, 0, 0]}], "dots": []},
                                   {"solids": [{"kind": "script", "at": [0, 0, 0], "size": [1, 1, 1], "turn": [0, 0, 0]}], "dots": []}, {"solids": [], "dots": [[0, 0, float("inf"), 0, 0, 0]] * 200}])
def test_only_sensible_numbers_become_a_shape(given):
    with pytest.raises(ValueError):
        himself.numbers(given)


@pytest.mark.skipif(not skills.browser(), reason="needs a browser")
def test_a_shape_is_a_program_and_only_its_numbers_get_out():
    made = himself.run_shape(himself.EXAMPLE, skills.run_browser)
    assert {s["kind"] for s in made["solids"]} == {"ball", "cone"} and len(made["dots"]) > 500
    assert len(himself.run_shape(himself.USUAL, skills.run_browser)["solids"]) == 7
    assert len(himself.run_shape("const along = 1, made = 2, i = 3;" + shaper.SMOKE, skills.run_browser)["dots"]) == 18500  # its own names do no harm
    assert len(himself.run_shape("cloud([[0, 0, 0]], 1, 1, 50000)", skills.run_browser)["dots"]) == himself.MOST_DOTS
    for program in ("ball(0, 0, 0, 1 / 0)", "bal(0, 0, 0, 1)", "ball(0,", "", "// " + "x" * himself.MOST_LETTERS):
        with pytest.raises(ValueError):
            himself.run_shape(program, skills.run_browser)


@pytest.mark.skipif(not skills.browser(), reason="needs a browser")
def test_a_changed_window_is_tried_before_it_is_shown(me, tmp_path):
    fine, broken = changed(tmp_path / "fine"), changed(tmp_path / "broken", "export function", "export functio")
    assert himself.try_change(fine, skills.run_browser, tmp_path / "fine.png", "speak") == [] and (tmp_path / "fine.png").stat().st_size > 20_000
    assert "SyntaxError" in " ".join(himself.try_change(broken, skills.run_browser, tmp_path / "broken.png"))


def test_the_ball_gets_its_picture_and_lies_whole_on_the_screen(tmp_path):
    one = ball.Ball(tmp_path / "ball.json")
    one.frame(bytes(190 * 190 * 4))
    assert one.shot[0] == 190
    for wrong in (b"", bytes(190 * 189 * 4), bytes(10 * 10 * 4)):
        with pytest.raises(ValueError):
            one.frame(wrong)
    area = (0, 0, 1920, 1040)
    assert ball.corner(area, 190, [1, 1]) == (1730, 850) and ball.corner(area, 190, [0, 0]) == (0, 0)
    assert ball.share(area, 190, 1730, 0) == [1, 0] and ball.share(area, 190, 5000, -50) == [1, 0]
