# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Catches answers that claim or promise something although no tool ran, and answers that
give up. Small models do all three.

OpenJarvis writes every turn with its tool calls to traces.db before it answers.
"""

import json
import re
import sqlite3
from collections.abc import Callable
from contextlib import closing
from pathlib import Path

DONE = (r"(?:geöffnet|gestartet|geschlossen|gestellt|gesetzt|gemacht|erstellt|gebaut|gemalt|gezeichnet|gespeichert|"
        r"notiert|gedruckt|ausgedruckt|abgebrochen|gestoppt|wiederhergestellt|geschoben|gelegt|gebracht|geholt|erinnert|abgemeldet|abgestellt|pausiert|geworfen|gelöscht|geschickt|gesendet|abgeschickt|abgesendet|versendet|versandt|eingestellt|angerufen|geändert|verschoben|korrigiert|angepasst|kopiert|gedrückt|geklickt|"
        r"eingegeben|abgespielt|eingeschaltet|ausgeschaltet|ausgeführt|heruntergefahren|fertiggestellt|erledigt|"
        r"aufgerufen|gedimmt|gesenkt|erhöht|gestrichen|ergänzt|minimiert|maximiert|hinzugefügt|eingetragen|entfernt|aktualisiert|umbenannt|stummgeschaltet|heruntergeregelt|zurückgesetzt|umgestellt|behoben|repariert)")
MY_CLAIM = re.compile(rf"\bich habe\b(?!.{{0,80}}\bnicht\b)[^.!?]{{0,120}}\b{DONE}\b", re.I)
CLAIM = re.compile(
    rf"{MY_CLAIM.pattern}|\b(?:wurde|wurden|ist|sind|wird)(?!.{{0,80}}\b(?:nicht|kein\w*)\b)(?: (?:\d+\.|[^\s.!?]+)){{0,16}} {DONE}\b"
    rf"|^(?:erledigt|fertig|notiert|gespeichert)\b|^(?:[^\s.!?,]+ )?{DONE}(?=[,.!])|\bläuft im hintergrund\b|\bklingelt\b"
    r"|\b(?:läuft|laufen|steht) (?:jetzt|nun|wieder)\b|\bich habe die situation\b|\bbereit(?: für|,) ihre\b|\bwarte auf ihre\b|\bstartet (?:jetzt |nun |in )[^.!?]*\bneu\b", re.I)
# "Ich bringe Discord nach vorn", "Dann schaue ich nach": a step that is still to come.
STATES = (r"(?:habe|hatte|hätte|würde|könnte|konnte|möchte|wäre|dürfte|sollte|wollte|müsste|brauche|bräuchte|verstehe|sehe|denke|glaube|finde|"
          r"fände|kenne|bleibe|freue|hoffe|höre|vermute|empfehle|schlage|nenne|meine|wette|stehe|warte|wünsche|heiße|liebe|danke|bitte|"
          r"schätze|gestehe|fürchte|dachte|sage|laufe|arbeite|melde|wüsste|gebe|rate|fühle|ahne|bedaure|bevorzuge|halte|lebe|esse|tue|eine|keine)")
PROMISE = re.compile(rf"\bich (?!{STATES}\b)\w+e\b|\b(?!{STATES}\b)\w+e ich\b|\bich (?:schreib|öffn|mach|such|start|schick|spiel|hör)\b|\blass(?:en sie)? mich\b|\bich muss (?:erst|zuerst|noch|nun|jetzt)\b|\bjetzt muss ich\b", re.I)
LOOKS = re.compile(r"\bich (?:prüfe|überprüfe|schau\w*|suche|recherchiere|rufe|muss (?:erst|zuerst|noch))\b|\blass(?:en sie)? mich\b", re.I)
ASKS = re.compile(r"\b(?:soll ich|möchtest du|möchten sie|willst du|wollen sie|darf ich)\b[^?]*\?\s*$", re.I)
LEAVES = re.compile(r"\bich (?:lösche|schicke|sende|schließe|ändere|verschiebe|starte|öffne|mache) (?:\w+ ){0,3}(?:nichts?|kein\w*)\b", re.I)  # "Ich lösche nichts"
BY_HAND = re.compile(r"\bich habe[^.!?]{0,60}\b(?:router|stecker|\w*kabel\w*|lüfter)\b[^.!?]{0,60}\b(?:gezogen|abgezogen|angezogen|angeschlossen|eingesteckt|ausgesteckt|gereinigt)\b", re.I)
NO_HANDS = "You have no hands, you did not do that. Tell me in one sentence, in my language, that I have to do it myself."
GIVES_UP = re.compile(
    r"\b(?:kann|konnte|könnte)\b[^.!?]{0,80}\b(?:nicht|kein\w*)\b|\b(?:nicht möglich|unmöglich|nicht in der lage|keinen zugriff|keine möglichkeit"
    r"|nicht gefunden|nichts gefunden|weiß ich (?:leider )?nicht|text-assistent|sprachmodell)\b|\bhabe? (?:leider )?(?:kein\w*|nicht)\b[^.!?]{0,40}"
    r"\b(?:werkzeug|zugriff|funktion|informationen?|gefunden)\b", re.I)
# "Kannst du das reparieren?" is an order, "Wie warm ist es?" is not.
NO_ORDER = re.compile(r"^(?!.*\b(?:kannst|könntest|würdest) du\b).*\?\s*$|^\s*(?:\[Result of|(?:und |jarvis,? |ey |hey |du,? )*(?:(?:wer|was|wann|wo|wie|wieso|warum|welche|erzähl|erklär)\w*|hat|haben|ist|sind|gibt|kommt|läuft|war|wird|fährt|spielt)\b(?!.*[.!?] ?\w))", re.I | re.S)
TO_DO = re.compile(r"\b(?:mach|öffne|start|stell|schreib|such|zeig|spiel|lösch|erinner|pack|leg|schick|dreh|speicher|druck|schließ|schliess|hol|nimm|klick|drück|häng"
                   r"|trag|streich|kopier|verschieb|bau|mal|rechne|lies|les|guck|kuck|schau|check|ruf|installier|fahr|kill|merk|notier|setz|tipp|geh|wechsel|spul"
                   r"|weck|vergleich|räum|sortier|änder|korrigier|reparier|überspring|weiter|lauter|leiser|heller|dunkler|wieder|zurück|pause|rückgängig|nochmal|noch|zweimal|mehr|lad|nächste[rsn]?|brauch|bescheid)(?:e|st|en)?\b", re.I)
# Orders with several parts: the words of a part, and what has to run for it.
PARTS = [(re.compile(words, re.I), tools) for words, tools in [
    (r"\b(?:mach|stell|dreh)\w* (?:\w+ ){0,3}(?:lauter|leiser)\b", {"pc_media"}), (r"\bmerk dir\b|\bnotier\w*\b", {"obsidian_capture", "obsidian_save_note", "obsidian_update_note", "obsidian_replace_text", "pc_write_file"}),
    (r"\b(?:erinner|weck) mich\b", {"jarvis_remind", "jarvis_reminders"}), (r"\b(?:rechner|pc|computer)\b.*\b(?:herunter|runter)(?:fahren)?\b", {"pc_run"}),
    (r"\bpapierkorb\b.*\bleere?n?\b", {"pc_run"})]]
FORGOTTEN = "One part of my order is still open: {}. Do it now with {}, then tell me the outcome of everything in one sentence, in my language."
ONLY_LOOKED = {"obsidian_search", "obsidian_read_note", "pc_find_files", "pc_list_files", "pc_read_file", "pc_look", "pc_info", "web_search", "jarvis_date", "think"}
CHANGED = re.compile(r"\b(?:gespeichert|notiert|gelöscht|geändert|gestrichen|ergänzt|hinzugefügt|eingetragen|entfernt|aktualisiert|geworfen|aufgeräumt|sortiert|verschoben|umbenannt|ausgeführt|steh(?:t|en) (?:jetzt|nun))\b", re.I)
OPENS = {"pc_open", "pc_window", "pc_play", "pc_run", "pc_click", "pc_keys", "pc_see", "jarvis_make"}
DELETES = {"pc_delete_file", "pc_run", "pc_keys", "pc_click", "pc_write_file", "pc_restore_file", "jarvis_reminders", "jarvis_make", "obsidian_replace_text", "obsidian_update_note"}
ENGLISH = re.compile(r"\b(?:the|your|you|have|that|will|this|from|with|is|and)\b", re.I)
BUY = re.compile(r"\b(?:buche?|bestelle?|kaufe?|reserviere|bezahle?)n?\b", re.I)
BOUGHT = re.compile(r"\b(?:gebucht|bestellt|gekauft|reserviert|bezahlt|bestätigt)\b", re.I)
NOT_BOUGHT = ("You did not order, book or pay anything, and you never do: the user presses that last button. Open the right page with pc_open and say "
              "in one sentence, in my language, that the last click is mine.")
LANGUAGE = "Say that again in the language of my order, without any English."
ENGLISH_WANTED = re.compile(r"\benglisch|\bübersetz|\benglish\b", re.I)
UNWANTED = "The user did not ask for that"
STAYS = "Nothing was closed or deleted, and nothing should be. Say in one sentence, in my language, that everything stays as it is."
IN_HAND = {"jarvis_make", "jarvis_remind", "jarvis_call"}  # after these a promise is true
AGAIN = ("You called no tool, so nothing has happened yet. Do not announce it, do it: your answer has to be a tool call. Is it about something you "
         "make or made? jarvis_make with improve=true. Something to look up? web_search. Pause, go on, back or forward in music or a video? pc_media, pc_play or pc_keys. A list, file or note? pc_find_files and obsidian_search. "
         "A joke, an idea, an explanation or a chat? Then no tool: give it to me right away, without announcing anything.")
# He names the deed and forgets the call: one fitting tool helps him more than the whole list. First hit counts.
LIKELY = [(re.compile(words, re.I), tool) for words, tool in [
    (r"\b(?:nächste[rsn]?|skip)\b.{0,30}\b(?:lied|song|track|titel|wack|öde|langweilig)\b|\b(?:lied|song|track|titel)\b.{0,20}\b(?:nächste|weiter|überspring)", 'pc_media("next")'),
    (r"\b(?:pc|rechner|computer|system)\b.{0,20}\bneu\b", 'pc_run("shutdown /r /t 60")'),
    (r"\b(?:erinner\w*|reminder|wecker|timer|bescheid)\b", "jarvis_remind, or jarvis_reminders to cancel one"),
    (r"\b(?:whatsapp|wattsapp|discord|telegram)\b.{0,60}\b(?:schreib|send|schick)|\b(?:schreib|send|schick)\w*\b.{0,60}\b(?:whatsapp|wattsapp|discord|telegram|nachricht)", "pc_message(app, to, text)"),
    (r"\bschreib\w* (?:(?:der|dem|meine[rm]) )?\w+,? (?:dass|ob|wann|wo|er|sie)\b|\bschick\w*\b.{0,15}\bab\b|\bab damit\b|\bhäng\w*\b.*\bdran\b", "pc_message(app, to, text) with the whole text, on WhatsApp if we have named no app"),
    (r"\b(?:lauter|leiser)\b", 'pc_media("volume_up") or pc_media("volume_down")'),
    (r"\bspiel\w*\b.{0,30}\b(?:von|musik|lied)\b", "pc_play(what)"),
    (r"\b(?:minuten?|stunden?)\b.{0,30}\b(?:drauf|länger|später|früher|mehr|weniger)\b", "jarvis_reminders to cancel the old one, then jarvis_remind with the new time"),
    (r"^(?:und )?(?:starte?|mach)\b.*\bneu[.!]?$", 'pc_open with the program we have just talked about'),
    (r"^(?:ok(?:ay)?,? )?(?:mach )?weiter\b.*(?:geht|machen)?|\bmusik läuft (?:jetzt |nun )?(?:wieder|weiter)", 'pc_media("play_pause") for music or a video that stands still'),
    (r"\bwird\b.{0,120}\b(?:erstellt|gebaut|aktualisiert|korrigiert|angepasst|geändert|ergänzt)\b", "jarvis_make with improve=true and the wish in task, or the tool that changes the list or note"),
    (r"\b(?:tabelle|dokument|präsentation|web ?seite|programm|spiel)\b.{0,60}\b(?:mach|erstell|bau|schreib|bastel)", "jarvis_make with everything I want in task"),
    (r"\bsortier|räum\w*\b.*\bauf\b|\baufräum", "pc_list_files, then pc_new_folder and pc_move_file, one call for each file"),
    (r"\b(?:bus|busse|bahn|zug|züge|straßenbahn|tram|haltestelle|abfahrt)\b", 'jarvis_way(to, how="transit") for a trip, jarvis_departures for what leaves next'),
    (r"\broute\b|\bmaps\b", 'pc_open("https://www.google.com/maps/dir/?api=1&destination=PLACE&travelmode=driving"), or bicycling, walking, transit'),
    (r"\b(?:frag|such|öffne|geh|mach|gib)\w*\b.*(?:chat ?gpt|tsch[äa]tt)", 'pc_open("https://chatgpt.com/?q=THE+QUESTION")'),
    (r"\böffne\w*\b|\bmach\w*\b.{0,40}\bauf\b", "pc_open(target), a program, a file or a full https:// address"),
    (r"^(?:und |noch ?mal )?(?:zurück\b|spul)", 'pc_keys("j"), ten seconds back in a video ("l" is forward)')]]
GO_ON = ("You stopped in the middle. Do what you just announced now, with the tools, until my order is done. "
         "Then tell me the outcome in one sentence, in my language.")
CLAIMED = ("You say it is done, but you only looked, nothing has changed. Do it now with the tool for it, then tell me the outcome in one sentence, in my language.")
DECIDE = ("Do not ask, decide: take what I most likely mean and do it now, with a tool. Ask only if you would have to guess "
          "whom something is for, or if it cannot be undone.")
OTHER_WAY = ("Do not give up yet. You operate this computer, so find another way and do it now, with a tool: pc_open with the full "
             "https:// address if there is no program, web_search to find an address, an answer or how something is done, pc_look and then "
             "pc_click, pc_type or pc_keys to work in a program, pc_find_files for a file, pc_look or web_search with the full address to read something out, pc_run for a command, jarvis_make for anything that has to be made. "
             "One tool failed: take a different one. What I declined stays declined. Only if every way is closed, say in one sentence, in my language, what you tried.")
TRIES = 3
REFUSED = ("Failed", "Could not", "Not ")
PARTLY = "Das hat nur zum Teil geklappt, Sir. Sagen Sie mir bitte, was noch fehlt."
NOTHING_DONE = "Das habe ich nicht geschafft, es ist nichts passiert. Sagen Sie es bitte noch einmal mit anderen Worten."


def tool_messages(tool: str, args: dict, result: str, key: str = "0") -> list[dict]:
    """One tool call and its result, as they stand in a talk."""
    call = {"id": f"call_{key}", "type": "function", "function": {"name": tool, "arguments": json.dumps(args, ensure_ascii=False)}}
    return [{"role": "assistant", "content": "", "tool_calls": [call]},
            {"role": "tool", "content": result[:1500], "name": tool, "tool_call_id": call["id"]}]


def tools_used(database: Path, query: str) -> list[dict] | None:
    """The tool calls of the newest turn with this text, with their results. None: not recorded."""
    try:
        with closing(sqlite3.connect(f"{database.as_uri()}?mode=ro", uri=True, timeout=2)) as db:
            turn = db.execute("SELECT trace_id FROM traces WHERE query = ? ORDER BY rowid DESC LIMIT 1", (query,)).fetchone()
            steps = turn and db.execute("SELECT id, input, output FROM trace_steps WHERE trace_id = ? AND step_type = 'tool_call' ORDER BY id", turn).fetchall()
    except sqlite3.Error:
        return None
    if steps is None:
        return None
    return [message for key, given, came in steps for message in
            tool_messages(json.loads(given)["tool"], json.loads(given).get("arguments") or {}, str(json.loads(came).get("result", "")), str(key))]


def fitting(wrong: str, said: str, order: str) -> str | None:
    """The one tool he forgot to call, if that is clear."""
    return next((tool for text in (order, said) for words, tool in LIKELY if words.search(text)), None) if wrong in (AGAIN, DECIDE, OTHER_WAY) else None


def anew(messages: list[dict], order: dict, used: list[dict], said: str, hint: str, tool: str | None = None, again: bool = False) -> list[dict]:
    """The talk for another try. His idle words are quoted at most, and with `tool` not even that: he would only repeat them.
    `again`: without the talk, which taught him to answer in words. Only the last lines, as a note."""
    if used:
        return [*messages, {"role": "assistant", "content": said}, {"role": "user", "content": hint}]
    if tool and again:
        lines = [f"{'I' if m['role'] == 'user' else 'You'}: {m['content'][:300]}" for m in messages[:-1] if m["role"] in {"user", "assistant"} and m["content"]][-4:]
        return [{**order, "content": f"Call {tool} now, for this order, and say nothing before: {order['content']}"
                                     + ("\n\n[Said just before, only so that you understand the order:\n" + "\n".join(lines) + "]" if lines else "")}]
    if tool:
        return [*messages[:-1], {**order, "content": f"{order['content']}\n\n[This needs a tool: {tool}. You have everything you need, call it at once.]"}]
    return [*messages[:-1], {**order, "content": f"{order['content']}\n\n[You only said: \"{said[:200]}\". {hint}]"}]


def wants_to_buy(order: str) -> bool:
    """"Notier Milch kaufen" and "Schreib ihm, er soll Karten kaufen" only speak of it."""
    return bool(BUY.search(order)) and not re.search(r"\b(?:schreib|schick|sag|frag|notier|merk|erinner|liste|zettel)\w*", order, re.I)


def only_looked(message: dict) -> bool:
    return message["name"] in ONLY_LOOKED or message["name"] == "jarvis_reminders" and not message["content"].startswith("Cancelled")


def problem(said: str, order: str, used: list[dict] | None, before: list[dict]) -> str | None:
    """What to tell the model about its answer. `used`: its tools for this answer, `before`: for the order until then."""
    is_order = not NO_ORDER.search(order)
    if not said:
        return GO_ON if before + (used or []) else AGAIN
    if len(ENGLISH.findall(said)) > 3 and not ENGLISH.search(order):
        return LANGUAGE
    if said and re.search(r"\b(?:witze?|geschichte|gedicht|reim|rap)\b", order, re.I) and not is_order:
        return None  # "Ich habe mein Passwort geändert", says the man in the joke
    invented = used is not None and not before + used and "hast du" not in order.casefold() and not order.startswith("[Result of") and MY_CLAIM.search(said)
    if invented and not is_order:
        return AGAIN
    if wants_to_buy(order) and BOUGHT.search(said) and not re.search(r"\b(?:nicht|nichts|kein\w*|selbst)\b", said, re.I):
        return NOT_BOUGHT
    if BY_HAND.search(said):
        return NO_HANDS
    if used is not None:
        done = before + used
        waits = done and (done[-1]["name"] in IN_HAND or done[-1]["content"].startswith("Waiting for"))
        if not waits and (PROMISE if is_order else LOOKS).search(said) and not LEAVES.search(said):
            return GO_ON if used else AGAIN
        if done and UNWANTED in done[-1]["content"]:
            return STAYS if re.search(rf"\b{DONE}\b|\b(?:weg|zu|leer)\b", said, re.I) else None
        if is_order and done and done[-1]["content"].startswith(REFUSED) and not GIVES_UP.search(said) and not said.endswith("?"):
            return OTHER_WAY
        if is_order and done and all(m["role"] != "tool" or only_looked(m) for m in done) and CHANGED.search(said) and TO_DO.search(order):
            return CLAIMED
        if is_order and done and re.search(r"\b(?:aus)?gedruckt\b", said, re.I) and "pc_run" not in {m.get("name") for m in done}:
            return CLAIMED
        if is_order and done and re.search(r"\b(?:gelöscht|geworfen)\b(?!.*\?$)", said, re.I) and not DELETES & {m.get("name") for m in done}:
            return CLAIMED
        if is_order and done and re.search(r"\b(?:gestartet|geöffnet)\b", said, re.I) and not OPENS & {m.get("name") for m in done}:
            return CLAIMED
        if is_order and done and not waits and not said.endswith("?"):
            for words, tools in PARTS:
                if (part := words.search(order)) and not tools & {m.get("name") for m in done}:
                    return FORGOTTEN.format(part[0], " or ".join(sorted(tools)))
        if is_order and not done:
            if ASKS.search(said):
                return DECIDE
            if CLAIM.search(said) or TO_DO.search(order) and not LEAVES.search(said):
                return AGAIN
    return OTHER_WAY if GIVES_UP.search(said) and not said.endswith("?") else None


def checked(complete: Callable[[dict], dict], request: dict, database: Path, order: str = "") -> tuple[dict, list[dict]]:
    """Answer a chat request with `complete`; also returns the tool calls. An answer that claims, promises or
    gives up goes back, TRIES times at most. `order`: the bare words of the user."""
    first, talk = request["messages"][-1], request["messages"]
    order, asked, done = order or first["content"], first["content"], []
    answer = complete(request)
    tries, hinted = 2 if NO_ORDER.search(order) else TRIES, False
    while True:
        content = answer["choices"][0]["message"]["content"] or ""
        said = re.sub(r"<think>.*?</think>", "", content, flags=re.S).strip()
        used = tools_used(database, asked)
        wrong = problem(said, order, used, done)
        if wrong == LANGUAGE and any(m["role"] == "user" and ENGLISH_WANTED.search(m["content"] or "") for m in talk[-5:]):
            wrong = None
        done += used or []
        if not wrong or not tries:
            break
        tries -= 1
        if wrong == AGAIN and not any(idle.search(said) for idle in (CLAIM, LOOKS, PROMISE, GIVES_UP)):
            tries = 0  # perhaps only small talk: asked once, that has to do
        tool = fitting(wrong, said, order)
        messages = anew([*talk, *done], first, done, said, wrong, tool, again=hinted)
        hinted = bool(tool)
        asked = messages[-1]["content"]
        try:
            answer = complete({**request, "messages": messages})
        except OSError:
            break
    if not said and not NO_ORDER.search(order):
        answer["choices"][0]["message"]["content"] = PARTLY if done else NOTHING_DONE
    elif wrong == AGAIN and (CLAIM.search(said) or LOOKS.search(said) or PROMISE.search(said) and TO_DO.search(order)):
        answer["choices"][0]["message"]["content"] = NOTHING_DONE
    elif wrong == STAYS:
        answer["choices"][0]["message"]["content"] = "Gut, Sir, es bleibt alles, wie es ist."
    elif wrong == CLAIMED or wrong == OTHER_WAY and done and done[-1]["content"].startswith(REFUSED) and CLAIM.search(said):
        nothing = all(m["role"] != "tool" or only_looked(m) or m["content"].startswith(REFUSED) for m in done)
        answer["choices"][0]["message"]["content"] = NOTHING_DONE if nothing else PARTLY
    elif wrong == NOT_BOUGHT:
        answer["choices"][0]["message"]["content"] = "Bestellt ist noch nichts, Sir. Den letzten Klick machen Sie bitte selbst."
    return answer, done
