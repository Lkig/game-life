# -*- coding: utf-8 -*-
"""Paths and local configuration for Game Life tools."""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE_DIR = ROOT / "site"
STUDIO_UI_DIR = ROOT / "studio"
DATA_DIR = ROOT / "data"
DATA_FILE = DATA_DIR / "games.json"
COVER_ALIASES_FILE = DATA_DIR / "cover_aliases.json"
COVERS_DIR = SITE_DIR / "covers"
DATA_JS_FILE = SITE_DIR / "data" / "games.js"
DIST_DIR = ROOT / "dist"
BACKUPS_DIR = ROOT / "backups"
LEGACY_DIR = ROOT / "_legacy"
PUBLISH_STATE_FILE = DATA_DIR / ".publish-state.json"

STUDIO_HOST = "127.0.0.1"
STUDIO_PORT = int(os.environ.get("GL_STUDIO_PORT", "8765"))


def _read_env() -> None:
    """Load .env into os.environ (only keys not already set)."""
    env_file = ROOT / ".env"
    if not env_file.exists():
        return
    for raw in env_file.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip().strip('"').strip("'")
        if key and value and key not in os.environ:
            os.environ[key] = value


_read_env()


def sgdb_api_key() -> str:
    return os.environ.get("SGDB_API_KEY", "").strip()


def public_url() -> str:
    """The public Pages URL; can be overridden in .env with PUBLIC_URL."""
    override = os.environ.get("PUBLIC_URL", "").strip()
    if override:
        return override.rstrip("/") + "/"
    return "https://lkig.github.io/game-life/"
