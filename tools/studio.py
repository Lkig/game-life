# -*- coding: utf-8 -*-
"""Game Life Studio — a local-only editor for the static site.

Run:  python tools/studio.py
It serves the real site on http://127.0.0.1:8765 with an injected editor
layer, writes data/games.json + covers locally, and publishes the static
artifact to GitHub Pages on demand. Viewing the site never needs this server.
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import mimetypes
import re
import sys
import threading
import time
import traceback
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from tools import covers, excelio, publish, store  # noqa: E402
from tools.config import (  # noqa: E402
    COVERS_DIR,
    SITE_DIR,
    STUDIO_HOST,
    STUDIO_PORT,
    STUDIO_UI_DIR,
)

MAX_BODY = 36 * 1024 * 1024
_LOCK = threading.RLock()
_EDITABLE_KEYS = set(store.GAME_FIELDS)


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def _backup_quiet(data: dict[str, Any]) -> None:
    try:
        excelio.export_backup(data)
    except Exception as exc:  # backup must never break an edit
        print(f"[backup] 写入 Excel 备份失败: {exc}")


def _payload_fields(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ApiError(400, "bad_request", "请求格式不正确")
    return {k: v for k, v in payload.items() if k in _EDITABLE_KEYS}


def _cover_status_error(exc: Exception) -> dict[str, Any]:
    if isinstance(exc, covers.CoverError):
        return {"ok": False, "code": exc.code, "message": exc.message}
    return {"ok": False, "code": "error", "message": "自动获取封面失败"}


# --------------------------------------------------------------------------- #
# API operations (all data mutations are serialised by _LOCK)
# --------------------------------------------------------------------------- #

def api_state() -> dict[str, Any]:
    with _LOCK:
        data = store.load_data()
        return {
            "ok": True,
            "data": data,
            "genres": store.all_genres(data),
            "platforms": store.all_platforms(data),
            "publish_state": publish.publish_state_summary(),
        }


def api_create(payload: Any) -> dict[str, Any]:
    fields = _payload_fields(payload)
    with _LOCK:
        data = store.load_data()
        game = store.create_game(data, fields)
        _backup_quiet(data)
        gid = game["id"]

    cover_status: dict[str, Any] = {"ok": False, "code": "skipped", "message": "未获取封面"}
    if not (isinstance(payload, dict) and payload.get("skip_cover")):
        try:
            result = covers.auto_cover(game)
            with _LOCK:
                data = store.load_data()
                game = store.set_cover(data, gid, result["cover"], result["source"])
                _backup_quiet(data)
            cover_status = {"ok": True, "message": "已自动获取封面"}
        except Exception as exc:  # network errors should not lose the saved entry
            cover_status = _cover_status_error(exc)
            with _LOCK:
                data = store.load_data()
                game = store.find_game(data, gid) or game
        meta = data.get("meta")
    return {"ok": True, "game": game, "meta": meta, "cover_status": cover_status}


def api_update(game_id: str, payload: Any) -> dict[str, Any]:
    fields = _payload_fields(payload)
    with _LOCK:
        data = store.load_data()
        game = store.update_game(data, game_id, fields)
        _backup_quiet(data)
        return {"ok": True, "game": game, "meta": data.get("meta")}


def api_delete(game_id: str) -> dict[str, Any]:
    with _LOCK:
        data = store.load_data()
        removed = store.delete_game(data, game_id)
        _backup_quiet(data)
        return {"ok": True, "id": game_id, "removed": removed.get("name_cn"), "meta": data.get("meta")}


def api_cover_auto(game_id: str, payload: Any) -> dict[str, Any]:
    extra = None
    if isinstance(payload, dict):
        extra = str(payload.get("query") or "").strip() or None
    with _LOCK:
        data = store.load_data()
        game = store.find_game(data, game_id)
        if game is None:
            raise ApiError(404, "not_found", "没有找到这款游戏")
        snapshot = dict(game)
    try:
        result = covers.auto_cover(snapshot, extra_query=extra)
    except covers.CoverError as exc:
        with _LOCK:
            data = store.load_data()
            meta = data.get("meta")
            current = store.find_game(data, game_id) or snapshot
        return {"ok": True, "cover_status": {"ok": False, "code": exc.code, "message": exc.message}, "game": current, "meta": meta}
    with _LOCK:
        data = store.load_data()
        updated = store.set_cover(data, game_id, result["cover"], result["source"])
        _backup_quiet(data)
        meta = data.get("meta")
    return {"ok": True, "game": updated, "meta": meta, "cover_status": {"ok": True, "message": f"已匹配「{result['source'].get('name', '')}」的封面"}}


def api_cover_upload(game_id: str, payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ApiError(400, "bad_request", "请求格式不正确")
    with _LOCK:
        data = store.load_data()
        game = store.find_game(data, game_id)
        if game is None:
            raise ApiError(404, "not_found", "没有找到这款游戏")
    try:
        result = covers.save_upload(game_id, payload.get("dataUrl", ""))
    except covers.CoverError as exc:
        raise ApiError(400, exc.code, exc.message)
    with _LOCK:
        data = store.load_data()
        updated = store.set_cover(data, game_id, result["cover"], result["source"])
        _backup_quiet(data)
        meta = data.get("meta")
    return {"ok": True, "game": updated, "meta": meta, "cover_status": {"ok": True, "message": "封面已更新"}}


def api_backup() -> dict[str, Any]:
    with _LOCK:
        data = store.load_data()
        path = excelio.export_backup(data)
    rel = str(path.relative_to(ROOT)) if path.is_relative_to(ROOT) else str(path)
    return {"ok": True, "path": rel, "message": f"已写入 {rel}"}


def api_import(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ApiError(400, "bad_request", "请求格式不正确")
    data_url = str(payload.get("dataUrl") or "")
    match = re.match(r"^data:[^;]+;base64,(.+)$", data_url, re.S)
    if not match:
        raise ApiError(400, "bad_file", "请选择 .xlsx 备份文件")
    try:
        raw = base64.b64decode(match.group(1), validate=True)
    except Exception:
        raise ApiError(400, "bad_file", "备份文件损坏")
    if len(raw) > 20 * 1024 * 1024:
        raise ApiError(400, "too_large", "备份文件超过 20MB")
    tmp = ROOT / "backups" / ".import-tmp.xlsx"
    tmp.parent.mkdir(parents=True, exist_ok=True)
    tmp.write_bytes(raw)
    try:
        imported = excelio.read_backup(tmp)
    except store.ValidationError as exc:
        raise ApiError(400, "bad_backup", str(exc))
    finally:
        try:
            tmp.unlink()
        except OSError:
            pass
    if not imported:
        raise ApiError(400, "empty_backup", "备份里没有游戏记录")

    with _LOCK:
        data = store.load_data()
        next_id = int(data.setdefault("meta", {}).get("next_id", 1) or 1)
        old_by_id = {g["id"]: g for g in data.get("games", [])}
        old_by_name: dict[str, dict[str, Any]] = {}
        for old in data.get("games", []):
            old_by_name.setdefault(old.get("name_cn", ""), old)
        used: set[str] = set()
        new_games: list[dict[str, Any]] = []
        for item in imported:
            gid = item.pop("id", None)
            if not gid or gid in used:
                while f"g{next_id:03d}" in used or f"g{next_id:03d}" in old_by_id:
                    next_id += 1
                gid = f"g{next_id:03d}"
                next_id += 1
            used.add(gid)
            game = {"id": gid, **item, "cover": None, "cover_source": None}
            previous = old_by_id.get(gid) or old_by_name.get(game.get("name_cn", ""))
            if previous and previous.get("cover"):
                candidate = COVERS_DIR / Path(previous["cover"]).name
                if candidate.exists():
                    game["cover"] = f"covers/{candidate.name}"
            new_games.append(game)
        data["games"] = new_games
        data["meta"]["next_id"] = max(next_id, int(data["meta"].get("next_id", 1) or 1), len(imported) + 1)
        store.save_data(data)
        _backup_quiet(data)
        return {"ok": True, "data": data, "count": len(new_games), "message": f"已从备份恢复 {len(new_games)} 条记录"}


def api_publish() -> dict[str, Any]:
    with _LOCK:
        try:
            state = publish.publish()
        except publish.PublishError as exc:
            raise ApiError(502, "publish_failed", str(exc))
    return {"ok": True, "publish": state, "message": "已推送到 GitHub Pages，通常几十秒内生效"}


# --------------------------------------------------------------------------- #
# HTTP layer
# --------------------------------------------------------------------------- #

class StudioHandler(BaseHTTPRequestHandler):
    server_version = "GameLifeStudio/2.0"
    protocol_version = "HTTP/1.1"

    # ---- helpers ---------------------------------------------------------- #

    def _send(self, status: int, body: bytes, content_type: str, extra: dict[str, str] | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send(status, body, "application/json; charset=utf-8")

    def _error(self, status: int, code: str, message: str) -> None:
        self._json(status, {"ok": False, "error": {"code": code, "message": message}})

    def _authorized(self) -> bool:
        if self.headers.get("X-GL-Studio") != "1":
            self._error(403, "forbidden", "仅允许 Game Life Studio 编辑器访问")
            return False
        origin = self.headers.get("Origin")
        if origin and not (origin.startswith("http://127.0.0.1:") or origin.startswith("http://localhost:")):
            self._error(403, "forbidden", "来源不被允许")
            return False
        return True

    def _read_json(self) -> Any:
        try:
            length = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            length = 0
        if length > MAX_BODY:
            raise ApiError(413, "too_large", "请求内容过大")
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            raise ApiError(400, "bad_json", "请求内容不是合法的 JSON")

    def _serve_ui(self, filename: str) -> None:
        target = (STUDIO_UI_DIR / filename).resolve()
        if target.parent != STUDIO_UI_DIR.resolve() or not target.exists():
            self._send(404, b"not found", "text/plain; charset=utf-8")
            return
        ctype = "application/javascript; charset=utf-8" if target.suffix == ".js" else "text/css; charset=utf-8"
        self._send(200, target.read_bytes(), ctype)

    def _serve_index(self) -> None:
        html = (SITE_DIR / "index.html").read_text(encoding="utf-8")
        inject_head = '<link rel="stylesheet" href="./__studio__/editor.css">\n'
        from tools.config import public_url
        inject_tail = (
            f'<script>window.__GL_STUDIO__ = true; window.__GL_PUBLIC_URL__ = {json.dumps(public_url())};</script>\n'
            '<script src="./__studio__/editor.js"></script>\n'
        )
        html = html.replace("</head>", inject_head + "</head>", 1)
        html = html.replace("</body>", inject_tail + "</body>", 1)
        self._send(200, html.encode("utf-8"), "text/html; charset=utf-8")

    def _serve_static(self) -> None:
        parsed = urllib.parse.urlparse(self.path)
        rel = urllib.parse.unquote(parsed.path).lstrip("/")
        if rel in ("", "index.html"):
            return self._serve_index()
        target = (SITE_DIR / rel).resolve()
        try:
            target.relative_to(SITE_DIR.resolve())
        except ValueError:
            self._send(403, b"forbidden", "text/plain; charset=utf-8")
            return
        if target.is_dir():
            target = target / "index.html"
        if not target.exists():
            self._send(404, b"not found", "text/plain; charset=utf-8")
            return
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
            ctype += "; charset=utf-8"
        elif target.suffix == ".webp":
            ctype = "image/webp"
        elif target.suffix == ".woff2":
            ctype = "font/woff2"
        self._send(200, target.read_bytes(), ctype)

    def _dispatch_api(self, method: str) -> None:
        path = urllib.parse.urlparse(self.path).path
        body: Any = None
        if method in ("POST", "PUT"):
            try:
                body = self._read_json()
            except ApiError as exc:
                return self._error(exc.status, exc.code, exc.message)

        if path == "/api/state" and method == "GET":
            return self._json(200, api_state())
        if path == "/api/games" and method == "POST":
            return self._json(200, api_create(body))
        match = re.fullmatch(r"/api/games/(g\d{3,6})", path)
        if match and method == "PUT":
            return self._json(200, api_update(match.group(1), body))
        if match and method == "DELETE":
            return self._json(200, api_delete(match.group(1)))
        match = re.fullmatch(r"/api/games/(g\d{3,6})/cover/auto", path)
        if match and method == "POST":
            return self._json(200, api_cover_auto(match.group(1), body))
        match = re.fullmatch(r"/api/games/(g\d{3,6})/cover", path)
        if match and method == "POST":
            return self._json(200, api_cover_upload(match.group(1), body))
        if path == "/api/backup" and method == "POST":
            return self._json(200, api_backup())
        if path == "/api/import" and method == "POST":
            return self._json(200, api_import(body))
        if path == "/api/publish" and method == "POST":
            return self._json(200, api_publish())
        self._error(404, "not_found", "接口不存在")

    # ---- HTTP verbs ------------------------------------------------------- #

    def do_GET(self) -> None:  # noqa: N802
        path = urllib.parse.urlparse(self.path).path
        if path.startswith("/api/"):
            if not self._authorized():
                return
            return self._guard(lambda: self._dispatch_api("GET"))
        if path.startswith("/__studio__/"):
            return self._serve_ui(path[len("/__studio__/"):])
        try:
            return self._serve_static()
        except Exception:
            traceback.print_exc()
            self._send(500, b"internal error", "text/plain; charset=utf-8")

    def do_HEAD(self) -> None:  # noqa: N802
        return self.do_GET()

    def do_POST(self) -> None:  # noqa: N802
        if not self._authorized():
            return
        return self._guard(lambda: self._dispatch_api("POST"))

    def do_PUT(self) -> None:  # noqa: N802
        if not self._authorized():
            return
        return self._guard(lambda: self._dispatch_api("PUT"))

    def do_DELETE(self) -> None:  # noqa: N802
        if not self._authorized():
            return
        return self._guard(lambda: self._dispatch_api("DELETE"))

    def _guard(self, fn) -> None:
        try:
            fn()
        except ApiError as exc:
            self._error(exc.status, exc.code, exc.message)
        except store.ValidationError as exc:
            self._error(400, "validation", str(exc))
        except covers.CoverError as exc:
            self._error(400, exc.code, exc.message)
        except BrokenPipeError:
            pass
        except Exception as exc:  # unexpected: log locally, return generic message
            traceback.print_exc()
            self._error(500, "internal", f"操作失败：{str(exc)[:160]}")

    def log_message(self, fmt: str, *args: Any) -> None:
        # Keep the console focused: only log API mutations and errors.
        try:
            if "/api/" in (args[0] if args else "") or str(self.command) in ("POST", "PUT", "DELETE"):
                stamp = time.strftime("%H:%M:%S")
                sys.stdout.write(f"  [{stamp}] {self.command} {args[0] if args else ''}\n")
                sys.stdout.flush()
        except Exception:
            pass


def main() -> None:
    parser = argparse.ArgumentParser(description="Game Life Studio — 本地编辑器")
    parser.add_argument("--port", type=int, default=STUDIO_PORT)
    parser.add_argument("--no-browser", action="store_true", help="不自动打开浏览器")
    args = parser.parse_args()

    mimetypes.add_type("image/webp", ".webp")
    mimetypes.add_type("font/woff2", ".woff2")
    mimetypes.add_type("text/javascript", ".js")

    url = f"http://{STUDIO_HOST}:{args.port}/"
    try:
        server = ThreadingHTTPServer((STUDIO_HOST, args.port), StudioHandler)
    except OSError as exc:
        print(f"无法在 {STUDIO_HOST}:{args.port} 启动编辑器：{exc}")
        print("提示：编辑器可能已经在运行，直接打开上面的地址即可。")
        raise SystemExit(1)
    server.daemon_threads = True

    print("=" * 60)
    print("  Game Life Studio · 本地编辑与发布")
    print(f"  编辑器地址: {url}  (仅本机可访问)")
    print("  查看站点不需要启动本程序：双击 site/index.html 或打开线上链接")
    print("  关闭编辑器：在此窗口按 Ctrl+C 或直接关闭窗口")
    print("=" * 60)
    if not args.no_browser:
        threading.Timer(0.7, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已退出编辑器。已保存的数据仍在 data/games.json 中。")


if __name__ == "__main__":
    main()
