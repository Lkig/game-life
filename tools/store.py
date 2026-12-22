# -*- coding: utf-8 -*-
"""Single source of truth for Game Life.

`data/games.json` is the data file the editor reads and writes.
`site/data/games.js` is a generated copy consumed by the static site (a plain
script, so the page also works when opened straight from disk).
"""

from __future__ import annotations

import json
import os
import re
import shutil
from datetime import date as date_cls, datetime
from pathlib import Path
from typing import Any

from .config import COVERS_DIR, DATA_FILE, DATA_JS_FILE, DATA_DIR

SCHEMA = 1

GAME_FIELDS = (
    "name_cn",
    "name_en",
    "date",
    "playtime_hours",
    "rating",
    "days",
    "platform",
    "genres",
    "notes",
    "extra_info",
)

DEFAULT_PLATFORMS = ["Steam", "XGP", "PS5", "Epic", "EA Play", "Ubisoft", "GOG", "Switch模拟器", "Minecraft启动器", "其他"]


class ValidationError(ValueError):
    """User-facing validation problem."""


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _clean_text(value: Any, limit: int) -> str | None:
    if value is None:
        return None
    text = str(value).replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        return None
    return text[:limit]


def _clean_number(value: Any, lo: float, hi: float, field: str) -> float | None:
    if value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValidationError(f"{field} 需要是数字")
    if number != number or number in (float("inf"), float("-inf")):
        raise ValidationError(f"{field} 不是有效数字")
    if not (lo <= number <= hi):
        raise ValidationError(f"{field} 需在 {lo:g}–{hi:g} 之间")
    return round(number, 2)


def normalize_fields(payload: dict[str, Any], partial: bool = False) -> dict[str, Any]:
    """Validate and clean editable fields. With partial=True only present keys are returned."""
    out: dict[str, Any] = {}

    def wanted(key: str) -> bool:
        return (not partial) or (key in payload)

    if wanted("name_cn"):
        name = _clean_text(payload.get("name_cn"), 120)
        if not name:
            raise ValidationError("游戏名称不能为空")
        out["name_cn"] = name
    if wanted("name_en"):
        out["name_en"] = _clean_text(payload.get("name_en"), 200)
    if wanted("date"):
        raw = str(payload.get("date") or "").strip()
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
            raise ValidationError("日期格式应为 YYYY-MM-DD")
        try:
            date_cls.fromisoformat(raw)
        except ValueError:
            raise ValidationError("日期不存在，请检查")
        out["date"] = raw
    if wanted("playtime_hours"):
        out["playtime_hours"] = _clean_number(payload.get("playtime_hours"), 0, 100000, "游玩时长")
    if wanted("rating"):
        rating = _clean_number(payload.get("rating"), 0, 10, "评分")
        out["rating"] = None if rating is None else round(rating, 1)
    if wanted("days"):
        raw = _clean_text(payload.get("days"), 20)
        if raw:
            match = re.fullmatch(r"(\d+(?:\.\d+)?)\s*(?:d|D|天)?", raw)
            raw = f"{match.group(1)}d" if match else raw
        out["days"] = raw
    if wanted("platform"):
        out["platform"] = _clean_text(payload.get("platform"), 40) or "其他"
    if wanted("genres"):
        raw_genres = payload.get("genres") or []
        if isinstance(raw_genres, str):
            raw_genres = re.split(r"[,，、/]", raw_genres)
        genres: list[str] = []
        for item in raw_genres:
            text = _clean_text(item, 24)
            if text and text not in genres:
                genres.append(text)
        out["genres"] = genres[:12] or ["其他"]
    if wanted("notes"):
        out["notes"] = _clean_text(payload.get("notes"), 2000)
    if wanted("extra_info"):
        out["extra_info"] = _clean_text(payload.get("extra_info"), 500)
    return out


def load_data() -> dict[str, Any]:
    if not DATA_FILE.exists():
        raise FileNotFoundError(f"数据文件不存在: {DATA_FILE}")
    data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
    data.setdefault("meta", {})
    data.setdefault("games", [])
    return data


def data_js_text(data: dict[str, Any]) -> str:
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    # Keep the external script safe even if a title ever contains a script terminator.
    payload = payload.replace("</", "<\\/").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    return "window.__GL_DATA__ = " + payload + ";\n"


def write_data_js(data: dict[str, Any]) -> None:
    DATA_JS_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = DATA_JS_FILE.with_suffix(".js.tmp")
    tmp.write_text(data_js_text(data), encoding="utf-8", newline="\n")
    os.replace(tmp, DATA_JS_FILE)


def save_data(data: dict[str, Any]) -> None:
    """Refresh derived fields and write both the JSON source and the site script."""
    games = data.setdefault("games", [])
    games.sort(key=lambda g: (g.get("date") or "", g.get("id") or ""))
    meta = data.setdefault("meta", {})
    meta["schema"] = SCHEMA
    meta["title"] = "Game Life"
    meta["count"] = len(games)
    meta["updated"] = now_iso()
    ids = [int(m.group(1)) for g in games if (m := re.fullmatch(r"g(\d+)", str(g.get("id", ""))))]
    meta["next_id"] = max(meta.get("next_id", 1), (max(ids) + 1) if ids else 1)

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    DATA_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = DATA_FILE.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
    os.replace(tmp, DATA_FILE)
    write_data_js(data)


def find_game(data: dict[str, Any], game_id: str) -> dict[str, Any] | None:
    for game in data.get("games", []):
        if game.get("id") == game_id:
            return game
    return None


def create_game(data: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    fields = normalize_fields(payload)
    next_id = int(data.setdefault("meta", {}).get("next_id", 1) or 1)
    existing_ids = {g.get("id") for g in data.get("games", [])}
    while f"g{next_id:03d}" in existing_ids:
        next_id += 1
    game = {"id": f"g{next_id:03d}"}
    game.update(fields)
    game.setdefault("cover", None)
    data["meta"]["next_id"] = next_id + 1
    data.setdefault("games", []).append(game)
    save_data(data)
    return game


def update_game(data: dict[str, Any], game_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    game = find_game(data, game_id)
    if game is None:
        raise ValidationError("没有找到这款游戏")
    fields = normalize_fields(payload, partial=True)
    game.update(fields)
    save_data(data)
    return game


def delete_game(data: dict[str, Any], game_id: str) -> dict[str, Any]:
    game = find_game(data, game_id)
    if game is None:
        raise ValidationError("没有找到这款游戏")
    data["games"] = [g for g in data["games"] if g.get("id") != game_id]
    cover = game.get("cover")
    if cover and str(cover).startswith("covers/"):
        path = (COVERS_DIR / Path(cover).name).resolve()
        try:
            path.relative_to(COVERS_DIR.resolve())
            if path.exists():
                path.unlink()
        except ValueError:
            pass
    save_data(data)
    return game


def set_cover(data: dict[str, Any], game_id: str, cover: str | None, source: dict[str, Any] | None = None) -> dict[str, Any]:
    game = find_game(data, game_id)
    if game is None:
        raise ValidationError("没有找到这款游戏")
    game["cover"] = cover
    game["cover_source"] = source
    save_data(data)
    return game


def all_genres(data: dict[str, Any]) -> list[str]:
    seen: dict[str, int] = {}
    for game in data.get("games", []):
        for genre in game.get("genres") or []:
            seen[genre] = seen.get(genre, 0) + 1
    return [name for name, _ in sorted(seen.items(), key=lambda kv: (-kv[1], kv[0]))]


def all_platforms(data: dict[str, Any]) -> list[str]:
    seen: dict[str, int] = {}
    for game in data.get("games", []):
        name = game.get("platform") or "其他"
        seen[name] = seen.get(name, 0) + 1
    ordered = [name for name, _ in sorted(seen.items(), key=lambda kv: (-kv[1], kv[0]))]
    for name in DEFAULT_PLATFORMS:
        if name not in ordered:
            ordered.append(name)
    return ordered
