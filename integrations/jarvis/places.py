# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Pictures from Wikipedia, places and ways from OpenStreetMap, buses and trains from Transitous. Free and without an account.

What leaves this computer: the words that are searched, and for a place or a way where the
user is. Jarvis asks only when the user wants to know. Where the devices are stays in
the memory of this program and is never saved.
"""

import json
import math
import re
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from urllib.parse import quote, urlencode

SEARCH, WAYS = "https://photon.komoot.io/", "https://routing.openstreetmap.de/routed-"
DETAILS = "https://overpass-api.de/api/interpreter"
WIKI, COMMONS = "https://de.wikipedia.org/w/api.php", "https://commons.wikimedia.org/w/api.php"
HOW = {"foot": "zu Fuß", "bike": "mit dem Rad", "car": "mit dem Auto", "transit": "mit Bus und Bahn"}
TIMETABLE = "https://api.transitous.org/api/"  # buses and trains of the whole world with their delays, free and without a key
KINDS = {  # "die nächste Apotheke": what OpenStreetMap calls it
    "apotheke": "amenity:pharmacy", "tankstelle": "amenity:fuel", "supermarkt": "shop:supermarket", "krankenhaus": "amenity:hospital", "arzt": "amenity:doctors",
    "bäcker": "shop:bakery", "bäckerei": "shop:bakery", "toilette": "amenity:toilets", "geldautomat": "amenity:atm", "bank": "amenity:bank", "restaurant": "amenity:restaurant",
    "café": "amenity:cafe", "cafe": "amenity:cafe", "bushaltestelle": "highway:bus_stop", "haltestelle": "highway:bus_stop", "bahnhof": "railway:station", "polizei": "amenity:police",
    "parkplatz": "amenity:parking", "spielplatz": "leisure:playground", "park": "leisure:park", "kiosk": "shop:kiosk", "drogerie": "shop:chemist", "imbiss": "amenity:fast_food", "hotel": "tourism:hotel", "museum": "tourism:museum", "kino": "amenity:cinema", "friseur": "shop:hairdresser",
    "sehenswürdigkeit": "tourism:attraction", "ladestation": "amenity:charging_station", "bar": "amenity:bar", "eisdiele": "amenity:ice_cream", "schwimmbad": "leisure:swimming_pool",
}
SIDES = {"left": "links abbiegen", "right": "rechts abbiegen", "slight left": "leicht links halten", "slight right": "leicht rechts halten",
         "sharp left": "scharf links abbiegen", "sharp right": "scharf rechts abbiegen", "uturn": "umkehren", "straight": "geradeaus weiter"}
WINDS = ["Norden", "Nordosten", "Osten", "Südosten", "Süden", "Südwesten", "Westen", "Nordwesten"]
DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]
NUMBERS = ["erst", "zweit", "dritt", "viert", "fünft", "sechst", "siebt", "acht"], ["eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht"]
FRESH, KEPT = 900, 12 * 3600  # a place counts as "now" for so long, and as "last seen" for so long

spots: dict[str, dict] = {}  # by the name of the device: lat, lon, accuracy, at. shortcut: two iPads share one place, give them names when somebody has two
shown: list[dict] = []  # the places on the map, "nummer zwei" is the second


def put(device: str, lat, lon, accuracy=0, at: float | None = None) -> None:
    """A device tells where it is. Apple's Shortcuts write 52,5 in German."""
    lat, lon, accuracy = (float(str(v or 0).replace(",", ".")) for v in (lat, lon, accuracy))
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError("no place on earth")
    spots[device[:30]] = {"lat": lat, "lon": lon, "accuracy": accuracy, "at": at or time.time()}


def locate(asking: str = "") -> dict | None:
    """Where the user is: by the device that is talked to, else by the one they carry around, else where one was last seen."""
    known = [{**spot, "device": name, "is_now": time.time() - spot["at"] < FRESH} for name, spot in spots.items()
             if time.time() - spot["at"] < KEPT and spot["accuracy"] <= 2000]  # a PC without Wi-Fi only guesses the city
    return max(known, key=lambda s: (s["is_now"], s["device"] == asking, s["device"] != "PC", s["at"]), default=None)


def fetch(url: str, **query) -> dict:
    request = urllib.request.Request(f"{url}?{urlencode(query, doseq=True)}", headers={"User-Agent": "jarvis-assistant/1.0"})
    with urllib.request.urlopen(request, timeout=12) as res:
        return json.load(res)


def meters(a: dict, b: dict) -> float:
    """Between two places, good enough for a city."""
    y, x = math.radians(b["lat"] - a["lat"]), math.radians(b["lon"] - a["lon"]) * math.cos(math.radians(a["lat"]))
    return 6371000 * math.hypot(x, y)


def far(length: float) -> str:
    return f"{length / 1000:.1f} Kilometer".replace(".", ",").replace(",0 ", " ") if length >= 950 else f"{max(10, round(length / 10) * 10)} Meter"


def pictures(what: str) -> dict:
    """Pictures of something, and what Wikipedia says about it in two sentences."""
    pages = fetch(WIKI, action="query", format="json", generator="search", gsrsearch=what, gsrlimit=4, prop="pageimages|extracts|info", piprop="thumbnail",
                  pithumbsize=640, exintro=1, explaintext=1, exsentences=2, exlimit=4, inprop="url").get("query", {}).get("pages", {})
    pages = sorted(pages.values(), key=lambda p: p["index"])
    found = [{"src": p["thumbnail"]["source"], "title": p["title"], "page": p["fullurl"]} for p in pages[:2] if "thumbnail" in p]
    for _ in range(3):
        more = fetch(COMMONS, action="query", format="json", generator="search", gsrnamespace=6, gsrsearch=f"filetype:bitmap {what}", gsrlimit=6, prop="imageinfo",
                     iiprop="url", iiurlwidth=640)
        if "error" not in more:
            break
        time.sleep(0.7)  # "too busy" now and then, for a moment
    more = more.get("query", {}).get("pages", {})
    for page in sorted(more.values(), key=lambda p: p["index"]):
        info = page["imageinfo"][0]
        found.append({"src": info["thumburl"], "title": re.sub(r"^File:|\.\w+$", "", page["title"]), "page": info["descriptionurl"]})
    if not found:
        raise ValueError(f"no pictures of {what}")
    return {"title": what, "text": pages[0].get("extract", "") if pages else "", "pictures": found[:6]}


def spot(hit: dict) -> dict:
    lon, lat = hit["geometry"]["coordinates"]
    facts = hit["properties"]
    street = " ".join(filter(None, [facts.get("street") or (facts.get("name") if facts.get("type") == "street" else ""), facts.get("housenumber")]))
    town = facts.get("city") or facts.get("name", "")
    return {"lat": lat, "lon": lon, "name": facts.get("name") or street or town, "address": ", ".join(dict.fromkeys(filter(None, [street, town]))),
            "id": f"{facts.get('osm_type', '')}{facts.get('osm_id', '')}", "extent": facts.get("extent")}


def kind_of(word: str) -> str:
    """ "Apotheken", "Supermärkte": the kind of place in OpenStreetMap, or nothing."""
    def fold(text: str) -> str:
        return text.casefold().translate(str.maketrans("äöüé", "aoue"))

    word = fold(word)
    return next((kind for name, kind in KINDS.items() if word.startswith(fold(name)) and word[len(name):] in {"", "n", "en", "s", "e", "er"}), "")


def find(words: str, here: dict | None, many: bool = False) -> list[dict]:
    """The places that are meant, the nearest first. "Nächste Apotheke" is one, "Apotheken" are up to eight."""
    words = words.strip(" .?!")
    number = re.fullmatch(r"(?i)(?:zu[mr]? |den |die |das |der )?(?:nummer )?(\w+?)(?:e[nrs]?)?", words)
    if number and shown:
        for i, names in enumerate(zip(*NUMBERS, strict=True)):
            if number[1].casefold() in {str(i + 1), *names} and i < len(shown):
                return [shown[i]]
    near = re.compile(r"(?i)\s*\b(?:hier )?(?:in (?:der|meiner) (?:nähe|umgebung)|in der gegend|um mich herum|hier)$")
    many = many or bool(near.search(words))
    words = re.sub(r"(?i)^(?:(?:zu[mr]?|nach|in|die|der|das|den|dem|eine[rmn]?|alle|nächst\w*|nahe\w*) )+", "", near.sub("", words))
    around = {"lat": here["lat"], "lon": here["lon"]} if here else {}
    if (kind := kind_of(words)) and here:
        hits = fetch(f"{SEARCH}reverse", **around, lang="de", osm_tag=kind, radius=20, limit=8 if many else 1)["features"]
    else:
        hits = fetch(f"{SEARCH}api/", q=words, **around, lang="de", limit=6 if many else 1)["features"]
    if not hits:
        raise ValueError(f"no place called {words}")
    found = [spot(hit) for hit in hits]
    if here:
        for one in found:
            one["meters"] = meters(here, one)
        found.sort(key=lambda s: s["meters"])
    return found


def describe(found: list[dict]) -> list[dict]:
    """With opening hours and phone number, as far as somebody has entered them."""
    ids = {f"{'node' if s['id'][0] == 'N' else 'way'}/{s['id'][1:]}": s for s in found if s.get("id", "")[:1] in {"N", "W"}}
    wanted = "".join(f"{kind}({number});" for kind, _, number in (key.partition("/") for key in ids))
    if ids:
        try:
            for one in fetch(DETAILS, data=f"[out:json][timeout:5];({wanted});out tags;")["elements"]:
                tags = one.get("tags", {})
                ids[f"{one['type']}/{one['id']}"].update(hours=hours(tags.get("opening_hours", ""), datetime.now()), phone=tags.get("phone") or tags.get("contact:phone", ""))
        except (OSError, KeyError, ValueError):
            pass  # the place counts, not its hours
    return found


def hours(text: str, now: datetime) -> str:
    """ "Mo-Fr 08:00-18:30; Sa 09:00-13:00" for this moment: "geöffnet bis 18:30". Empty if it is written in another way.
    shortcut: knows no public holidays, use opening_hours.js when that misleads somebody."""
    if text.strip() == "24/7":
        return "rund um die Uhr geöffnet"
    day = r"(?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)"
    week: list[list[tuple[int, int]]] = [[] for _ in DAYS]
    for rule in re.split(rf";|,\s*(?={day}[^;]*?\d\d:)", text):
        hit = re.fullmatch(rf"\s*({day}(?:\s*[-,]\s*{day})*)?:?\s*(off|closed|\d\d:\d\d-\d\d:\d\d(?:\s*,\s*\d\d:\d\d-\d\d:\d\d)*)\s*", rule)
        if not hit:
            if rule.strip():
                return ""
            continue
        times = [(int(a) * 60 + int(b), int(c) * 60 + int(d)) for a, b, c, d in re.findall(r"(\d\d):(\d\d)-(\d\d):(\d\d)", hit[2])]
        times = [(start, end if end > start else end + 1440) for start, end in times]
        for part in re.split(r"\s*,\s*", hit[1] or "Mo-Su"):
            first, last = (part.replace(" ", "").split("-") * 2)[:2]
            if first in DAYS and last in DAYS:
                for i in range((DAYS.index(last) - DAYS.index(first)) % 7 + 1):
                    week[(DAYS.index(first) + i) % 7] = times
    if not any(week):
        return ""
    minute = now.hour * 60 + now.minute
    today, before = week[now.weekday()], week[(now - timedelta(days=1)).weekday()]
    for start, end in [*today, *((a - 1440, b - 1440) for a, b in before)]:
        if start <= minute < end:
            return f"geöffnet bis {end // 60 % 24}:{end % 60:02}"
    later = min((start for start, _ in today if start > minute), default=None)
    return f"geschlossen, öffnet um {later // 60}:{later % 60:02}" if later is not None else "heute geschlossen" if not today else "geschlossen"


def told_places(found: list[dict]) -> str:
    """The places in the words Jarvis says."""
    def one(s: dict) -> str:
        parts = [s["name"], s["address"] if s["address"] != s["name"] and len(found) == 1 else "", far(s["meters"]) + (" entfernt" if len(found) == 1 else "") if s.get("meters", 1e9) < 100_000 else "", s.get("hours", "")]
        return ", ".join(filter(None, parts))

    if len(found) == 1:
        return f"{one(found[0])}."
    return f"Ich habe {len(found)} gefunden. Nummer eins: {one(found[0])}. Nummer zwei: {one(found[1])}. Sagen Sie eine Nummer, dann zeige ich Ihnen den Weg."


def where(here: dict) -> str:
    hits = fetch(f"{SEARCH}reverse", lat=here["lat"], lon=here["lon"], lang="de")["features"]
    return spot(hits[0])["address"] if hits else ""


def in_words(step: dict, how: str, target: str) -> str:
    """One step of a way as somebody would say it. Empty: just go on."""
    turn, name = step["maneuver"], step.get("name", "")
    kind, side = turn["type"], turn.get("modifier", "straight")
    on = f" auf {name}" if name else ""
    if kind == "depart":
        return f"Richtung {WINDS[round(turn['bearing_after'] / 45) % 8]} {'losfahren' if how != 'foot' else 'losgehen'}{on}"
    if kind == "arrive":
        return f"Sie sind da: {target}"
    if kind in {"roundabout", "rotary"}:
        return f"im Kreisverkehr die {turn.get('exit', 1)}. Ausfahrt nehmen{on}"
    if kind.startswith("exit ") or side == "straight" and kind in {"new name", "continue", "notification", "turn", "merge"}:
        return ""
    return SIDES[side] + on


def way(words: str | dict, here: dict, how: str = "foot", when: str = "", arrive: bool = False) -> dict:
    """The way from where the user is: length, time, the line for the map, and every step in words. words: or the place itself."""
    how = how if how in HOW else "foot"
    to = words if isinstance(words, dict) else find(words, here)[0]
    if how == "transit":
        return ride(to, here, when, arrive) or {**way(to, here), "note": "Mit Bus und Bahn finde ich dahin gerade keine Verbindung, deshalb zu Fuß. "}
    ends = quote(f"{here['lon']},{here['lat']};{to['lon']},{to['lat']}", safe=",;")
    route = fetch(f"{WAYS}{how}/route/v1/driving/{ends}", overview="full", geometries="geojson", steps="true")["routes"][0]
    steps = []
    for step in route["legs"][0]["steps"]:
        text = in_words(step, how, to["name"])
        if text or not steps:
            lon, lat = step["maneuver"]["location"]
            steps.append({"text": text or "losgehen", "meters": 0, "lat": lat, "lon": lon})
        steps[-1]["meters"] += step["distance"]
    return {"to": to, "how": how, "meters": route["distance"], "minutes": max(1, round(route["duration"] / 60)), "steps": steps,
            "line": [[round(lat, 6), round(lon, 6)] for lon, lat in route["geometry"]["coordinates"]]}


def unfold(points: str, precision: int) -> list[list[float]]:
    """A line as the timetable sends it: Google's polyline, differences packed into letters."""
    line, spot, number, shift = [], [0, 0], 0, 0
    for letter in points:
        number |= (ord(letter) - 63 & 31) << shift
        shift += 5
        if ord(letter) < 95:
            axis = len(line) % 2
            spot[axis] += ~(number >> 1) if number & 1 else number >> 1
            line.append(round(spot[axis] / 10 ** precision, 6))
            number = shift = 0
    return [line[i:i + 2] for i in range(0, len(line) - 1, 2)]


def moment(text: str) -> datetime:
    """A time of the timetable as the clock here shows it."""
    return datetime.fromisoformat(text.replace("Z", "+00:00")).astimezone()


def late(planned: str, real: str) -> int:
    return round((moment(real) - moment(planned)).total_seconds() / 60)


def line_name(leg: dict) -> str:
    """"S5" says it all, "Bus 100" needs its kind."""
    name = str(leg.get("displayName") or leg.get("routeShortName") or "")
    kind = {"BUS": "Bus", "COACH": "Fernbus", "TRAM": "Tram", "FERRY": "Fähre", "SUBWAY": "U-Bahn"}.get(leg["mode"], "Zug")
    return name if re.match(r"[A-Za-z]", name) else f"{kind} {name}".strip()


def ride(to: dict, here: dict, when: str = "", arrive: bool = False) -> dict | None:
    """The way by bus and train with the delays of right now, like way(). when: "2026-12-31T08:00" on the clock here. None: nothing goes there."""
    query = {"time": datetime.fromisoformat(when).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "arriveBy": str(arrive).lower()} if when else {}
    trips = [t for t in fetch(f"{TIMETABLE}v5/plan", fromPlace=f"{here['lat']},{here['lon']}", toPlace=f"{to['lat']},{to['lon']}", numItineraries=4, **query)["itineraries"]
             if any(leg["mode"] != "WALK" for leg in t["legs"]) and not any(leg.get("cancelled") for leg in t["legs"])]
    if not trips:
        return None
    best = max(trips, key=lambda t: t["startTime"]) if arrive else min(trips, key=lambda t: (t["endTime"], t["transfers"]))
    steps, line, rides = [], [], []
    for leg in best["legs"]:
        points = unfold(leg["legGeometry"]["points"], leg["legGeometry"]["precision"])
        length = sum(meters({"lat": a[0], "lon": a[1]}, {"lat": b[0], "lon": b[1]}) for a, b in zip(points, points[1:], strict=False))
        line += points
        start = {"meters": length, "lat": leg["from"]["lat"], "lon": leg["from"]["lon"]}
        if leg["mode"] == "WALK":
            if length > 60 or not steps:
                steps.append({**start, "text": f"zu Fuß {'zum Ziel' if leg['to']['name'] == 'END' else 'zu ' + leg['to']['name']}"})
            continue
        track = leg["from"].get("track")
        one = {"line": line_name(leg), "from": leg["from"]["name"], "to": leg["to"]["name"], "towards": leg.get("headsign") or leg["to"]["name"], "at": f"{moment(leg['startTime']):%H:%M}",
               "late": late(leg["scheduledStartTime"], leg["startTime"]), "track": f", Gleis {track}" if track and leg["mode"] not in {"BUS", "TRAM"} else ""}
        rides.append(one)
        more = f", {one['late']} Minuten später" if one["late"] > 1 else ""
        steps.append({**start, "text": f"um {one['at']} {one['line']} Richtung {one['towards']}{one['track']}{more}"})
        steps.append({"meters": 0, "lat": leg["to"]["lat"], "lon": leg["to"]["lon"], "text": f"aussteigen: {one['to']}, {moment(leg['endTime']):%H:%M}"})
    steps.append({"meters": 0, "lat": to["lat"], "lon": to["lon"], "text": f"Sie sind da: {to['name']}"})
    later = sorted({f"{moment(next(leg for leg in t['legs'] if leg['mode'] != 'WALK')['startTime']):%H:%M}" for t in trips if t["startTime"] > best["startTime"]})
    return {"to": to, "how": "transit", "meters": sum(s["meters"] for s in steps), "minutes": max(1, round(best["duration"] / 60)), "steps": steps, "line": line, "rides": rides,
            "leaves": f"{moment(best['startTime']):%H:%M}", "arrives": moment(best["endTime"]).timestamp(), "later": later}


def told_ride(found: dict) -> str:
    def one(r: dict) -> str:
        more = f", heute {r['late']} Minuten später," if r["late"] > 1 else ""
        return f"um {r['at']} Uhr {r['line']} Richtung {r['towards']}{r['track']}{more} bis {r['to']}"

    first = found["steps"][0]
    walk = f"Um {found['leaves']} Uhr losgehen zu {found['rides'][0]['from']}, dann " if first["text"].startswith("zu Fuß") and first["meters"] > 60 else f"Ab {found['rides'][0]['from']} "
    after = f" Danach fährt wieder etwas um {found['later'][0]} Uhr." if found["later"] else ""
    return f"{found['to']['name']}: {walk}{', dort '.join(map(one, found['rides']))}. Sie sind um {datetime.fromtimestamp(found['arrives']):%H:%M} Uhr da, Sir.{after}"


RIDES = {"bus": {"BUS", "COACH"}, "tram": {"TRAM"}, "strassenbahn": {"TRAM"}, "straßenbahn": {"TRAM"}, "u-bahn": {"SUBWAY"}, "s-bahn": {"SUBURBAN"}}


def departures(words: str, here: dict | None, kind: str = "") -> dict:
    """What leaves next, from a stop or from around the user. kind: a word of RIDES, or "zug" and "bahn" for everything on rails."""
    at = find(words, here)[0] if words else here
    modes = RIDES.get(kind.casefold())
    found, now = [], datetime.now().astimezone()
    for one in fetch(f"{TIMETABLE}v5/stoptimes", center=f"{at['lat']},{at['lon']}", radius=500, n=40, language="de")["stopTimes"]:
        spot = one["place"]
        if spot.get("cancelled") or not spot.get("departure") or modes and one["mode"] not in modes or kind and not modes and one["mode"] in {"BUS", "COACH", "TRAM"}:
            continue
        wait = round((moment(spot["departure"]) - now).total_seconds() / 60)
        track = f", Gleis {spot['track']}" if spot.get("track") and one["mode"] not in {"BUS", "TRAM"} else ""
        if wait >= 0:
            found.append({"stop": spot["name"], "line": line_name(one), "towards": one["headsign"], "in": wait, "text": f"{moment(spot['departure']):%H:%M} {line_name(one)} nach {one['headsign']}{track}"
                          + (f" (+{delay})" if (delay := late(spot["scheduledDeparture"], spot["departure"])) > 1 else "")})
    if not found:
        raise ValueError("nothing leaves there soon")
    said = ", ".join(f"{d['line']} nach {d['towards']} " + (f"in {d['in']} Minuten" if d["in"] > 1 else "jetzt gleich") for d in found[:3])
    return {"title": found[0]["stop"], "lines": [d["text"] for d in found[:12]], "text": f"Ab {found[0]['stop']}: {said}."}


def told(found: dict) -> str:
    """A way in the words Jarvis says."""
    if found["how"] == "transit":
        return told_ride(found)
    first = ", dann nach ".join([found["steps"][0]["text"], *(f"{far(before['meters'])} {step['text']}" for before, step in zip(found["steps"], found["steps"][1:3], strict=False))])
    to = found["to"]
    at = f" in {to['address']}" if to["address"] and to["address"] != to["name"] else ""
    return f"{found.get('note', '')}{to['name']}{at}: {far(found['meters'])}, {HOW[found['how']]} etwa {found['minutes']} Minute{'n' if found['minutes'] > 1 else ''}. Zuerst {first}."
