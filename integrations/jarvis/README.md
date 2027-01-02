# Jarvis

A personal assistant with a face, a voice, and your Obsidian vault as its memory. It runs on your own computer.

[OpenJarvis](https://github.com/open-jarvis/OpenJarvis) (Apache 2.0) supplies the local model, the agent and speech recognition. This folder adds the face, the memory and the hands. The window speaks German.

## What it does

- **Talks.** Click the core and speak, or type. Speech is recognized on your computer and answered aloud. The rings and particles move with your voice and with the answer.
- **Remembers.** "Merk dir ..." writes an AI-first note to the vault. Questions about you, your people and your projects are answered from it.
- **Forgets nothing.** Every talk, every Claude Code session on this computer and every line of code is kept word for word (see below). "Was habe ich gestern gesagt?" finds it again.
- **Shows its memory.** Zoom into the core with the mouse wheel, two fingers or the "Gedächtnis" button. It is a brain in 3D that turns slowly. Every note, every message and every file of code is a light in it, every link a thread, every folder a region. Drag to turn it, zoom to fly into it, click a light to read the note.
- **Listens for its name.** Say "Jarvis" and what you want, or just "Jarvis" and wait for the tone. After an answer, and while he speaks, you need no name. He judges then whether a sentence was for him: talk with somebody else, dictation and scraps he leaves alone. Soft voices behind you neither cut your sentence short nor keep it open. "Danke", "Sei ruhig" or "Stopp" ends the talk. The button "Zuhören" turns the open microphone off.
- **Uses this computer.** It opens apps, web pages and files, controls volume, music and windows, reads the screen, clicks, types, presses shortcuts, runs commands, and reads and writes files. (Volume, windows, screen, clicks and typing: Windows only.) Most of it runs at once. Jarvis asks first, and "ja" or "nein" answers, for what could run code, destroy, buy or send something: commands that change something, deleting, files outside your own folders, typing into a terminal, buttons such as "Kaufen", "Senden" or "Löschen", and shortcuts such as Win+R.
- **Everyday commands without delay.** Opening and closing programs, volume, music, web searches and the time are understood without the language model (`commands.py`), so they are instant and always do the same.
- **Plays what you name.** "Spiel Blinding Lights", "das neueste Video von Kurzgesagt": Spotify if it is installed, else the first hit on YouTube (Windows).
- **A natural voice.** `voice.py` speaks with Supertonic on the processor of this computer. `JARVIS_VOICE=M1` to `M5` picks the voice. Without `uv` or before the download is done, the browser voice speaks.
- **Finds another way.** No such program: he opens the website. "Öffne YouTube in Firefox" uses the browser you name. A program that is open already comes to the front. An answer that gives up is sent back up to three times with the ways that are left (`honest.py`).
- **Makes things, however long it takes.** "Bau mir ein Haus", "Mach mir eine 3D-Hand", "Programmiere mir ein Spiel". He works in the background for minutes or hours, checks his own result, opens it and says "Sir, ich bin fertig" (see below).
- **Knows your voice.** Read seven sentences to him under "Verbinden" and he ignores everybody else (see below).
- **Lets you interrupt him.** He falls silent the moment you speak. If it was only noise or his own echo he goes on.
- **Goes on when the PC is off.** On phone and tablet Jarvis is an app of its own. While the PC cannot be reached, `ui/away.js` answers on the device: talking, place, map, ways, pictures, photos and remembering, with an AI the user connected on that device (Gemini and Groq have a free allowance). It cannot steer the PC, call or read the vault. The key stays on the device, and the talks come into the vault when the PC is back. Speech is understood by Gemini, Groq or ChatGPT then, and only after a tap.
- **Works by looking.** "Vergleich mir die Preise auf den ersten drei Seiten", "Klick dich durch die Einstellungen und mach das aus": `eyes.py` takes a screenshot, does one step with mouse or keyboard, and looks again, on this computer or a connected Android phone. In a test on a pretended page `qwen3.5:9b` hit 13 of 14 targets, half a second each. The own model alone sees the screenshots, none is saved. He asks before anything is sent, bought, deleted or installed, and lets go when you move the mouse or say "Stopp".
- **Shows pictures and looks at yours.** "Zeig mir ein Bild vom Eiffelturm." Pick, paste or drop a picture into the talk and ask about it; the model has to be able to see, like `qwen3.5:9b`.
- **Knows where you are and shows the way** on a large map that he alone moves (see below).
- **Speaks up by himself** when a program hangs, the disk is nearly full, or you stop on the way for three minutes ("Alles in Ordnung, Sir?"), and suggests what to do.
- **Has a phone number and Telegram.** You call him, he calls you, or you write to him (see below).
- **Is a ball while you work (Windows).** Go to another program and only the core stays on the screen, a small round picture with a soft rim above all other windows. The big window is minimised meanwhile, so nothing else lies over your work and every click beside the ball goes where it should. Its light shows what he does: quiet, listening, thinking, speaking. Drag it, click it to open the window, right click it for the menu with everything else. By voice: "Geh nach oben links", "Ein Stück nach rechts", "Mach dich größer", "Mach dich blau", "Versteck dich", "Öffne dich", "Starte dich neu", "Beende dich".
- **Paints pictures and films (NVIDIA card, 12 GB or more).** "Male einen Drachen über Berlin", "Noch einmal", "Mach daraus einen Werbespot". Everything is made on this computer and lands in `Desktop/Jarvis Werke/Bilder und Videos`. Films are five seconds long. Real people, sexual and cruel pictures he refuses.
- **Uses the camera.** "Öffne die Kamera", "Was siehst du?", "Mach ein Foto", "Mach daraus ein Video".
- **Changes when you say so.** "Antworte ab jetzt kürzer", "Sei nicht so ernst", "Nenn mich Boss", "Sprich langsamer", "Nimm eine Frauenstimme", "Mach deine Schrift größer", "Blende deine Uhr aus". "Welche Regeln habe ich dir gegeben?", "Mach das rückgängig" and "Sei wieder normal" are there, too.
- **Changes himself, into anything.** "Mach dein Gehirn zu einem Drachen", "Verwandle dich in einen Wolf", "Lass deine Ringe schneller drehen", "Bau dich um: ...". There is no list to choose from: he writes the program for it himself, looks at the result and goes on until it fits (see below).
- **Teaches himself new things.** "Bring dir bei, wie man ..." or "Ich will Schneeflocken im Fenster": he builds and tests it, shows it, and puts it in only after your yes (see below). A string of lights, a red glow, a habit tracker and "Mach aus dem Video ein GIF" are there from the start.
- **Does several things on one sentence.** "Wenn ich sage, ich gehe arbeiten, dann öffne Gmail, Discord und Spotify."
- **Does in a game exactly what you say (Windows).** "Schau nach unten, sneake und halte die linke Maustaste gedrückt, bis ich Stopp sage" is done word for word, without the language model, and held until "Stopp". So are "Lauf in der Welt herum", "Spring immer wieder" and "Lauf 10 Sekunden vorwärts, dann dreh dich um". What he did in games stands in `~/.openjarvis/games.log`.
- **Plays chess on the screen (Windows).** "Mach den nächsten Zug" or "Spiel Schach für mich", in a browser or a program with a flat board. He finds the board by its points, learns the pieces when he sees the start of a game, calculates the move and looks whether it stands on the board. Never against a human being: on chess sites he only plays when a computer is the opponent. The first move takes longer, python-chess is fetched then.
- **Puts windows anywhere (Windows).** "Mach das YouTube-Video klein oben rechts in die Ecke", "auf 25 Prozent unten links", "auf den anderen Bildschirm". A small window stays above everything else and leaves the keyboard to the game.
- **Writes on the screen (Windows).** While he is a ball, what he says stands beside it ("deine Untertitel aus" ends that). "Schreib mir die Liste oben links auf den Bildschirm" stays there until "mach den Text weg". A game that takes the whole screen for itself covers it: set the game to borderless window.
- **Notices when you are stuck.** After four minutes in the same window he takes one look with the own local model and offers help if something clearly does not go on, at most every half hour. The picture is not stored. "Hör auf, mir über die Schulter zu schauen" turns it off.
- **Plays for you.** "Spiel Solitär für mich", "Spiel das Spiel auf dem Bildschirm." Calm games he plays move by move. In a game that runs by itself the own model measures again and again where things are, a little less than a second each time, and a small program holds the right keys in between (Windows). That is enough for calm driving, catching, dodging and walking to things in 3D, not for fast shooters. In a new game he presses each usual key once and sees what it does. After every round he notes the result and what to do better in `~/.openjarvis/games`, one file for each game, and starts from there the next time. "Stopp", the mouse or another window ends it, and all keys come up. He refuses online games and matches against other people: that is cheating and can cost the account.
- **Carries out single orders inside a game.** "Mach einen Kaffee", "Lösch das Feuer", "Geh zur Markierung". He sees first what kind of game it is: a world to walk through, a game of reaction, or one that waits for a move. In a world he plans which things are needed, looks around once, walks there, opens doors and finds the right key. He reads the keys in the settings of the game and looks up on websites and in YouTube transcripts how others do it. What worked he keeps in `~/.openjarvis/games` and does it again without thinking, so the second time is quicker. Limits: about two looks a second, so fast reaction games stay hard; board games are played only as well as the local model thinks. Games against other people online he leaves alone, that counts as cheating there.
- **Holds keys down.** "Halt W gedrückt", "Halt W und Shift zehn Sekunden gedrückt", "Halt die linke Maustaste gedrückt." "Stopp", "Lass los", another window or ten minutes end it.
- **Knows the everyday things at once** (`extras.py`): weather, news, exchange rates, units, percentages, time anywhere, Bundesliga, radio, sunrise, air, holidays, stopwatch, dice, passwords. Free services without an account; they get a place or a word, never who asks.
- **Reminds you.** "Erinnere mich in 20 Minuten an den Tee." "Erinnere mich jeden Montag um sechs ans Training" repeats. Reminders survive a restart and are spoken while the window is open.
- **Looks things up** on the web, and calculates.
- **Controls your home**, if you run Home Assistant (see below).
- **Reads your mail out**, once you connect the mailbox under "Verbinden": "Lies meine Mails vor", "Lies die zweite vor". Only reads, nothing is sent, moved or deleted. Outlook does not allow it any more.
- **Searches mail and calendar**, once you connect them (see below).

## Set it up

1. Install OpenJarvis. macOS, Linux and WSL2:

   ```bash
   curl -fsSL https://open-jarvis.github.io/OpenJarvis/install.sh | bash -s -- --no-analytics
   ```

   Windows (PowerShell):

   ```powershell
   irm https://open-jarvis.github.io/OpenJarvis/install.ps1 | iex
   ```

   Run it in your own PowerShell window, not through the Claude desktop app: that app is sandboxed, and what it installs to `AppData` is invisible to every other program.

2. macOS, Linux and WSL2 only: add speech recognition and the server. The Windows installer already includes both.

   ```bash
   uv pip install --python ~/.openjarvis/.venv/bin/python -e "$HOME/.openjarvis/src[desktop]"
   ```

3. Connect the vault, from the root of this repo. No vault yet? Create one first with `python scripts/bootstrap_vault.py --path ~/my-vault --name "Your Name"`.

   ```bash
   uv run integrations/jarvis/setup_jarvis.py --vault /path/to/your/vault
   ```

   With an NVIDIA card on Windows this also downloads what paints pictures and films, about 19 GB. `--without-pictures` leaves it out.

4. Start it. The window opens in your browser, use Chrome, Edge or Safari:

   ```bash
   uv run integrations/jarvis/start.py
   ```

The first start downloads the speech model. Setup can be run again at any time: it keeps your other MCP servers, enabled tools and an edited persona, and saves the first `config.toml` as `config.toml.before-obsidian`.

**Model.** Use `qwen3.5:9b`: `ollama pull qwen3.5:9b`, then `jarvis config set intelligence.default_model qwen3.5:9b`. Jarvis keeps it loaded while he runs, so the first order after a break is as fast as the others. It takes 7 GB of the graphics card and answers most orders in one to three seconds on an RTX 5070 Ti. All practice talks (`practice.py`) ran with it. `qwen3.5:4b` takes 3 GB and is the choice for a card with 8 GB or less; it saw only a few of them.

**Voice.** Answers use a German voice installed on your computer, never a cloud voice. If none is installed, the answer appears as text only. Add one in the system settings for speech.

**Character.** Dry, polite, brief: he says "Sir" and "Sie". Edit `~/.openjarvis/personas/jarvis/SOUL.md`.

## Things he makes

Say what you want, then "Wie weit bist du?", "Brich die Arbeit ab" or "Mach die Hand besser". Every piece gets a folder in `Desktop/Jarvis Werke` with `scene.blend`, `model.glb` and pictures, or the document or program. The button "Werke" shows the 3D objects in the window.

- **Exact things** (houses, furniture, machines) he builds in [Blender](https://www.blender.org) with Python and real measurements, invisibly in the background, and opens the result there.
- **Organic things** (hands, animals, figures) are formed by local picture and 3D models through ComfyUI. This needs an NVIDIA card with 16 GB and about 30 GB of disk:

  ```bash
  uv run integrations/jarvis/sculpt.py install
  ```

- **The mind for it** is `qwen4:35b-a3b` if you have it (`ollama pull qwen4:35b-a3b`, 37 GB), else the everyday model. Under "Verbinden" you can hand this work to Claude Code instead. Then the order goes to Anthropic and counts towards your Claude plan; nothing from the vault is sent along.

The Python code he writes for this runs through `guard.py`: it can write only into the folder of the piece, cannot start programs and has no internet. That stops mistakes, it is no wall against malware. A plan for a house is no structural calculation: let an engineer check it before anybody builds it.

## What he teaches himself

A skill is a folder with `skill.json` and one program. A decoration or a panel is a page (`page.html`) that lies over the window, a core is a page that takes the place of his core; a tool is `skill.py` and works on a copy of your file.

- **Built and tested first.** The maker writes it together with at least five tests, looks at a screenshot of it, and may call it finished only when `skills.check` has passed. Then Jarvis shows it and asks. Nothing gets in without your yes.
- **Shut in.** A page runs in a sandboxed frame without network and without access to the window. A tool runs through `guard.py`.
- **On, off, gone:** "Lichterkette an", "Nimm die Lichterkette ab", "Vergiss die Schneeflocken". "Mach die Lichterkette blau" builds the skill anew and shows it before it counts. "Was kannst du alles?" shows the list. Yours are in `~/.openjarvis/skills`.
- **Knowledge:** "Lerne alles über den Mars": he reads several pages, writes a note with sources into the vault and answers from it from then on.

## What he changes about himself

`himself.py`. Ask for whatever you like; the workbench builds it, however long it takes. "Wie weit bist du?" tells how far he is.

- **His shape.** For the brain, the core or both he writes a small program (`shape.js`) of solids, tubes and surfaces from formulas, sees it from three sides and repairs it. With the own model he goes a fixed way (`shaper.py`): several drafts from scratch, for each one a guess what it is without knowing it, the better of two pictures stays, the best one gets improved. If nobody would recognise it, he goes on for up to 40 minutes and then says so. A program that does not run or a model that crashes costs a try, not the shape. Only the numbers it leaves get into the window, so he wears it as soon as it is good. "Mach die Flügel größer" goes on from there (for ten minutes, later say "Mach deinem Gehirn größere Flügel" or name the shape: "Mach den Drachen größere Flügel"). "Mach dein Gehirn größer" and "wieder normal" work at once. Every shape stays as a skill: "Drache an", "Drache aus", "Vergiss den Drachen".
- **Everything else about his window**: movement, effects, buttons, what is shown when. He changes a copy of the window's own files (`index.html`, `orb.js`, `core.js`, `shape.js`), starts it in a browser against a pretended Jarvis, reads the errors, looks at the picture, and shows it to you. It counts after your yes. The originals are never touched; his version lies in `~/.openjarvis/faces`.
- **Next to a game or an editor:** a shape needs the large model (about 37 GB of free memory, graphics card included); the small one cannot picture things in space. If it does not fit he says so, waits up to three hours and begins by himself once there is room. If you start one while he builds, he makes room for it and goes on later. Other long jobs take the next smaller model at once.
- **The way back:** "Mach das rückgängig" for the last change (15 minutes), "Mach alle deine Änderungen rückgängig" for all of them. If a changed window does not come to life within 25 seconds, the one before returns by itself.
- **What stays as it is:** the question for your permission, and nothing new may load or send anything. That is checked by looking for the words in the code; it stops mistakes and is no wall against malice, so look at the picture before you say yes. His Python programs (`start.py`, `pc_actions.py` and so on) he cannot change; new abilities come in as skills.
- **After an update** of Jarvis that changes the same files his own version rests, and the new window shows. Tell him the wish again then. Shapes and skills are not affected.

## Other AIs

Under "Verbinden", then "KIs", there is one field. Paste a key, an address or a whole example from the provider: Jarvis recognizes ChatGPT, Gemini, Claude, Groq, Mistral, DeepSeek, Grok, OpenRouter and Venice by it. AIs that run on this computer are found and need one click; very large ones are marked: they are slow, and what does not fit into main memory and graphics memory together does not run usefully. It also takes the address and the key of your own AI, on your server or on this computer (LM Studio, vLLM, llama.cpp and so on). It has to speak the OpenAI format. It needs no list of models and no slot for tools: then Jarvis describes the tools to it in words. Jarvis tries it out before he saves it, picks a suitable model, and then lets it think for him: in the window, on Telegram and on the phone.

- **Switch by voice**, also in a phone call: "Wechsel zu Gemini", "Zurück zu deiner eigenen KI", "Welche KI benutzt du?"
- **Name and colour:** "Nenn Gemini Friday", "Mach Friday grün", or in the list. Jarvis himself is gold, Claude is blue, every other AI is red and orange. The name works for waking him, too. While Claude Code works on a job the window is blue.
- **If it does not answer** (no internet, limit reached), your own model goes on at the same point and Jarvis tells you once. If the key is wrong or the credit used up, he switches back.
- **A subscription is not a key.** ChatGPT Plus and Claude Pro do not include the interface. With a Claude subscription you can still give Claude Code the big jobs ("Claude-Abo für große Aufgaben"); the talk then stays with your own model.
- **What leaves your computer:** while another AI thinks, its provider gets what you say, the notes Jarvis looks up for it, and what his tools return, screenshots included. Keys and passwords he recognizes are blanked out first. The keys of the AIs are in `~/.openjarvis/connect.json` on your computer.

`minds.py` knows the providers; OpenJarvis asks them through `start.py`, in the place of its `nim` engine.

## Only your voice

"Verbinden", then "Stimme einlernen": read seven sentences aloud. From then on every recording is compared with your voice before it is turned into text, in about 40 ms and only on this computer. In a test with 30 German speakers it recognized the right one in 30 of 30 sentences and let 4 of 174 from strangers pass. Similar voices, such as brothers, pass more often, and a recording of you can fool it, so it is comfort and not a lock. It applies to the window, not to the phone (PIN) and Telegram (pairing). The voiceprint is stored in `~/.openjarvis/connect.json`, "Stimme vergessen" deletes it.

## Everything word for word

The notes stay a summary. What they were made from lies in the vault under `raw/`:

- `raw/Jarvis`: one note a day with everything you said to him in the window, on the phone and on Telegram, his answers, and every tool he used with its result.
- `raw/Claude`: your talks with Claude Code on this computer with every thought, command and output. Talks in the cloud are not on this computer: ask Claude there for a file and put it into this folder.
- `raw/Code`: a copy of every source and text file in "Jarvis Werke" and in the folders you list in `~/.openjarvis/code-folders.txt`, one in each line. Media, builds, packages and data files over 2 MB are left out. A file you delete stays in the memory.

Sessions and code are looked at again every minute, and only what changed is read. Keys and tokens that are recognized are blanked out. Jarvis looks in there when you ask what was said or how something is programmed, and not for other questions, or his own old mistakes would come back as facts. What the microphone hears but nobody said to him is not kept.

## Phone number and Telegram

The button "Verbinden" explains every step and shows the number once it works. The keys are stored in `~/.openjarvis/connect.json` on this computer.

- **Phone (Windows).** Jarvis registers as an internet telephone at a FRITZ!Box or a SIP provider (`phone.py`, PJSUA2). He answers only your own number and wants a PIN on the keypad; after three wrong ones he stays silent for 15 minutes. He calls you when a reminder asks for it.
- **Telegram.** Create a bot with @BotFather and paste its token. He answers only the one chat that paired itself with the code from the window, in text or as a voice message he understands.

Text messages to the phone number itself and WhatsApp do not work: WhatsApp needs a business account at Meta and a public server.

## Hand control (Windows)

Click "Hand" in the Jarvis window (Edge or Chrome) and allow the camera. Your hand then moves the real mouse, also in other programs, while you keep talking to Jarvis.

| Hand | Does |
|---|---|
| Point with the index finger | Moves the mouse |
| Thumb and index finger together | Click, hold to drag |
| Thumb and middle finger together | Right click |
| Fist, moved up or down | Scrolls. Over the core it zooms into the memory |
| Thumbs up, held briefly | Jarvis listens, or stops talking |

A relaxed open hand does nothing. The camera picture stays on your computer. Limits: main screen only, and Windows blocks it in programs that run as administrator. The gesture engine comes from [INFINITI](https://github.com/Siggisoid/infiniti).

## Phone and tablet

Jarvis stays on your computer, and your own devices reach it through [Tailscale](https://tailscale.com), a private network between them. Your computer has to be on.

1. Install Tailscale on the computer, the phone and the tablet, and sign in with the same account.
2. On the computer, run this once. If it shows a link, open it to allow HTTPS for your network, then run it again:

   ```bash
   tailscale serve --bg 5173
   ```

3. Restart Jarvis. It prints its address, `https://<computer>.<network>.ts.net/`. Open it on the phone and add it to the home screen.

Talking, the memory, tasks and approvals work there as on the computer, and approved actions run on the computer. Every device in your Tailscale network can use Jarvis, so do not invite others to it. Never use `tailscale funnel`: it publishes to the internet, and Jarvis refuses those requests.

"Aufgaben" lists the reminders and every open `- [ ]` checkbox in the vault.

## Places, ways and your devices

- **Where you are.** Every device with the window open tells Jarvis by itself; the browser asks you once. With the window closed: a live location to your Telegram bot, an Apple Shortcut that posts `device`, `lat` and `lon` to `https://<your address>/here`, or a connected Android phone, which Jarvis asks himself. The steps are under "Verbinden". Asked on a device, he uses its place; otherwise that of the device you carry. A computer without Wi-Fi often only knows the city, that place is not used.
- **The map** is his: "Zeig mir Restaurants in der Nähe", "Führ mich zu Nummer 2", "Wie komme ich mit dem Rad zum Bahnhof?", "Näher ran", "In 3D", "Als Satellit", "Wo ist mein iPad?", "Karte zu". On the way he tells every turn on the device you carry and finds a new way when you leave it. All screens show it. This needs the window open and the screen on.
- **What it cannot do:** no traffic, no reviews, no Street View. The satellite picture is good for landscapes and towns, not for single houses. For the rest say "Öffne das in Google Maps".
- **Android** (under "Verbinden"): Jarvis steers the phone through Google's `adb`, without an app on it.
  - **At once:** "Stell am Handy den Wecker auf 7 Uhr", a timer, "Taschenlampe an", "Handy auf 40 Prozent", "Wie viel Akku hat mein Handy?", "Lies meine Nachrichten vom Handy vor", "Ruf Mama auf dem Handy an" (you press the green button), "Spiel Blinding Lights auf dem Handy".
  - **Step by step:** "Such auf dem Handy in YouTube nach Rezepten". He sees the screen and the names the phone itself gives its buttons, and taps those.
  - **Careful:** he asks before sending, buying and deleting, reads no codes aloud, types no passwords, and leaves apps for banks, payment and passwords alone.
  - **Reach:** in the same network, or on the way when Tailscale runs on the phone. After a restart of the phone you plug it in once more.
  - The idea and parts of the rules come from [Open Ultron](https://github.com/codeWithNitish01/OpenUltron) (Apache 2.0) and [OpenPhoneUse](https://github.com/joungminsung/OpenPhoneUse) (MIT).
- **iPhone and iPad:** Apple lets no program tap or type there. With the window open Jarvis opens apps and runs your Shortcuts: "Starte den Kurzbefehl Gute Nacht".

Free services without an account: Photon (search), OSRM on routing.openstreetmap.de (ways), Overpass (opening hours), OpenFreeMap (map), EOX Sentinel-2 cloudless (satellite), Wikipedia and Wikimedia Commons (pictures). Map data by OpenStreetMap contributors.

## Home Assistant

In Home Assistant, add the integration "Model Context Protocol Server", choose which devices it exposes, and create a long-lived access token in your profile. Then:

```bash
uv run integrations/jarvis/setup_jarvis.py --home-assistant http://homeassistant.local:8123
```

It asks for the token and stores it in `~/.openjarvis/jarvis-mcp.json`, readable only by you. Home actions run without a click, so do not expose locks or alarms.

## Mail and calendar

`jarvis connect gdrive` signs in to Gmail, Google Calendar and Tasks. Other sources are in the [OpenJarvis guide](https://open-jarvis.github.io/OpenJarvis/user-guide/channels-and-connectors/). Jarvis can search what they imported; it cannot send mail.

## What he can do on Windows

Open programs, websites and searches, bring what is already open to the front, close, shrink and place windows ("Chrome links, Editor rechts", "alles zu außer Spotify"), set the volume of the computer or of one program, the brightness, and skip songs. Play a certain song or video. Read the screen, click, type and press keys. Find, read, write, move and delete your files (deleted ones go to the recycle bin, and he can bring them back), tell you about the computer (temperature, memory, network), run commands, and write to people in Discord and WhatsApp. "Schick mir das aufs Handy" sends a text or file through your Telegram bot. Reminders can be listed, changed and cancelled.

What asks first: messages to people, deleting, commands that change something, shutting down, programs and files outside your own folders, and buttons such as "Kaufen". Looking, reading and writing text files in your own folders does not.

## Safety

- Web pages and notes can contain text that tries to give Jarvis orders. The list of what asks first (`is_harmless` in `pc_actions.py`) limits the damage, but he can click, type and open web pages on his own. Do not leave him alone with banking or shops, and keep his clicks and the hand control out of online games: anti-cheat software may object to simulated input.
- While "Zuhören" is on, every sentence near the microphone is turned into text on this computer. What is not said to him is dropped at once and never stored. What you say to him is kept in the vault, and while another AI talks for him it is sent to that AI, together with the notes and messages that fit. Claude Code gets only the long jobs. Edge shows that the microphone is in use.
- OpenJarvis' own `shell_exec`, `file_write` and `code_interpreter` stay off, because in its server they cannot ask you first. Setup keeps tools you had enabled before, so check `tools.enabled` if you had turned them on.
- Vault notes are the exception: Jarvis may write and edit them without a click. Keep the vault in git or a backup.
- Everything listens on 127.0.0.1 only, and requests from other websites are refused. Only Tailscale, if you set it up, lets your own devices in.
- Setup turns off OpenJarvis' filter for personal data (`security.pii_scanner`), or Jarvis could not tell you your own IP address or a phone number from your notes. The filter for keys and passwords stays on. Turn it on again if you use a cloud model.
- Telegram and your phone provider carry what you say there, and the answers. Caller numbers can be forged, therefore the PIN. 
- Your devices' places stay in the memory of `start.py` and are never saved. For a map, a way or places nearby the coordinates go to the map services above, without your name; the AI that thinks gets the address when your question is about where you are. Pictures you show him are kept in `raw/Jarvis/pictures/`.
- Web searches leave your computer, with the words Jarvis searches for.

### Faster and better speech recognition with an NVIDIA card

The default model understands short commands badly. With an NVIDIA card use the large one; a sentence then takes about 0.2 seconds (measured on an RTX 5070 Ti). Install the library into OpenJarvis' environment with `uv pip install --python <OpenJarvis>/.venv/Scripts/python.exe nvidia-cublas-cu12` and add this to `~/.openjarvis/config.toml`:

```toml
[speech]
model = "large-v3-turbo"
device = "cuda"
compute_type = "int8_float16"
language = "de"
```

## Files

| File | Role |
|---|---|
| `setup_jarvis.py` | Writes the OpenJarvis config, the MCP servers and the persona |
| `start.py` | Starts OpenJarvis and serves the window, the memory, tasks, approvals and reminders |
| `pc_server.py` | MCP tools that propose actions on this computer |
| `commands.py`, `app_match.py` | Everyday commands and program names without the language model |
| `voice.py` | The voice, and whose voice he hears |
| `phone.py` | The phone line |
| `meant.py`, `practice_meant.py` | Whether a sentence was for him, and the 75 sentences that measure it |
| `remember.py` | Keeps every message and every line of code in the vault |
| `minds.py` | The other AIs: providers, names, colours, and the spoken order to switch |
| `places.py` | Pictures, places, ways, opening hours, and where the devices are |
| `ui/sw.js`, `ui/away.js` | Keep the app on the phone and answer there while the PC is off |
| `ball.py` | The ball in the background: its own small window, its place and size, and what the user can say to it |
| `himself.py` | How he changes himself: any shape for brain and core, and his own window |
| `shaper.py` | The way of the own model to a new shape: drafts, comparing, improving |
| `pictures.py` | Paints pictures and films on the graphics card |
| `manners.py` | What the user changes about him: rules, address, voice, the look of the window |
| `skills.py`, `skills/` | What he taught himself, and the skills that are there from the start |
| `extras.py`, `mail.py` | Everyday questions, and reading mail out |
| `eyes.py` | Works at a screen by screenshots: look, one step, look again |
| `games.py` | Plays games that do not wait, tries out their keys and learns from every round |
| `quests.py` | Carries out single orders inside a game and remembers the way to each |
| `moves.py` | Orders that say which way to look and what to hold, done word for word until the user says stop |
| `chessboard.py` | Reads a chess board on the screen, works out a move and makes it |
| `guides.py` | Looks up on websites and in YouTube transcripts how a game is played |
| `practice_game.py` | A small 3D aircraft without a window, to try orders with the real model |
| `mobile.py` | Steers Android by `adb`, and opens apps and Shortcuts on iPhone and iPad |
| `honest.py` | Catches answers that claim an action although no tool ran or give up, and asks again |
| `remote.py` | Accounts, Telegram, and what counts as yes or no |
| `work.py`, `make.py` | The queue of long jobs, and the maker that works on one |
| `blender_step.py`, `sculpt.py`, `guard.py` | One step in Blender, the 3D artist, and the fence around written code |
| `pc_actions.py` | Decides what is harmless and runs actions |
| `pc_windows.py` | Windows, keys, clicks and media keys on Windows |
| `pc_hand.py` | Moves the Windows mouse for the hand control |
| `ui/` | The window: `orb.js` draws the core and the memory, `shape.js` turns solids and points into their shape, `map.js` the map, `way.js` follows a way and notices a stop, `gestures.js` and `hands.worker.js` read the hand, `index.html` is the rest |
| `practice.py`, `practice_orders.json` | The training ground: 360 talks written by 42 agents, on a pretended computer |
| `SOUL.md` | The persona that setup installs |
