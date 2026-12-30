# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Everyday questions answered at once and for nothing: weather, news, money, units, time anywhere, radio, football, dice.

answer() returns what Jarvis says and what the window shows with it, or None for everything else. The services are
free and need no account; they get a place or a word, never who asks.
"""

import random
import re
import secrets
import subprocess
import time
from datetime import date, datetime, timedelta, timezone

from places import fetch, meters

WEATHER, PLACE = "https://api.open-meteo.com/v1/forecast", "https://geocoding-api.open-meteo.com/v1/search"
AIR = "https://air-quality-api.open-meteo.com/v1/air-quality"
NEWS, MONEY = "https://www.tagesschau.de/api2u/homepage/", "https://api.frankfurter.dev/v1/latest"
RADIO, FOOTBALL = "https://de1.api.radio-browser.info/json/stations/search", "https://api.openligadb.de/"
HISTORY = "https://api.wikimedia.org/feed/v1/wikipedia/de/onthisday/selected/"
SKY = {0: "klar", 1: "meist sonnig", 2: "leicht bewölkt", 3: "bedeckt", 45: "neblig", 48: "neblig", 51: "leichter Nieselregen", 53: "Nieselregen", 55: "Nieselregen", 56: "gefrierender Niesel", 57: "gefrierender Niesel",
       61: "leichter Regen", 63: "Regen", 65: "starker Regen", 66: "gefrierender Regen", 67: "gefrierender Regen", 71: "leichter Schneefall", 73: "Schneefall", 75: "starker Schneefall", 77: "Schneegriesel",
       80: "Schauer", 81: "Schauer", 82: "heftige Schauer", 85: "Schneeschauer", 86: "Schneeschauer", 95: "Gewitter", 96: "Gewitter mit Hagel", 99: "Gewitter mit Hagel"}
DAYS = ["montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag"]
COINS = {"euro": "EUR", "dollar": "USD", "us dollar": "USD", "pfund": "GBP", "franken": "CHF", "schweizer franken": "CHF", "yen": "JPY", "lira": "TRY", "zloty": "PLN", "kronen": "SEK", "schwedische kronen": "SEK",
         "dänische kronen": "DKK", "norwegische kronen": "NOK", "tschechische kronen": "CZK", "forint": "HUF", "yuan": "CNY", "won": "KRW", "rupien": "INR", "real": "BRL"}
UNITS = {  # word: what it measures, how much of the basic unit
    **dict.fromkeys(("millimeter", "mm"), ("m", 0.001)), **dict.fromkeys(("zentimeter", "cm"), ("m", 0.01)), **dict.fromkeys(("meter", "m"), ("m", 1)), **dict.fromkeys(("kilometer", "km"), ("m", 1000)),
    **dict.fromkeys(("meile", "meilen"), ("m", 1609.344)), **dict.fromkeys(("zoll", "inch"), ("m", 0.0254)), **dict.fromkeys(("fuss", "feet"), ("m", 0.3048)), "yard": ("m", 0.9144), "seemeilen": ("m", 1852),
    **dict.fromkeys(("gramm", "g"), ("g", 1)), **dict.fromkeys(("kilogramm", "kilo", "kg"), ("g", 1000)), "pfund": ("g", 453.592), "unzen": ("g", 28.3495), **dict.fromkeys(("tonne", "tonnen"), ("g", 1e6)),
    **dict.fromkeys(("milliliter", "ml"), ("l", 0.001)), **dict.fromkeys(("liter", "l"), ("l", 1)), "gallonen": ("l", 3.78541), "tassen": ("l", 0.24), "esslöffel": ("l", 0.015), "teelöffel": ("l", 0.005),
    **dict.fromkeys(("sekunde", "sekunden"), ("s", 1)), **dict.fromkeys(("minute", "minuten"), ("s", 60)), **dict.fromkeys(("stunde", "stunden"), ("s", 3600)), **dict.fromkeys(("tag", "tage", "tagen"), ("s", 86400)),
    **dict.fromkeys(("woche", "wochen"), ("s", 604800)), **dict.fromkeys(("jahr", "jahre", "jahren"), ("s", 31557600)), "stundenkilometer": ("v", 1), "kmh": ("v", 1), "km h": ("v", 1), "knoten": ("v", 1.852), "mph": ("v", 1.609344),
    "megabyte": ("b", 1), "gigabyte": ("b", 1000), "terabyte": ("b", 1e6), "kilobyte": ("b", 0.001)}
NUMBER = {"ein": 1, "eine": 1, "einen": 1, "einem": 1, "zwei": 2, "drei": 3, "vier": 4, "fünf": 5, "sechs": 6, "sieben": 7, "acht": 8, "neun": 9, "zehn": 10, "zwanzig": 20, "fünfzig": 50, "hundert": 100, "tausend": 1000}
COUNT = rf"(?P<n>\d+(?:[.,]\d+)?|{'|'.join(NUMBER)})"
watch = {"since": 0.0}  # the stopwatch


def plain(text: str) -> str:
    said = re.sub(r"(?<!\d)[.,]|[.,](?!\d)|[^\w\s.,-]", " ", text.casefold().replace("ß", "ss"))
    said, before = " ".join(said.split()), None
    while said != before:
        before, said = said, re.sub(r"^(?:jarvis|hey|bitte|sag mir|sag mal|sag|kannst du mir sagen|weisst du|mal|und|ok|okay|also) | (?:bitte|jarvis|sir|eigentlich|denn|mal|gerade)$", "", said).strip()
    return said


def number(value: float, digits: int = 2) -> str:
    text = f"{value:.{digits}f}"
    return (text.rstrip("0").rstrip(".") if "." in text else text).replace(".", ",")


def counted(word: str) -> float:
    return float(NUMBER.get(word) or word.replace(",", "."))


def much(value: float) -> str:
    """Two digits after the comma for everyday numbers, more for tiny ones."""
    return number(value, 2 if abs(value) >= 0.1 else 5)


def place_of(name: str, here: dict | None) -> dict | None:
    """{"lat", "lon", "name"}, or None: nobody knows where."""
    if not name:
        return here and {"lat": here["lat"], "lon": here["lon"], "name": ""}
    hits = fetch(PLACE, name=name, count=1, language="de").get("results")
    if not hits:
        raise ValueError(f"no place called {name}")
    return {"lat": hits[0]["latitude"], "lon": hits[0]["longitude"], "name": hits[0]["name"]}


def easter(year: int) -> date:
    a, b, c = year % 19, year // 100, year % 100
    d = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    e = (32 + 2 * (b % 4) + 2 * (c // 4) - d - c % 4) % 7
    f = d + e - 7 * ((a + 11 * d + 22 * e) // 451) + 114
    return date(year, f // 31, f % 31 + 1)


def feast(name: str, today: date) -> date | None:
    """The next one."""
    fixed = {"weihnachten": (12, 24), "heiligabend": (12, 24), "silvester": (12, 31), "neujahr": (1, 1), "halloween": (10, 31), "nikolaus": (12, 6), "valentinstag": (2, 14), "tag der deutschen einheit": (10, 3)}
    moving = {"ostern": 0, "karfreitag": -2, "rosenmontag": -48, "himmelfahrt": 39, "vatertag": 39, "pfingsten": 49, "fronleichnam": 60}
    days = [date(y, *fixed[name]) if name in fixed else easter(y) + timedelta(days=moving[name]) for y in (today.year, today.year + 1)] if name in fixed or name in moving else []
    return next((d for d in days if d >= today), None)


def told_weather(where: dict, words: str, today: date) -> tuple[str, dict]:
    data = fetch(WEATHER, latitude=round(where["lat"], 2), longitude=round(where["lon"], 2), timezone="auto", forecast_days=7, current="temperature_2m,apparent_temperature,weather_code,wind_speed_10m",
                 daily="weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max")
    now, days = data["current"], data["daily"]
    index = 2 if "übermorgen" in words else 1 if "morgen" in words else next(((DAYS.index(d) - today.weekday()) % 7 for d in DAYS if d in words), 0)
    high, low, rain = (round(days[key][index] or 0) for key in ("temperature_2m_max", "temperature_2m_min", "precipitation_probability_max"))
    sky, name = SKY.get(days["weather_code"][index], "wechselhaft"), f" in {where['name']}" if where["name"] else ""
    when = {0: "Heute", 1: "Morgen", 2: "Übermorgen"}.get(index, f"Am {DAYS[index and (today.weekday() + index) % 7].capitalize()}")
    chance = f"Regenwahrscheinlichkeit {rain} Prozent" if rain >= 15 else "Regen ist kaum zu erwarten"
    if "schirm" in words or "regne" in words:
        said = f"{'Ja, nehmen Sie einen mit, Sir.' if rain >= 50 else 'Zur Sicherheit ja, Sir.' if rain >= 25 else 'Nein, Sir, der Schirm kann bleiben.'} {chance}." if "schirm" in words else \
            f"{'Wahrscheinlich ja' if rain >= 50 else 'Möglich' if rain >= 25 else 'Eher nicht'}, Sir. {when}{name}: {chance}."
    elif index == 0:
        said = f"Es sind {round(now['temperature_2m'])} Grad{name}, {SKY.get(now['weather_code'], 'wechselhaft')}. Heute werden es bis zu {high} Grad, {chance}, Sir."
        if low <= 0:
            said += " Vorsicht, es kann glatt sein."
    else:
        said = f"{when}{name}: {sky}, {low} bis {high} Grad, {chance}, Sir."
    lines = [f"{DAYS[date.fromisoformat(day).weekday()].capitalize()}: {SKY.get(days['weather_code'][i], '')}, {round(days['temperature_2m_min'][i])} bis {round(days['temperature_2m_max'][i])} Grad, Regen {days['precipitation_probability_max'][i] or 0} %"
             for i, day in enumerate(days["time"])]
    return said, {"kind": "list", "title": f"Wetter{name}", "lines": lines}


def told_news() -> tuple[str, dict]:
    news = [n for n in fetch(NEWS)["news"] if n.get("title") and n.get("type") == "story"][:8]
    if not news:
        raise ValueError("no news")
    return "Das Wichtigste, Sir: " + " ".join(f"{n['title'].rstrip('.')}." for n in news[:3]), {"kind": "list", "title": "Nachrichten der Tagesschau", "lines": [f"{n['title']}: {n.get('firstSentence') or ''}".rstrip(": ") for n in news]}


def told_football(said: str) -> tuple[str, dict] | None:
    league, name = ("bl2", "Zweite Bundesliga") if re.search(r"(?:zweite\w*|2) (?:bundes)?liga", said) else ("bl1", "Bundesliga")
    if "tabelle" in said:
        year = date.today().year - (date.today().month < 7)
        table = fetch(f"{FOOTBALL}getbltable/{league}/{year}")
        return f"An der Spitze steht {table[0]['teamName']} mit {table[0]['points']} Punkten, dahinter {table[1]['teamName']} und {table[2]['teamName']}, Sir.", {
            "kind": "list", "title": name, "lines": [f"{i + 1}. {t['teamName']}, {t['points']} Punkte" for i, t in enumerate(table)]}
    lines, own = [], None
    team = re.search(r"hat (?:der |die )?(?:fc |sc |vfb |vfl |sv )?([\w-]+)", said)
    for game in fetch(f"{FOOTBALL}getmatchdata/{league}"):
        names, end = (game["team1"]["teamName"], game["team2"]["teamName"]), next((r for r in game["matchResults"] if r["resultTypeID"] == 2), None)
        line = f"{names[0]} gegen {names[1]}" + (f" {end['pointsTeam1']} zu {end['pointsTeam2']}" if end else f", {datetime.fromisoformat(game['matchDateTime']):%d.%m. %H:%M} Uhr")
        lines.append(line)
        if team and any(team[1][:5] in n.casefold() for n in names):
            own = line
    if not lines or team and not own:
        return None
    return f"{own or 'Hier ist der aktuelle Spieltag'}, Sir.", {"kind": "list", "title": name, "lines": lines}


def told_time(where: dict) -> str:
    there = datetime.fromtimestamp(time.time() + fetch(WEATHER, latitude=where["lat"], longitude=where["lon"], timezone="auto", current="temperature_2m")["utc_offset_seconds"], timezone.utc)
    return f"In {where['name']} ist es {there.hour} Uhr {there.minute or ''}".rstrip() + f", {DAYS[there.weekday()].capitalize()}."


def find_radio(name: str) -> dict:
    """The most liked station of that name that plays in a browser."""
    found = fetch(RADIO, name=name, limit=12, order="clickcount", reverse="true", hidebroken="true", **({} if name else {"countrycode": "DE"}))
    station = next(s for s in found if s["url_resolved"].startswith("https://") and s["codec"] in {"MP3", "AAC", "AAC+", "OGG"} and not s["hls"])
    return {"kind": "radio", "title": station["name"].strip()[:60], "url": station["url_resolved"]}


def answer(text: str, here=lambda: None) -> tuple[str, dict | None] | None:
    """here() is where the user is, or None. OSError and the like: the service does not answer."""
    said = plain(text)
    today = date.today()
    if hit := re.fullmatch(r"(?:wie (?:wird|ist|sieht) (?:heute |morgen )?(?:das )?wetter(?: aus)?|(?:wie ist )?(?:der |die )?wetter(?:bericht|vorhersage)?|regnet es|brauche ich (?:heute |morgen )?(?:einen |nen )?(?:regen)?schirm|wie (?:warm|kalt) (?:ist|wird) es|wird es (?:heute |morgen )?regnen"
                           r"|wie viel grad (?:sind|haben wir|hat es))(?P<rest>(?: (?:heute|morgen|übermorgen|draussen|hier|jetzt|abend|am wochenende|am \w+|in dieser woche|diese woche))*)(?: (?:in|für) (?P<place>[\w -]+?))?(?P<rest2>(?: (?:heute|morgen|übermorgen|aus|am \w+))*)", said):
        where = place_of(hit["place"] or "", here())
        return told_weather(where, said, today) if where else ("Dafür brauche ich einen Ort, Sir. Zum Beispiel: Wie wird das Wetter in Berlin?", None)
    if hit := re.fullmatch(r"wann (?:geht|ist) (?:heute |morgen )?(?:die )?sonne(?:n)?(?: heute| morgen)? ?(?P<what>auf|unter|untergang|aufgang)(?: (?:in|heute|morgen)\b.*)?|wann wird es (?:heute )?(?P<dark>dunkel|hell)", said):
        if not (where := here()):
            return None
        up = (hit["what"] or "").startswith("auf") or hit["dark"] == "hell"
        when = fetch(WEATHER, latitude=round(where["lat"], 2), longitude=round(where["lon"], 2), timezone="auto", daily="sunrise,sunset", forecast_days=2)["daily"]["sunrise" if up else "sunset"]["morgen" in said]
        return f"Um {datetime.fromisoformat(when):%H:%M} Uhr, Sir.", None
    if re.fullmatch(r"wie (?:gut |schlecht )?ist (?:die |heute die )?(?:luft|luftqualität)(?: heute| hier| draussen)*", said) and (where := here()):
        index = fetch(AIR, latitude=round(where["lat"], 2), longitude=round(where["lon"], 2), current="european_aqi")["current"]["european_aqi"]
        return f"Die Luft ist {'gut' if index <= 20 else 'ordentlich' if index <= 40 else 'mäßig' if index <= 60 else 'schlecht' if index <= 80 else 'sehr schlecht'}, Sir. Der Index liegt bei {round(index)}.", None
    if re.fullmatch(r"(?:was gibt es (?:heute )?neues(?: in der welt| in den nachrichten)?|(?:lies |zeige? )?(?:mir )?(?:die |aktuelle )?(?:nachrichten|news|schlagzeilen)(?: vor| an| von heute)?|was (?:ist|passiert) (?:heute |gerade )?(?:los )?in der welt(?: los| passiert)?)", said):
        return told_news()
    if re.fullmatch(r"was (?:ist|war|geschah) (?:heute )?(?:an diesem tag )?(?:heute )?in der geschichte(?: passiert| los)?|was ist heute vor .* jahren passiert", said):
        one = random.choice(fetch(f"{HISTORY}{today:%m/%d}")["selected"])
        return f"Heute im Jahr {one['year']}: {one['text']}".replace("\u00ad", ""), None  # full of invisible hyphens
    if re.search(r"\bbundesliga\b.*\b(?:tabelle|ergebnis\w*|spieltag|gespielt)\b|\btabelle der (?:zweiten |2 )?bundesliga|^wie hat (?:der |die )?[\w -]+ gespielt$", said):
        return told_football(said)
    coins = "|".join(sorted(COINS, key=len, reverse=True))
    if hit := re.fullmatch(rf"(?:wie ?viel (?:ist|sind|kostet|kosten) |was (?:ist|sind) |rechne )?{COUNT} (?P<a>{coins}) (?:in|sind wie ?viel) (?P<b>{coins})(?: um)?", said):
        one, other = COINS[hit["a"]], COINS[hit["b"]]
        if one != other:
            rate = fetch(MONEY, base=one, symbols=other)["rates"][other]
            return f"Das sind {number(counted(hit['n']) * rate)} {hit['b'].title()}, Sir.", None
    words = "|".join(sorted(UNITS, key=len, reverse=True))
    if hit := re.fullmatch(rf"(?:wie ?viele? (?:ist|sind) |was (?:ist|sind) |rechne )?{COUNT} (?P<a>{words}) (?:in|sind wie ?viele?) (?P<b>{words})(?: um)?|wie ?viele? (?P<b2>{words}) (?:sind|hat|haben) (?P<n2>\d+(?:[.,]\d+)?|{'|'.join(NUMBER)}) (?P<a2>{words})", said):
        (kind, much_a), (other, much_b) = UNITS[hit["a"] or hit["a2"]], UNITS[hit["b"] or hit["b2"]]
        count = hit["n"] or hit["n2"]
        if kind == other:
            return f"{much(counted(count) * much_a / much_b)} {(hit['b'] or hit['b2']).title()}, Sir.", None
    if hit := re.fullmatch(r"(?:wie ?viel (?:ist|sind) |was (?:ist|sind) )?(?P<n>-?\d+(?:[.,]\d+)?) grad (?P<a>celsius|fahrenheit) in (?:grad )?(?:celsius|fahrenheit)", said):
        degrees = float(hit["n"].replace(",", "."))
        return f"{number(degrees * 9 / 5 + 32, 1)} Grad Fahrenheit, Sir." if hit["a"] == "celsius" else f"{number((degrees - 32) * 5 / 9, 1)} Grad Celsius, Sir.", None
    if hit := re.fullmatch(r"(?:wie ?viel (?:ist|sind) |was (?:ist|sind) )?(\d+(?:[.,]\d+)?) ?(?:prozent|%) von (\d+(?:[.,]\d+)?)(?: euro)?", said):
        return f"{number(float(hit[1].replace(',', '.')) * float(hit[2].replace(',', '.')) / 100)}, Sir.", None
    if hit := re.fullmatch(r"(?:wie spät|wie ?viel uhr) ist es (?:jetzt )?in ([\w -]+)", said):
        return told_time(place_of(hit[1], None)), None
    if re.fullmatch(r"(?:wirf|werf|wirfe?|würfle?|würfel)(?: (?:für mich|einen|nen|den|mal|mit einem))*(?: würfel)?", said):
        return f"Eine {secrets.randbelow(6) + 1}, Sir.", None
    if re.fullmatch(r"(?:wirf|werfe?) (?:mal )?(?:eine |ne |die )?münze|kopf oder zahl", said):
        return f"{secrets.choice(['Kopf', 'Zahl'])}, Sir.", None
    if hit := re.fullmatch(r"(?:nenne? |gib |sag )?(?:mir )?(?:eine )?(?:zufallszahl|zufällige zahl|zahl) (?:zwischen|von) (\d+) (?:und|bis) (\d+)", said):
        low, high = sorted((int(hit[1]), int(hit[2])))
        return f"{low + secrets.randbelow(high - low + 1)}, Sir.", None
    if hit := re.fullmatch(r"entscheide? (?:du |für mich |dich )*(?:zwischen )?(.+?) (?:oder|und) (.+)", said):
        return f"{secrets.choice(hit.groups()).capitalize()}, Sir. Ohne jeden Zweifel.", None
    if re.fullmatch(r"(?:erstelle?|generiere?|mache?|gib|erfinde?|denk dir) (?:mir )?(?:mal )?(?:ein )?(?:neues |sicheres |gutes )*(?:passwort|kennwort)(?: aus)?", said):
        letters = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        code = "-".join("".join(secrets.choice(letters) for _ in range(5)) for _ in range(4))
        subprocess.run(["clip"], input=code.encode("ascii"), check=True, timeout=10, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        return "Es liegt in der Zwischenablage, Sir. Zwanzig Zeichen, und ich habe es mir absichtlich nicht gemerkt.", None
    if re.fullmatch(r"(?:starte?|beginne?) (?:die |eine )?stoppuhr|stoppuhr (?:starten|an|los)", said):
        watch.update(since=time.time())
        return "Die Uhr läuft, Sir.", None
    if watch["since"] and re.fullmatch(r"(?:stoppe?|beende|halte?) (?:die )?stoppuhr(?: an)?|stoppuhr (?:stopp|aus|anhalten|stoppen)|(?:was sagt|wie steht) die stoppuhr", said):
        seconds = time.time() - watch["since"]
        if "sagt" not in said and "steht" not in said:
            watch["since"] = 0.0
        return f"{f'{int(seconds // 60)} Minuten und ' if seconds >= 60 else ''}{number(seconds % 60, 1)} Sekunden, Sir.", None
    if hit := re.fullmatch(r"(?:wie (?:lange|viele tage) (?:ist es |sind es |noch )*bis (?:zu |zum |zur |an )?|wann ist (?:dieses jahr |das nächste )?)([\w ]+?)(?: noch| dieses jahr)?", said):
        if day := feast(hit[1], today):
            left = (day - today).days
            return f"{hit[1].title()} ist {'heute' if not left else 'morgen' if left == 1 else f'in {left} Tagen'}, am {DAYS[day.weekday()].capitalize()}, dem {day:%d.%m.}, Sir.", None
    if re.fullmatch(r"(?:mache? |schalte? )?(?:das )?radio (?:aus|ab|stopp|beenden)|stoppe? (?:das )?radio", said):
        return "Ruhe, Sir.", {"kind": "radio", "title": "", "url": ""}
    if hit := re.fullmatch(r"(?:spiele?|mache?|schalte?|starte?|höre?) (?:mir )?(?:mal )?(?:das |den )?(?:radio(?:sender)? ?(?P<a>(?!an\b|ein\b)[\w .-]+?)?|sender (?P<b>[\w .-]+?))(?: an| ein| ab)?", said):
        station = find_radio(hit["a"] or hit["b"] or "")
        return f"{station['title']} läuft, Sir.", station
    if hit := re.fullmatch(r"wie weit ist (?:es )?(?:von (?P<a>[\w -]+?) )?(?:bis )?(?:nach|bis) (?P<b>[\w -]+)", said):
        one, other = place_of(hit["a"] or "", here()), place_of(hit["b"], None)
        if one and other:
            return f"{number(meters(one, other) / 1000, 0)} Kilometer Luftlinie bis {other['name']}, Sir.", None
    return None

