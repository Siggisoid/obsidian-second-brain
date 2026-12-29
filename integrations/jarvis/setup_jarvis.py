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
import json
import os
import shutil
import subprocess
import sys
from getpass import getpass
from pathlib import Path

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
    "pc_run", "pc_open", "pc_list_files", "pc_read_file", "pc_write_file", "jarvis_remind",
]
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
    return list(dict.fromkeys([n.strip() for n in names if n.strip()] + ours))


def openjarvis_home() -> Path:
    """Same precedence as `jarvis config path`."""
    if home := os.environ.get("OPENJARVIS_HOME"):
        return Path(home).expanduser().resolve()
    if xdg := os.environ.get("XDG_DATA_HOME"):
        return (Path(xdg).expanduser() / "openjarvis").resolve()
    return Path.home() / ".openjarvis"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--vault", help="vault path (default: the configured OBSIDIAN_VAULT_PATH)")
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

    settings = {
        "agent.default_agent": "orchestrator",
        "tools.enabled": ",".join(enabled),
        "tools.mcp.enabled": "true",
        "tools.mcp.servers": str(servers_path),
    }
    if not config.get("memory_files", {}).get("persona_name"):
        soul = home / "personas" / PERSONA / "SOUL.md"
        if not soul.exists():
            soul.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(HERE / "SOUL.md", soul)
        settings["memory_files.persona_name"] = PERSONA
    for key, value in settings.items():
        subprocess.run([jarvis, "config", "set", key, value], check=True)

    print(f"\nJarvis now uses {vault} as its memory. Start it with:\n  uv run integrations/jarvis/start.py")
    return 0


if __name__ == "__main__":
    sys.exit(main())
