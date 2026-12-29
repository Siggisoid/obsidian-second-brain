# Jarvis

A personal assistant with a face, a voice, and your Obsidian vault as its memory. It runs on your own computer.

[OpenJarvis](https://github.com/open-jarvis/OpenJarvis) (Apache 2.0) supplies the local model, the agent and speech recognition. This folder adds the face, the memory and the hands. The window speaks German.

## What it does

- **Talks.** Click the core and speak, or type. Speech is recognized on your computer and answered aloud. The rings and particles move with your voice and with the answer.
- **Remembers.** "Merk dir ..." writes an AI-first note to the vault. Questions about you, your people and your projects are answered from it.
- **Shows its memory.** Zoom into the core with the mouse wheel, two fingers or the "Gedächtnis" button. Every note is a light, every link a thread. Click a light to read the note.
- **Listens for its name.** Say "Jarvis" and what you want, or just "Jarvis" and wait for the tone. After an answer you can go on talking without the name for eight seconds. "Danke" or "Stopp" ends the talk. The button "Zuhören" turns the open microphone off.
- **Uses this computer.** It opens apps, web pages and files, controls volume, music and windows, reads the screen, clicks, types, presses shortcuts, runs commands, and reads and writes files. (Volume, windows, screen, clicks and typing: Windows only.) What is harmless runs at once: opening an app or the start page of a website, volume and music, showing or minimizing a window. Everything else is shown word for word and runs only after you click or say "Erlauben".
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

- Web pages and notes can contain text that tries to give Jarvis orders. That is why every action that could change, reveal or send something waits for your "Erlauben". A plain "ja" is enough for clicks and typing, but not for commands and file changes. Read what the window shows before you allow it.
- While "Zuhören" is on, every sentence near the microphone is turned into text on this computer. Without the name it is dropped at once and nothing is stored. Edge shows that the microphone is in use.
- OpenJarvis' own `shell_exec`, `file_write` and `code_interpreter` stay off, because in its server they cannot ask you first. Setup keeps tools you had enabled before, so check `tools.enabled` if you had turned them on.
- Vault notes are the exception: Jarvis may write and edit them without a click. Keep the vault in git or a backup.
- Everything listens on 127.0.0.1 only, and requests from other websites are refused. Only Tailscale, if you set it up, lets your own devices in.
- Web searches leave your computer, with the words Jarvis searches for.

## Files

| File | Role |
|---|---|
| `setup_jarvis.py` | Writes the OpenJarvis config, the MCP servers and the persona |
| `start.py` | Starts OpenJarvis and serves the window, the memory, tasks, approvals and reminders |
| `pc_server.py` | MCP tools that propose actions on this computer |
| `pc_actions.py` | Decides what is harmless and runs actions |
| `pc_windows.py` | Windows, keys, clicks and media keys on Windows |
| `pc_hand.py` | Moves the Windows mouse for the hand control |
| `ui/` | The window: `orb.js` draws the core and the memory, `gestures.js` and `hands.worker.js` read the hand, `index.html` is the rest |
| `SOUL.md` | The persona that setup installs |
