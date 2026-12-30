# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
"""Reads the user's mail out. Only reads: the mailbox is opened read-only, nothing is marked, moved, answered or deleted."""

import email
import email.policy
import html
import imaplib
import re
from email.utils import parseaddr

SERVERS = {"gmx.de": "imap.gmx.net", "gmx.net": "imap.gmx.net", "gmx.at": "imap.gmx.net", "gmx.ch": "imap.gmx.net", "web.de": "imap.web.de", "gmail.com": "imap.gmail.com", "googlemail.com": "imap.gmail.com",
           "t-online.de": "secureimap.t-online.de", "icloud.com": "imap.mail.me.com", "me.com": "imap.mail.me.com", "yahoo.com": "imap.mail.yahoo.com", "yahoo.de": "imap.mail.yahoo.com", "freenet.de": "mx.freenet.de",
           "posteo.de": "posteo.de", "mailbox.org": "imap.mailbox.org"}
ASK = re.compile(r"(?:lies|lese|zeige?|check\w*|prüfe?|öffne|hab\w*|gibt es|sind|was steht in)\b.*\b(?:e-?)?mails?\b.*|(?:e-?)?mails? (?:vorlesen|lesen|checken)|(?:neue|meine) (?:e-?)?mails?", re.I)
WRITE = re.compile(r"\b(?:schreib\w*|schick\w*|send\w*|antwort\w*|verfass\w*|lösch\w*)\b", re.I)


def account(given: dict) -> dict:
    address, password = str(given["address"]).strip(), str(given["password"]).strip()
    domain = address.rpartition("@")[2].casefold()
    if not re.fullmatch(r"[^@\s]+@[\w.-]+\.\w+", address) or not password:
        raise ValueError("Adresse oder Passwort fehlen.")
    server = str(given.get("server") or "").strip() or SERVERS.get(domain, "")
    if re.search(r"outlook|hotmail|live\.", domain):
        raise ValueError("Microsoft lässt für Outlook keine App-Passwörter mehr zu. Mit GMX, Web.de, Gmail und den meisten anderen geht es.")
    if not re.fullmatch(r"[\w.-]+", server):
        raise ValueError("Diesen Anbieter kenne ich nicht. Trag seinen IMAP-Server ein.")
    data = {"address": address, "password": password, "server": server}
    try:
        with box(data):
            pass
    except (OSError, imaplib.IMAP4.error) as exc:
        raise ValueError("Das Postfach lässt mich nicht hinein. Ist dort IMAP eingeschaltet, und ist es ein App-Passwort?") from exc
    return data


def box(data: dict) -> imaplib.IMAP4_SSL:
    mailbox = imaplib.IMAP4_SSL(data["server"], timeout=15)
    mailbox.login(data["address"], data["password"])
    mailbox.select("INBOX", readonly=True)
    return mailbox


def words_of(message) -> str:
    """The text of a mail without its markup, quotes and signature."""
    part = message.get_body(preferencelist=("plain", "html"))
    text = part.get_content() if part else ""
    if part and part.get_content_type() == "text/html":
        text = html.unescape(re.sub(r"<[^>]+>", " ", re.sub(r"(?is)<(style|script|head).*?</\1>", " ", text)))
    text = re.split(r"(?m)^(?:-- ?$|>|Am .* schrieb|Von: |-+ ?Urspr)", text)[0]
    return " ".join(re.sub(r"https?://\S+", "", text).split())


def newest(data: dict, unread: bool = True, count: int = 5) -> list[dict]:
    with box(data) as mailbox:
        numbers = mailbox.search(None, "UNSEEN" if unread else "ALL")[1][0].split()[-count:]
        found = []
        for number in reversed(numbers):
            raw = next((part[1] for part in mailbox.fetch(number, "(BODY.PEEK[]<0.400000>)")[1] if isinstance(part, tuple)), b"")
            message = email.message_from_bytes(raw, policy=email.policy.default)
            name, address = parseaddr(str(message["From"] or ""))
            found.append({"from": name or address or "Unbekannt", "subject": str(message["Subject"] or "ohne Betreff"), "text": words_of(message)})
        return found


def answer(text: str, data: dict | None, last: list[dict]) -> tuple[str, dict | None] | None:
    """"Lies meine Mails vor", then "Lies die zweite vor" or "Was schreibt Anna?". last: what was read before."""
    said = text.strip(" .!?")
    if last and (hit := re.fullmatch(r"(?i)(?:lies |lese )?(?:mir )?(?:bitte )?(?:die |den )?(erste|zweite|dritte|vierte|fünfte)(?: mail)?(?: ganz)?(?: vor)?|was (?:schreibt|will|steht in der (?:mail )?von) (.+)", said)):
        one = last[min(len(last) - 1, ["erste", "zweite", "dritte", "vierte", "fünfte"].index(hit[1].casefold()))] if hit[1] else next((m for m in last if hit[2].casefold() in m["from"].casefold()), None)
        return one and (f"{one['from']} schreibt: {one['text'][:700] or 'Die Mail enthält keinen Text.'}", {"kind": "list", "title": one["subject"], "lines": [f"Von {one['from']}", one["text"][:6000]]})
    if WRITE.search(said) or not ASK.fullmatch(re.sub(r"(?i)^(?:jarvis|bitte|kannst du|hey|mal|,| )+", "", said)):
        return None
    if not data:
        return "Ihr Postfach ist noch nicht verbunden, Sir. Das geht im Fenster unter Verbinden, ich lese dort nur.", None
    last[:] = newest(data) or newest(data, unread=False, count=3)
    if not last:
        return "Das Postfach ist leer, Sir.", None
    return f"Die neuesten {len(last)}, Sir. " + " ".join(f"{m['from']}: {m['subject'].rstrip('.')}." for m in last), {
        "kind": "list", "title": "E-Mails", "lines": [f"{m['from']}: {m['subject']}\n{m['text'][:300]}" for m in last]}
