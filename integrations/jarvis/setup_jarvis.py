# SPDX-FileCopyrightText: 2026 Eugeniu Ghelbur and contributors
# SPDX-License-Identifier: MIT
# Author: Eugeniu Ghelbur (AI Automation Engineer working on agent memory), https://github.com/eugeniughelbur/obsidian-second-brain
# Questions or consulting: e.ghelbur@gmail.com | https://www.linkedin.com/in/eugeniu-ghelbur/ | More: https://theaioperator.io | https://x.com/eugeniu_ghelbur
# /// script
# requires-python = ">=3.11"
# ///
"""Turn OpenJarvis into a personal assistant whose memory is your Obsidian vault.

OpenJarvis (https://github.com/open-jarvis/OpenJarvis) brings the model, chat,
and speech recognition. This script connects it to the vault MCP server of this repo,
to pc_server.py (this computer, every action approved by you) and gives it a
persona. It changes only the OpenJarvis config, never the vault.

    uv run integrations/jarvis/setup_jarvis.py --vault /path/to/vault

Safe to re-run: other MCP servers, enabled tools and an edited persona are kept.
"""

import argparse
import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from getpass import getpass
from pathlib import Path

import pictures
import tomllib

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parents[1]
VAULT_SERVER = REPO_ROOT / "integrations" / "obsidian-mcp-server" / "server.py"
SERVER_NAME = "obsidian-second-brain"
PC_SERVER_NAME = "jarvis-pc"
HOME_SERVER_NAME = "home-assistant"
SERVERS_FILE = "jarvis-mcp.json"
PERSONA = "jarvis"
# OpenJarvis' own tools that only read. Its shell_exec, file_write and
# code_interpreter stay off: in the server they cannot ask the user first.
BUILTIN_TOOLS = ["web_search", "calculator", "knowledge_search"]
VAULT_TOOLS = [
    "obsidian_search",
    "obsidian_read_note",
    "obsidian_save_note",
    "obsidian_capture",
    "obsidian_update_note",
    "obsidian_replace_text",
    "obsidian_move_note",
    "obsidian_validate_note",
    "obsidian_backlinks",
    "obsidian_vault_health",
    "obsidian_list_skills",
    "obsidian_get_skill",
]
PC_TOOLS = [
    "pc_run", "pc_open", "pc_list_files", "pc_read_file", "pc_write_file", "pc_media", "pc_play",
    "pc_window", "pc_look", "pc_see", "pc_click", "pc_type", "pc_keys", "pc_info", "pc_find_files", "pc_move_file", "pc_new_folder", "pc_delete_file", "pc_restore_file", "pc_message",
    "jarvis_remind", "jarvis_reminders", "jarvis_date", "jarvis_send", "jarvis_call", "jarvis_make", "jarvis_show", "jarvis_way", "jarvis_departures", "jarvis_self", "jarvis_picture", "jarvis_know", "jarvis_map", "jarvis_device",
]
HAND_DOWNLOADS = [
    ("https://registry.npmjs.org/@mediapipe/tasks-vision/-/tasks-vision-1.4.0.tgz",
     "90c7f13f997d961821da79409f9bfa4c943641e5786d2142da26970a74adfae1"),
    ("https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
     "fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1"),
    ("https://registry.npmjs.org/@google/model-viewer/-/model-viewer-4.4.0.tgz",
     "8b621bd58da86cfa9908aaedf5a263d49770d08fc9e04ca661e3019616565f02"),
    ("https://registry.npmjs.org/maplibre-gl/-/maplibre-gl-5.24.2.tgz",
     "9acd4870b0f816917054f45f2a8bf9525712a04bd3c1f75ed1c48a8ec0d1c00b"),
]
HAND_FILES = {  # file name: which download, and its place in the package, None for the model
    "vision_bundle.mjs": (0, "package/vision_bundle.mjs"),
    "vision_wasm_internal.js": (0, "package/wasm/vision_wasm_internal.js"),
    "vision_wasm_internal.wasm": (0, "package/wasm/vision_wasm_internal.wasm"),
    "hand_landmarker.task": (1, None),
    "model-viewer.min.js": (2, "package/dist/model-viewer.min.js"),
    "maplibre-gl.js": (3, "package/dist/maplibre-gl.js"),
    "maplibre-gl.css": (3, "package/dist/maplibre-gl.css"),
}
# The tools of Home Assistant's own MCP server.
HOME_TOOLS = [
    "GetLiveContext", "HassTurnOn", "HassTurnOff", "HassLightSet", "HassClimateSetTemperature",
    "HassSetPosition", "HassMediaPause", "HassMediaUnpause", "HassMediaNext", "HassSetVolume",
]

sys.path.insert(0, str(REPO_ROOT / "scripts"))

import osb_env  # noqa: E402


def vault_entry(vault: Path, uv: str) -> dict:
    """The MCP launch entry. OpenJarvis ignores an `env` key, so the vault path
    is set by the launched Python itself."""
    code = (
        "import os, runpy; "
        f"os.environ['OBSIDIAN_VAULT_PATH'] = {str(vault)!r}; "
        f"runpy.run_path({str(VAULT_SERVER)!r}, run_name='__main__')"
    )
    return {
        "name": SERVER_NAME,
        "vault": str(vault),  # ignored by OpenJarvis, read by start.py
        "command": uv,
        "args": ["run", "--no-project", "--with", "mcp<2", "python", "-c", code],
    }


def pc_entry(uv: str) -> dict:
    return {
        "name": PC_SERVER_NAME,
        "command": uv,
        "args": ["run", "--no-project", "--with", "mcp<2", "python", str(HERE / "pc_server.py")],
    }


def merge_servers(raw: object, config_dir: Path, entries: list[dict]) -> list:
    """Existing MCP servers (inline JSON or a JSON file) plus ours, ours replaced."""
    if isinstance(raw, str) and raw.strip():
        text = raw.strip()
        if text[0] not in "[{":
            text = (config_dir / Path(text).expanduser()).read_text(encoding="utf-8")
        raw = json.loads(text)
    servers = [raw] if isinstance(raw, dict) else list(raw or [])
    servers = [json.loads(s) if isinstance(s, str) else s for s in servers]
    ours = {e["name"] for e in entries}
    return [s for s in servers if s.get("name") not in ours] + entries


def merge_tools(current: object, ours: list[str]) -> list[str]:
    """Enabled tools plus ours. The list also filters MCP tools, so each of them
    must be named in it."""
    names = current.split(",") if isinstance(current, str) else list(current or [])
    names = [n.strip() for n in names if n.strip() and not n.strip().startswith("world_")]  # of a workshop that is gone
    return list(dict.fromkeys(names + ours))


def openjarvis_home() -> Path:
    """Same precedence as `jarvis config path`."""
    if home := os.environ.get("OPENJARVIS_HOME"):
        return Path(home).expanduser().resolve()
    if xdg := os.environ.get("XDG_DATA_HOME"):
        return (Path(xdg).expanduser() / "openjarvis").resolve()
    return Path.home() / ".openjarvis"


def fetch_hand_files(folder: Path) -> None:
    """MediaPipe with its hand model, the 3D viewer (Apache 2.0) and the map (BSD), too big for this repo."""
    folder.mkdir(parents=True, exist_ok=True)
    for number, (url, digest) in enumerate(HAND_DOWNLOADS):
        files = {name: member for name, (source, member) in HAND_FILES.items() if source == number and not (folder / name).exists()}
        if not files:
            continue
        print(f"Downloading {url}")
        with urllib.request.urlopen(url, timeout=60) as res:
            data = res.read()
        if hashlib.sha256(data).hexdigest() != digest:
            sys.exit(f"Unexpected content from {url}")
        for name, member in files.items():
            if member:
                with tarfile.open(fileobj=io.BytesIO(data)) as package:
                    data_of = package.extractfile(member).read()
            else:
                data_of = data
            (folder / name).write_bytes(data_of)


def fetch_pictures(folder: Path) -> None:
    """The program and the models that paint, about 19 GB. Goes on where it stopped last time."""
    folder.mkdir(parents=True, exist_ok=True)
    for name, (url, digest) in pictures.FILES.items():
        target, part = folder / name, folder / f"{name}.part"
        if target.exists() or name.endswith(".zip") and (folder / "program" / "sd-cli.exe").exists() and (folder / "program" / "cudart64_12.dll").exists():
            continue
        print(f"Downloading {name}")
        have = part.stat().st_size if part.exists() else 0
        request = urllib.request.Request(url + name, headers={"Range": f"bytes={have}-"} if have else {})
        with urllib.request.urlopen(request, timeout=60) as res, part.open("ab" if res.status == 206 else "wb") as out:
            shutil.copyfileobj(res, out, 1 << 20)
        with part.open("rb") as file:
            check = hashlib.sha256()
            while block := file.read(1 << 22):
                check.update(block)
        if check.hexdigest() != digest:
            part.unlink()
            sys.exit(f"Unexpected content from {url}{name}. Start the setup once more.")
        if name.endswith(".zip"):
            with zipfile.ZipFile(part) as package:
                package.extractall(folder / "program")
            part.unlink()
        else:
            part.replace(target)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--vault", help="vault path (default: the configured OBSIDIAN_VAULT_PATH)")
    parser.add_argument("--without-pictures", action="store_true", help="do not download what paints pictures and films (19 GB, NVIDIA card)")
    parser.add_argument(
        "--home-assistant", metavar="URL", help="also connect Home Assistant, e.g. http://homeassistant.local:8123"
    )
    args = parser.parse_args()

    raw_vault = args.vault or osb_env.vault_path()
    if not raw_vault:
        sys.exit("No vault configured. Pass --vault /path/to/vault.")
    vault = Path(raw_vault).expanduser().resolve()
    if not vault.is_dir():
        sys.exit(f"Vault not found: {vault}")
    jarvis, uv = shutil.which("jarvis"), shutil.which("uv")
    if not jarvis or not uv:
        sys.exit("Install OpenJarvis first (it also installs uv): see integrations/jarvis/README.md")

    home = openjarvis_home()
    config_path = Path(os.environ.get("OPENJARVIS_CONFIG") or home / "config.toml")
    config = {}
    if config_path.exists():
        config = tomllib.loads(config_path.read_text(encoding="utf-8"))
        backup = config_path.with_name(config_path.name + ".before-obsidian")
        if not backup.exists():
            shutil.copy2(config_path, backup)
    tools = config.get("tools", {})
    entries, ours = [vault_entry(vault, uv), pc_entry(uv)], BUILTIN_TOOLS + VAULT_TOOLS + PC_TOOLS
    if args.home_assistant:
        token = os.environ.get("HOME_ASSISTANT_TOKEN") or getpass("Home Assistant access token: ")
        url = args.home_assistant.rstrip("/") + "/api/mcp"
        entries.append({"name": HOME_SERVER_NAME, "url": url, "token": token})
        ours = ours + HOME_TOOLS
    servers = merge_servers(tools.get("mcp", {}).get("servers"), config_path.parent, entries)
    enabled = merge_tools(tools.get("enabled") or config.get("agent", {}).get("tools"), ours)

    home.mkdir(parents=True, exist_ok=True)
    servers_path = home / SERVERS_FILE
    servers_path.touch(mode=0o600)
    servers_path.chmod(0o600)  # entries may hold access tokens
    servers_path.write_text(json.dumps(servers, indent=2), encoding="utf-8")

    fetch_hand_files(home / "hands")
    if os.name == "nt" and shutil.which("nvidia-smi") and not args.without_pictures:
        fetch_pictures(home / "pictures")
    settings = {
        "agent.default_agent": "orchestrator",
        "agent.max_turns": "25",
        "intelligence.temperature": "0.3",  # small models call the wrong tool when they are creative
        "security.pii_scanner": "false",  # it blanks out the user's own IP address and phone numbers; keys and passwords stay blanked
        "tools.enabled": ",".join(enabled),
        "tools.mcp.enabled": "true",
        "tools.mcp.servers": str(servers_path),
    }
    if not config.get("agent", {}).get("default_system_prompt"):  # else he calls himself OpenJarvis
        settings["agent.default_system_prompt"] = "You are Jarvis, the user's personal assistant."
    if config.get("memory_files", {}).get("persona_name", PERSONA) in {"", PERSONA}:
        soul = home / "personas" / PERSONA / "SOUL.md"
        shipped = soul.with_name("SOUL.md.shipped")  # what setup wrote last, to tell an edited persona from an old one
        if not soul.exists() or shipped.exists() and shipped.read_bytes() == soul.read_bytes():
            soul.parent.mkdir(parents=True, exist_ok=True)
            for copy in (soul, shipped):
                shutil.copyfile(HERE / "SOUL.md", copy)
        settings["memory_files.persona_name"] = PERSONA
        settings["system_prompt.soul_max_chars"] = "8000"  # the default cuts our persona off
    for key, value in settings.items():
        subprocess.run([jarvis, "config", "set", key, value], check=True)

    print(f"\nJarvis now uses {vault} as its memory. Start it with:\n  uv run integrations/jarvis/start.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
