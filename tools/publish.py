# -*- coding: utf-8 -*-
"""Build the static artifact and publish it to GitHub Pages (gh-pages branch).

Only the contents of site/ are ever published. tools/, studio/, .env, backups
and the legacy archive stay local.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Any

from . import excelio, store
from .config import DIST_DIR, PUBLISH_STATE_FILE, ROOT as PROJECT_ROOT, SITE_DIR, public_url

BRANCH = "gh-pages"


class PublishError(RuntimeError):
    pass


def _run(args: list[str], cwd: Path = PROJECT_ROOT) -> subprocess.CompletedProcess:
    return subprocess.run(
        args,
        cwd=str(cwd),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )


def build_dist(data: dict[str, Any] | None = None) -> Path:
    """Copy the static site (already containing data/games.js + covers) into dist/."""
    data = data or store.load_data()
    store.write_data_js(data)
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    for child in DIST_DIR.iterdir():
        if child.name == ".git":
            continue
        if child.is_dir():
            shutil.rmtree(child)
        else:
            child.unlink()
    shutil.copytree(SITE_DIR, DIST_DIR, dirs_exist_ok=True)
    (DIST_DIR / ".nojekyll").write_text("", encoding="utf-8")
    return DIST_DIR


def _main_commit(summary: str) -> str | None:
    """Keep a local history of data/site changes. Never pushes the source anywhere."""
    status = _run(["git", "status", "--porcelain", "--", "data", "site"])
    if status.returncode != 0 or not status.stdout.strip():
        return None
    add = _run(["git", "add", "-A", "--", "data", "site"])
    if add.returncode != 0:
        raise PublishError("本地 git add 失败：" + (add.stderr or add.stdout)[-400:])
    commit = _run(["git", "commit", "-m", summary])
    if commit.returncode != 0 and "nothing to commit" not in (commit.stdout + commit.stderr):
        raise PublishError("本地 git commit 失败：" + (commit.stderr or commit.stdout)[-400:])
    return commit.stdout.splitlines()[0] if commit.stdout.strip() else None


def _artifact_commit(summary: str) -> tuple[str | None, bool]:
    """Commit dist/ on the gh-pages worktree. Returns (short sha, created_new_commit)."""
    if not (DIST_DIR / ".git").exists():
        raise PublishError("dist/ 还不是 gh-pages 工作树，请先运行初始化步骤")
    branch = _run(["git", "rev-parse", "--abbrev-ref", "HEAD"], cwd=DIST_DIR)
    if branch.returncode != 0 or branch.stdout.strip() != BRANCH:
        raise PublishError(f"dist/ 当前不在 {BRANCH} 分支上")
    add = _run(["git", "add", "-A"], cwd=DIST_DIR)
    if add.returncode != 0:
        raise PublishError("成品 git add 失败：" + (add.stderr or add.stdout)[-400:])
    diff = _run(["git", "diff", "--cached", "--quiet"], cwd=DIST_DIR)
    created = diff.returncode != 0
    if created:
        commit = _run(["git", "commit", "-m", summary], cwd=DIST_DIR)
        if commit.returncode != 0:
            raise PublishError("成品 git commit 失败：" + (commit.stderr or commit.stdout)[-400:])
    sha = _run(["git", "rev-parse", "--short", "HEAD"], cwd=DIST_DIR)
    return (sha.stdout.strip() or None), created


def _read_state() -> dict[str, Any]:
    try:
        return json.loads(PUBLISH_STATE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def publish(message: str | None = None) -> dict[str, Any]:
    started = datetime.now()
    data = store.load_data()
    game_count = len(data.get("games", []))
    summary = message or f"Publish {started.strftime('%Y-%m-%d %H:%M')} · {game_count} games"

    # Local-only safety net: refresh the Excel backup and the local source commit.
    backup = excelio.export_backup(data)
    main_sha = _main_commit(summary)

    build_dist(data)
    sha, created = _artifact_commit(summary)

    push = _run(["git", "push", "origin", BRANCH], cwd=DIST_DIR)
    if push.returncode != 0:
        detail = (push.stderr or push.stdout or "").strip()[-600:]
        raise PublishError("推送到 GitHub 失败：" + detail)

    finished = datetime.now()
    state = {
        "ok": True,
        "published_at": finished.astimezone().isoformat(timespec="seconds"),
        "url": public_url(),
        "commit": sha,
        "games": game_count,
        "duration_s": round((finished - started).total_seconds(), 1),
        "backup": str(backup.relative_to(PROJECT_ROOT)) if backup.is_relative_to(PROJECT_ROOT) else str(backup),
        "message": summary,
        "new_commit": created,
        "local_commit": main_sha,
    }
    PUBLISH_STATE_FILE.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    return state


def read_publish_state() -> dict[str, Any]:
    return _read_state()


def publish_state_summary() -> dict[str, Any]:
    state = _read_state()
    try:
        published = (DIST_DIR / "data" / "games.js").read_text(encoding="utf-8")
        dirty = published != store.data_js_text(store.load_data())
    except Exception:
        dirty = True
    return {"last_publish": state or None, "url": public_url(), "dirty": dirty}


if __name__ == "__main__":
    try:
        result = publish()
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except PublishError as exc:
        raise SystemExit(f"发布失败：{exc}")
