# Jarvis

A personal assistant with a face, a voice, and your Obsidian vault as its memory. It runs on your own computer.

[OpenJarvis](https://github.com/open-jarvis/OpenJarvis) (Apache 2.0) supplies the local model, the agent and speech recognition. This folder adds the face, the memory and the hands. The window speaks German.

## What it does

- **Talks.** Click the core and speak, or type. Speech is recognized on your computer and answered aloud. The rings and particles move with your voice and with the answer.
- **Remembers.** "Merk dir ..." writes an AI-first note to the vault. Questions about you, your people and your projects are answered from it.
- **Shows its memory.** Zoom into the core with the mouse wheel, two fingers or the "Gedächtnis" button. Every note is a light, every link a thread. Click a light to read the note.
- **Uses this computer.** It opens apps, files and web pages, runs commands, and reads and writes files. Each action is shown word for word and runs only after you click "Erlauben".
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

**Model.** Jarvis has about 20 tools, and small models pick the wrong one more often. Use the largest model your computer runs well, for example `jarvis config set intelligence.default_model qwen3.5:9b` after `ollama pull qwen3.5:9b`.

**Voice.** Answers use a German voice installed on your computer, never a cloud voice. If none is installed, the answer appears as text only. Add one in the system settings for speech.

**Character.** Edit `~/.openjarvis/personas/jarvis/SOUL.md`.

## Home Assistant

In Home Assistant, add the integration "Model Context Protocol Server", choose which devices it exposes, and create a long-lived access token in your profile. Then:

```bash
uv run integrations/jarvis/setup_jarvis.py --home-assistant http://homeassistant.local:8123
```

It asks for the token and stores it in `~/.openjarvis/jarvis-mcp.json`, readable only by you. Home actions run without a click, so do not expose locks or alarms.

## Mail and calendar

`jarvis connect gdrive` signs in to Gmail, Google Calendar and Tasks. Other sources are in the [OpenJarvis guide](https://open-jarvis.github.io/OpenJarvis/user-guide/channels-and-connectors/). Jarvis can search what they imported; it cannot send mail.

## Safety

- Web pages and notes can contain text that tries to give Jarvis orders. That is why every action on this computer waits for your click. Read what the window shows before you allow it.
- OpenJarvis' own `shell_exec`, `file_write` and `code_interpreter` stay off, because in its server they cannot ask you first. Setup keeps tools you had enabled before, so check `tools.enabled` if you had turned them on.
- Vault notes are the exception: Jarvis may write and edit them without a click. Keep the vault in git or a backup.
- Everything listens on 127.0.0.1 only, and requests from other websites are refused.
- Web searches leave your computer, with the words Jarvis searches for.

## Files

| File | Role |
|---|---|
| `setup_jarvis.py` | Writes the OpenJarvis config, the MCP servers and the persona |
| `start.py` | Starts OpenJarvis and serves the window, the memory, approvals and reminders |
| `pc_server.py` | MCP tools that propose actions on this computer |
| `pc_actions.py` | Runs an action after you approved it |
| `ui/` | The window: `orb.js` draws the core and the memory, `index.html` is the rest |
| `SOUL.md` | The persona that setup installs |
