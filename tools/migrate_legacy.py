# -*- coding: utf-8 -*-
"""One-off migration: legacy game_data.json + covers → data/games.json + WebP covers.

Run once from the project root:  python tools/migrate_legacy.py
Legacy inputs live in the git-ignored _legacy/ archive.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from tools import excelio, store  # noqa: E402
from tools.config import COVER_ALIASES_FILE, COVERS_DIR, DATA_DIR, LEGACY_DIR, ROOT as PROJECT_ROOT  # noqa: E402
from tools.covers import CoverError, process_image  # noqa: E402


def main() -> None:
    legacy_data = LEGACY_DIR / "game_data.json"
    legacy_covers = LEGACY_DIR / "covers"
    games_raw = json.loads(legacy_data.read_text(encoding="utf-8"))
    print(f"legacy games: {len(games_raw)}")

    COVERS_DIR.mkdir(parents=True, exist_ok=True)
    for stale in COVERS_DIR.glob("g*.webp"):
        stale.unlink()

    games = []
    covered = 0
    failed = []
    started = time.time()
    for index, old in enumerate(games_raw, start=1):
        gid = f"g{index:03d}"
        genres = [str(g).strip() for g in (old.get("genres") or []) if str(g).strip()] or ["其他"]
        days = old.get("days")
        game = {
            "id": gid,
            "name_cn": str(old.get("name_cn") or "").strip(),
            "name_en": (str(old.get("name_en")).strip() if old.get("name_en") else None),
            "date": old.get("date"),
            "playtime_hours": old.get("playtime_hours"),
            "rating": old.get("rating"),
            "days": str(days).strip() if days else None,
            "platform": old.get("platform") or "其他",
            "genres": genres,
            "notes": old.get("notes"),
            "extra_info": old.get("extra_info"),
            "cover": None,
        }
        old_cover = old.get("cover")
        if old_cover:
            src = legacy_covers / Path(str(old_cover).replace("\\", "/")).name
            if src.exists():
                try:
                    game["cover"] = process_image(src.read_bytes(), gid)
                    covered += 1
                except CoverError as exc:
                    failed.append((game["name_cn"], exc.message))
            else:
                failed.append((game["name_cn"], "旧封面文件缺失"))
        games.append(game)

    data = {
        "meta": {"schema": store.SCHEMA, "title": "Game Life", "next_id": len(games) + 1},
        "games": games,
    }
    store.save_data(data)

    # Keep the curated Chinese→English alias map (useful for auto cover lookup).
    aliases_src = LEGACY_DIR / "name_map.json"
    if aliases_src.exists():
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        COVER_ALIASES_FILE.write_text(aliases_src.read_text(encoding="utf-8"), encoding="utf-8")

    backup = excelio.export_backup(data)
    total_mb = sum(p.stat().st_size for p in COVERS_DIR.glob("*.webp")) / 1024 / 1024
    print(f"migrated: {len(games)} games, covers: {covered}, failed: {len(failed)}")
    print(f"webp covers total: {total_mb:.1f} MB, elapsed: {time.time() - started:.1f}s")
    print(f"excel backup: {backup.relative_to(PROJECT_ROOT)}")
    for name, reason in failed[:20]:
        print("  !", name, "-", reason)


if __name__ == "__main__":
    main()
