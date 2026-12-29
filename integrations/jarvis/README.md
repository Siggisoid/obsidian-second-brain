# Jarvis

A personal assistant with a face, a voice, and your Obsidian vault as its memory. It runs on your own computer.

[OpenJarvis](https://github.com/open-jarvis/OpenJarvis) (Apache 2.0) supplies the local model, the agent and speech recognition. This folder adds the face, the memory and the hands. The window speaks German.

## What it does

- **Talks.** Click the core and speak, or type. Speech is recognized on your computer and answered aloud. The rings and particles move with your voice and with the answer.
- **Remembers.** "Merk dir ..." writes an AI-first note to the vault. Questions about you, your people and your projects are answered from it.
- **Shows its memory.** Zoom into the core with the mouse wheel, two fingers or the "Gedächtnis" button. Every note is a light, every link a thread. Click a light to read the note.
- **Listens for its name.** Say "Jarvis" and what you want, or just "Jarvis" and wait for the tone. After an answer you can go on talking without the name for eight seconds. "Danke" or "Stopp" ends the talk. The button "Zuhören" turns the open microphone off.
- **Uses this computer.** It opens apps, web pages and files, controls volume, music and windows, reads the screen, clicks, types, presses shortcuts, runs commands, and reads and writes files. (Volume, windows, screen, clicks and typing: Windows only.) Most of it runs at once. Jarvis asks first, and "ja" or "nein" answers, for what could run code, destroy, buy or send something: shell commands, reading and writing files, typing into a terminal, buttons such as "Kaufen", "Senden" or "Löschen", and shortcuts such as Win+R.
- **Everyday commands without delay.** Opening and closing programs, volume, music, web searches and the time are understood without the language model (`commands.py`), so they are instant and always do the same.
- **A natural voice.** `voice.py` speaks with Supertonic on the processor of this computer. `JARVIS_VOICE=M1` to `M5` picks the voice. Without `uv` or before the download is done, the browser voice speaks.
- **Builds, paints and shows.** The workshop is the [INFINITI](https://github.com/Siggisoid/infiniti) project with Jarvis as its assistant: 3D studio, drawing, notes, timer, photos, music and the hand menu. "Bau mir ein Haus", "Mach das Auto blau", "Mal ein Herz", "Zeig mir den Weg von Berlin nach Hamburg". Finished plans exist for 24 things such as a house, a robot or a ship. Everything else the language model designs itself, and a small local model does that badly: expect a rough sketch. Needs one more setup step (see below).
- **Has a phone number and Telegram.** You call him, he calls you, or you write to him (see below).
- **Stays in sight.** The button "Overlay" puts the core in a small window above all others.
- **Reminds you.** "Erinnere mich in 20 Minuten an den Tee." Reminders survive a restart and are spoken while the window is open.
- **Looks things up** on the web, and calculates.
- **Controls your home**, if you run Home Assistant (see below).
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

4. Start it. The window opens in your browser, use Chrome, Edge or Safari:

   ```bash
   uv run integrations/jarvis/start.py
   ```

The first start downloads the speech model. Setup can be run again at any time: it keeps your other MCP servers, enabled tools and an edited persona, and saves the first `config.toml` as `config.toml.before-obsidian`.

**Model.** Use `qwen3.5:4b`: `ollama pull qwen3.5:4b`, then `jarvis config set intelligence.default_model qwen3.5:4b`. In a test with 8 requests such as "Öffne Spotify" it called the right kind of tool every time, in about a second on an RTX 5070 Ti. `qwen3.5:9b` often only said it would (3 and 4 of 8), so bigger is not better here.

**Voice.** Answers use a German voice installed on your computer, never a cloud voice. If none is installed, the answer appears as text only. Add one in the system settings for speech.

**Character.** Edit `~/.openjarvis/personas/jarvis/SOUL.md`.

## Workshop

Needs git and Node.js 22 or newer. Build it once, and again after an update of this repo:

```bash
uv run integrations/jarvis/world/build.py
```

It downloads [INFINITI](https://github.com/Siggisoid/infiniti) at a fixed commit, puts Jarvis in, and writes the page to `~/.openjarvis/world`. It looks like a star map: his core in the middle, every app a constellation around it (`sky.js`, `jarvis.css`). The button "Werkstatt" opens it, and so does any order that belongs there. "Schließ die Werkstatt" leads back. The download button in the 3D studio, or "export" through the language model, saves a `.glb` file that Blender imports. Jarvis does not steer Blender itself.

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

## Home Assistant

In Home Assistant, add the integration "Model Context Protocol Server", choose which devices it exposes, and create a long-lived access token in your profile. Then:

```bash
uv run integrations/jarvis/setup_jarvis.py --home-assistant http://homeassistant.local:8123
```

It asks for the token and stores it in `~/.openjarvis/jarvis-mcp.json`, readable only by you. Home actions run without a click, so do not expose locks or alarms.

## Mail and calendar

`jarvis connect gdrive` signs in to Gmail, Google Calendar and Tasks. Other sources are in the [OpenJarvis guide](https://open-jarvis.github.io/OpenJarvis/user-guide/channels-and-connectors/). Jarvis can search what they imported; it cannot send mail.

## Safety

- Web pages and notes can contain text that tries to give Jarvis orders. The list of what asks first (`is_harmless` in `pc_actions.py`) limits the damage, but he can click, type and open web pages on his own. Do not leave him alone with banking or shops, and keep his clicks and the hand control out of online games: anti-cheat software may object to simulated input.
- While "Zuhören" is on, every sentence near the microphone is turned into text on this computer. Without the name it is dropped at once and nothing is stored. Edge shows that the microphone is in use.
- OpenJarvis' own `shell_exec`, `file_write` and `code_interpreter` stay off, because in its server they cannot ask you first. Setup keeps tools you had enabled before, so check `tools.enabled` if you had turned them on.
- Vault notes are the exception: Jarvis may write and edit them without a click. Keep the vault in git or a backup.
- Everything listens on 127.0.0.1 only, and requests from other websites are refused. Only Tailscale, if you set it up, lets your own devices in.
- Telegram and your phone provider carry what you say there, and the answers. Caller numbers can be forged, therefore the PIN. Google Maps gets the places you ask for, Wikipedia the things you want to be shown.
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
| `voice.py` | The voice |
| `phone.py` | The phone line |
| `honest.py` | Catches answers that claim an action although no tool ran, and asks once more |
| `remote.py` | Accounts, Telegram, and what counts as yes or no |
| `world/` | The workshop: `build.py` makes it, `world.patch` changes INFINITI, `jobs.js` is what Jarvis can do there, `models.js` and `motifs.js` are his plans |
| `pc_actions.py` | Decides what is harmless and runs actions |
| `pc_windows.py` | Windows, keys, clicks and media keys on Windows |
| `pc_hand.py` | Moves the Windows mouse for the hand control |
| `ui/` | The window: `orb.js` draws the core and the memory, `gestures.js` and `hands.worker.js` read the hand, `index.html` is the rest |
| `SOUL.md` | The persona that setup installs |
