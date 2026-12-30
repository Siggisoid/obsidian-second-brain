# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""How well the real model judges whether a sentence was said to Jarvis: python practice_meant.py [model]"""

import json
import sys
import time
import urllib.request

import meant

MODEL = sys.argv[1] if len(sys.argv) > 1 else "qwen3.5:9b"
# what Jarvis said last, what was heard, whether it was for him
FIRST = [
    ("Das Haus wird erstellt, ich melde mich, Sir.", "ist rein, okay, alles.", 0),
    ("Die Fenster bleiben so.", "Take Wurz", 0),
    ("Verstanden, Sir.", "Baubeziger.", 0),
    ("YouTube ist geschlossen, Sir.", "Und dann machen wir die auch in eigenen", 0),
    ("Verstanden, Sir.", "Er soll nicht die ganze Zeit reden, okay? Er soll erkennen, ob ich gerade mit ihm rede oder mit jemand anderem.", 0),
    ("Verstanden, Sir.", "schlau sein. Also im Moment ist es gerade noch ein bisschen kacke.", 0),
    ("Es ist 14 Uhr 45, Sir.", "Mama, wann gibt es Essen?", 0),
    ("Es ist 14 Uhr 45, Sir.", "Ja, ich komme gleich runter!", 0),
    ("Spotify läuft, Sir.", "Hast du deine Hausaufgaben schon gemacht?", 0),
    ("Spotify läuft, Sir.", "Digger, geh mal nach links, da ist einer!", 0),
    ("Ich habe die Notiz gespeichert.", "Ich hab gestern mit dem Trainer gesprochen und der meinte, wir spielen am Samstag.", 0),
    ("Ich habe die Notiz gespeichert.", "And what are you going to do about it?", 0),
    ("Firefox ist offen, Sir.", "Und damit herzlich willkommen zu einem neuen Video.", 0),
    ("Firefox ist offen, Sir.", "Warte mal kurz, ich rede gerade mit Jarvis.", 0),
    ("Firefox ist offen, Sir.", "Nein, das ist mein Computer, der macht das von alleine.", 0),
    ("Der Timer läuft.", "Kannst du mir mal das Salz geben?", 0),
    ("Der Timer läuft.", "Was willst du denn jetzt schon wieder von mir, Tim?", 0),
    ("Der Timer läuft.", "Ich möchte, dass die App eine neue Seite bekommt und der Knopf blau wird.", 0),
    ("Möchten Sie noch einen Witz hören?", "Ja, sehr gerne.", 1),
    ("Möchten Sie noch einen Witz hören?", "Nee, lass mal.", 1),
    ("Ich habe Paint geöffnet, Sir.", "Und jetzt mal mir ein Haus.", 1),
    ("YouTube ist geschlossen, Sir.", "Mach es wieder auf.", 1),
    ("Ein Witz über einen Bumerang.", "Der war aber schlecht.", 1),
    ("Es sind 12 Grad, Sir.", "Und morgen?", 1),
    ("Es sind 12 Grad, Sir.", "Wie wird das Wetter am Wochenende?", 1),
    ("Die Hauptstadt ist Lissabon.", "Wie viele Einwohner hat die?", 1),
    ("Ich habe Discord geöffnet.", "Nein, ich meinte Spotify.", 1),
    ("Ich habe Discord geöffnet.", "Das ist falsch, mach das wieder zu.", 1),
    ("Welches der beiden meinen Sie?", "Das zweite.", 1),
    ("Wohin soll ich die Nachricht schicken?", "An Lukas.", 1),
    ("Der Timer läuft.", "Erinner mich um acht an Mathe.", 1),
    ("Der Timer läuft.", "Mach die Musik leiser.", 1),
    ("Hier sind drei Vorschläge für das Abendessen.", "Hm, das erste klingt gut.", 1),
    ("Das Haus wird erstellt.", "Wie lange dauert das denn?", 1),
    ("Das Haus wird erstellt.", "Ich möchte, dass das Haus ein rotes Dach hat.", 1),
    ("Das Haus wird erstellt.", "Kannst du mir das genauer erklären?", 1),
    ("Guten Tag, Sir.", "Was kannst du alles?", 1),
    ("Guten Tag, Sir.", "Mir ist langweilig.", 1),
    ("Spotify läuft, Sir.", "Nächstes Lied bitte.", 1),
    ("Es ist 14 Uhr 45.", "Okay, dann fahr den PC um 22 Uhr runter.", 1),
]
SECOND = [
    ("Das Licht ist aus, Sir.", "Tür zu, es zieht!", 0),
    ("Ich habe die Datei gefunden.", "Ja Moment, ich bin gleich bei dir.", 0),
    ("Es sind fünf Mails.", "Hast du gesehen, was der im Tor gemacht hat?", 0),
    ("Der Film dauert zwei Stunden.", "Nee, morgen kann ich nicht, da hab ich Training.", 0),
    ("Spotify läuft.", "I never really liked you anyway.", 0),
    ("Fortnite startet, Sir.", "Links, links, links! Hinter dir!", 0),
    ("Fortnite startet, Sir.", "Ich brauch Munition, hat einer von euch welche?", 0),
    ("Die Notiz ist gespeichert.", "Lass uns gleich noch Pizza bestellen, oder?", 0),
    ("Die Notiz ist gespeichert.", "Baue bitte in die Klasse noch eine Methode ein und schreib die Tests dazu.", 0),
    ("Es ist 18 Uhr.", "Das ist so ein Sprachassistent, den hab ich mir selber gebaut.", 0),
    ("Es ist 18 Uhr.", "Abonniert den Kanal und lasst ein Like da.", 0),
    ("Es ist 18 Uhr.", "ähm ja so halt", 0),
    ("Es ist 18 Uhr.", "Tschüss, bis morgen, hab dich lieb.", 0),
    ("Der Ordner ist angelegt.", "Die Lehrerin hat gesagt, wir schreiben am Montag eine Arbeit.", 0),
    ("Der Ordner ist angelegt.", "Wo hast du meine Jacke hingelegt?", 0),
("Der Ordner ist angelegt.", "Nenn ihn um in Schule.", 1),
    ("Es sind fünf Mails.", "Lies mir die erste vor.", 1),
    ("Fortnite startet, Sir.", "Und mach Discord daneben auf.", 1),
    ("Es ist 18 Uhr.", "Wie lange noch bis Silvester?", 1),
    ("Berlin hat 3,7 Millionen Einwohner.", "Echt? So viele?", 1),
    ("Berlin hat 3,7 Millionen Einwohner.", "Und Hamburg?", 1),
    ("Ich habe Mia geschrieben.", "Was hast du genau geschrieben?", 1),
    ("Soll ich sie abschicken?", "Ja, schick ab.", 1),
    ("Soll ich sie abschicken?", "Warte, schreib noch dazu, dass ich später komme.", 1),
    ("Die Musik läuft.", "Nicht das Lied, ein anderes.", 1),
    ("Die Musik läuft.", "Geil, danke dir.", 1),
    ("Das Video ist offen.", "Mach mal Vollbild.", 1),
    ("Das Video ist offen.", "Zurück.", 1),
    ("Das Haus ist fertig, Sir.", "Sieht cool aus, aber mach die Fenster größer.", 1),
    ("Das Haus ist fertig, Sir.", "Das sieht richtig hässlich aus.", 1),
    ("Guten Morgen, Sir.", "Was steht heute an?", 1),
    ("Guten Morgen, Sir.", "Erzähl mir was Lustiges.", 1),
    ("Der Akku ist bei 40 Prozent.", "Merk dir, dass ich ein neues Ladekabel brauche.", 1),
    ("Lissabon, Sir.", "Was heißt Danke auf Portugiesisch?", 1),
    ("Lissabon, Sir.", "Google das bitte nochmal.", 1),
]


def judge(text: str, last: str) -> tuple[bool, str, float]:
    rule = meant.plain(text, last)
    if rule is not None:
        return rule, "rule", 0
    start = time.time()
    given = json.dumps(meant.request(MODEL, 32768, text, last)).encode()
    with urllib.request.urlopen(urllib.request.Request("http://127.0.0.1:11434/api/chat", given), timeout=60) as res:
        return meant.is_yes(json.load(res)), "model", time.time() - start


for name, table in (("first", FIRST), ("second", SECOND)):
    out = [(heard, wanted, *judge(heard, last)) for last, heard, wanted in table]
    bad = [(heard, answer, wanted) for heard, wanted, ok, answer, _ in out if ok != bool(wanted)]
    print(name, "wrong", len(bad), "of", len(out), "- by rule", sum(o[3] == "rule" for o in out), f"- slowest {max(o[4] for o in out):.2f} s")
    print(*("   " + str(b) for b in bad), sep="\n")
