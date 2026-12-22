# -*- coding: utf-8 -*-
"""SteamGridDB cover lookup + local cover image processing.

The API key is read from the local .env only; it is never written into the
published site or committed to git.
"""

from __future__ import annotations

import base64
import io
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from PIL import Image, ImageOps

from .config import COVER_ALIASES_FILE, COVERS_DIR, sgdb_api_key

API_BASE = "https://www.steamgriddb.com/api/v2"
USER_AGENT = "GameLifeStudio/1.0"
MAX_IMAGE_BYTES = 25 * 1024 * 1024
COVER_WIDTH = 600
COVER_QUALITY = 86
PAD_COLOR = (14, 14, 20, 255)


class CoverError(Exception):
    """Cover lookup/processing error with a machine-readable code."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _api_get(endpoint: str, attempt: int = 0) -> Any:
    key = sgdb_api_key()
    if not key:
        raise CoverError("no_key", "未配置 SteamGridDB API Key（请在 .env 中设置 SGDB_API_KEY）")
    req = urllib.request.Request(API_BASE + endpoint)
    req.add_header("Authorization", "Bearer " + key)
    req.add_header("User-Agent", USER_AGENT)
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code == 429 and attempt < 3:
            time.sleep(5)
            return _api_get(endpoint, attempt + 1)
        if exc.code in (401, 403):
            raise CoverError("auth", "SteamGridDB 拒绝了 API Key（请检查 .env 中的 SGDB_API_KEY）")
        if exc.code == 404:
            return {"success": True, "data": []}
        raise CoverError("network", f"SteamGridDB 返回 HTTP {exc.code}")
    except CoverError:
        raise
    except Exception as exc:  # urlopen errors, timeouts, bad JSON…
        raise CoverError("network", f"无法连接 SteamGridDB：{str(exc)[:80]}")


def _name_matches(query: str, candidate_name: str) -> bool:
    """Loose name validation to avoid grabbing covers for the wrong game."""
    query = (query or "").strip().lower()
    result = (candidate_name or "").strip().lower()
    if not query or not result:
        return False
    if any("\u3040" <= ch <= "\u30ff" or "\u4e00" <= ch <= "\u9fff" for ch in query):
        chars = {
            c for c in query.replace(" ", "")
            if c.isalnum() or "\u3040" <= c <= "\u30ff" or "\u4e00" <= c <= "\u9fff" or "\uac00" <= c <= "\ud7af"
        }
        return bool(chars) and all(c in result for c in chars)
    words = [w for w in re.split(r"[\s:\-–—_/]+", query) if len(w) >= 2]
    if not words:
        return query in result
    hits = sum(1 for w in words if w in result)
    return hits >= max(1, min(2, len(words))) or query in result


def _autocomplete(term: str) -> list[dict[str, Any]]:
    if not term or len(term.strip()) < 2:
        return []
    result = _api_get("/search/autocomplete/" + urllib.parse.quote(term.strip()))
    if isinstance(result, dict) and result.get("success") and result.get("data"):
        return list(result["data"])
    return []


def search_game(queries: list[str]) -> dict[str, Any] | None:
    for query in queries:
        for candidate in _autocomplete(query):
            if _name_matches(query, candidate.get("name", "")):
                return candidate
    return None


def _best_grid(game_id: int) -> dict[str, Any] | None:
    endpoint = f"/grids/game/{game_id}?styles=alternate,blurred,white_logo,material,no_logo&limit=50"
    result = _api_get(endpoint)
    grids = result.get("data") if isinstance(result, dict) and result.get("success") else None
    if not grids:
        return None
    vertical = []
    for grid in grids:
        w, h = grid.get("width") or 0, grid.get("height") or 0
        if w and h and h > w * 1.15:
            vertical.append(grid)
    pool = vertical or list(grids)
    pool.sort(key=lambda g: g.get("score", 0), reverse=True)
    return pool[0] if pool else None


def _download(url: str) -> bytes:
    if not isinstance(url, str) or not url.startswith("https://"):
        raise CoverError("bad_url", "封面地址不是 HTTPS 链接")
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=40) as resp:
            data = resp.read(MAX_IMAGE_BYTES + 1)
    except Exception as exc:
        raise CoverError("network", f"下载封面失败：{str(exc)[:80]}")
    if len(data) > MAX_IMAGE_BYTES:
        raise CoverError("too_large", "封面图片超过 25MB")
    if not data:
        raise CoverError("download", "下载到的封面为空")
    return data


def _cover_path(game_id: str) -> Path:
    if not re.fullmatch(r"g\d{3,6}", game_id):
        raise CoverError("bad_id", "无效的游戏 ID")
    COVERS_DIR.mkdir(parents=True, exist_ok=True)
    return COVERS_DIR / f"{game_id}.webp"


def process_image(raw: bytes, game_id: str) -> str:
    """Normalise any uploaded/downloaded image to a 2:3 WebP cover. Returns relative path."""
    try:
        image = Image.open(io.BytesIO(raw))
        image.load()
    except Exception:
        raise CoverError("bad_image", "无法识别这张图片（支持 JPG / PNG / WebP / GIF）")
    if image.width < 80 or image.height < 80:
        raise CoverError("bad_image", "图片太小，至少 80×80 像素")
    if image.width > 9000 or image.height > 9000:
        raise CoverError("bad_image", "图片尺寸过大（上限 9000×9000）")
    try:
        image = ImageOps.exif_transpose(image)
    except Exception:
        pass
    if image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info):
        rgba = image.convert("RGBA")
        background = Image.new("RGBA", rgba.size, PAD_COLOR)
        image = Image.alpha_composite(background, rgba).convert("RGB")
    else:
        image = image.convert("RGB")

    target = 2 / 3
    w, h = image.size
    if abs(w / h - target) > 0.006:
        if w / h > target:
            new_h = int(round(w / target))
            canvas = Image.new("RGB", (w, new_h), PAD_COLOR[:3])
            canvas.paste(image, (0, (new_h - h) // 2))
        else:
            new_w = int(round(h * target))
            canvas = Image.new("RGB", (new_w, h), PAD_COLOR[:3])
            canvas.paste(image, ((new_w - w) // 2, 0))
        image = canvas
    if image.width > COVER_WIDTH:
        image = image.resize((COVER_WIDTH, int(round(image.height * COVER_WIDTH / image.width))), Image.Resampling.LANCZOS)

    dest = _cover_path(game_id)
    tmp = dest.with_suffix(".webp.tmp")
    image.save(tmp, format="WEBP", quality=COVER_QUALITY, method=6)
    tmp.replace(dest)
    return f"covers/{dest.name}"


def _load_aliases() -> dict[str, str]:
    try:
        return json.loads(COVER_ALIASES_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _query_candidates(game: dict[str, Any], extra_query: str | None = None) -> list[str]:
    queries: list[str] = []

    def push(value: Any) -> None:
        text = str(value or "").strip()
        if text and len(text) >= 2 and text not in queries:
            queries.append(text)

    push(extra_query)
    name_en = str(game.get("name_en") or "").strip()
    name_cn = str(game.get("name_cn") or "").strip()
    push(name_en)
    if name_en:
        base = re.split(r"\s*[:\-–—]\s+", name_en)[0].strip()
        cleaned = re.sub(r"\b(DEMO|Demo|demo|Remastered|Remake|Definitive Edition|Complete Edition|Deluxe Edition|Director'?s Cut)\b", "", base).strip()
        push(cleaned)
    aliases = _load_aliases()
    if name_cn in aliases:
        push(aliases[name_cn])
    push(name_cn)
    if name_cn:
        cleaned_cn = re.sub(r"[（(].*?[)）]", "", name_cn)
        cleaned_cn = re.sub(r"\s*(演示版|试玩|DEMO|Demo|demo|重制版|高清重制版|完全版|年度版|终极版|次世代版|增强版|导演剪辑版)$", "", cleaned_cn).strip()
        push(cleaned_cn)
    return queries


def auto_cover(game: dict[str, Any], extra_query: str | None = None) -> dict[str, Any]:
    """Search SteamGridDB by name and store the best vertical cover.

    Returns {"cover": "covers/gNNN.webp", "source": {...}}.
    Raises CoverError when not found / offline / misconfigured.
    """
    queries = _query_candidates(game, extra_query)
    if not queries:
        raise CoverError("not_found", "没有可搜索的名称")
    matched = search_game(queries)
    if not matched:
        raise CoverError("not_found", "SteamGridDB 没搜到匹配的游戏，请填写英文名后重试或手动上传封面")
    grid = _best_grid(matched["id"])
    if not grid:
        raise CoverError("no_grid", "找到了游戏条目，但 SteamGridDB 上没有可用封面")
    url = grid.get("url") or grid.get("thumb")
    raw = _download(url)
    cover = process_image(raw, game["id"])
    source = {
        "provider": "steamgriddb",
        "name": matched.get("name", ""),
        "game_id": matched.get("id"),
        "grid_id": grid.get("id"),
        "query": next((q for q in queries if _name_matches(q, matched.get("name", ""))), queries[0]),
        "updated": time.time(),
    }
    return {"cover": cover, "source": source}


def save_upload(game_id: str, data_url: str) -> dict[str, Any]:
    if not isinstance(data_url, str):
        raise CoverError("bad_image", "上传内容无效")
    match = re.match(r"^data:image/(png|jpeg|jpg|webp|gif);base64,(.+)$", data_url, re.S | re.I)
    if not match:
        raise CoverError("bad_image", "只支持 PNG / JPG / WebP / GIF 图片")
    try:
        raw = base64.b64decode(match.group(2), validate=True)
    except Exception:
        raise CoverError("bad_image", "图片数据损坏")
    if len(raw) > MAX_IMAGE_BYTES:
        raise CoverError("too_large", "封面图片超过 25MB")
    cover = process_image(raw, game_id)
    return {"cover": cover, "source": {"provider": "upload", "updated": time.time()}}
