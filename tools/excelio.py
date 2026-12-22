# -*- coding: utf-8 -*-
"""Excel is the backup format. The editor's primary store is data/games.json."""

from __future__ import annotations

import re
from datetime import date, datetime
from pathlib import Path
from typing import Any

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from .config import BACKUPS_DIR
from .store import ValidationError, normalize_fields

BACKUP_NAME = "Game Life 备份.xlsx"
SHEET_TITLE = "游戏记录"
HEADERS = ["ID", "名称", "英文名", "日期", "游玩时长(h)", "评分", "游玩天数", "平台", "版本/附加信息", "个人短评", "类型"]


def default_backup_path() -> Path:
    BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
    return BACKUPS_DIR / BACKUP_NAME


def export_backup(data: dict[str, Any], path: Path | str | None = None) -> Path:
    dest = Path(path) if path else default_backup_path()
    dest.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook()
    ws = wb.active
    ws.title = SHEET_TITLE
    ws.append(HEADERS)
    header_fill = PatternFill("solid", fgColor="1B1B22")
    header_font = Font(color="F0C97A", bold=True, size=11)
    for col, _ in enumerate(HEADERS, start=1):
        cell = ws.cell(row=1, column=col)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")
    ws.row_dimensions[1].height = 24
    ws.freeze_panes = "C2"
    ws.auto_filter.ref = f"A1:{get_column_letter(len(HEADERS))}1"

    for game in sorted(data.get("games", []), key=lambda g: (g.get("date") or "", g.get("id") or "")):
        ws.append([
            game.get("id") or "",
            game.get("name_cn") or "",
            game.get("name_en") or "",
            game.get("date") or "",
            game.get("playtime_hours"),
            game.get("rating"),
            game.get("days") or "",
            game.get("platform") or "",
            game.get("extra_info") or "",
            game.get("notes") or "",
            "、".join(game.get("genres") or []),
        ])
    widths = [9, 28, 30, 12, 12, 8, 10, 15, 24, 48, 16]
    for i, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = width
    ws.column_dimensions["A"].hidden = True
    for row in ws.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(vertical="top", wrap_text=cell.column in (9, 10))
        row[9].alignment = Alignment(vertical="top", wrap_text=True)

    tmp = dest.with_suffix(".xlsx.tmp")
    wb.save(tmp)
    tmp.replace(dest)
    return dest


def _parse_date(value: Any) -> str:
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, date):
        return value.strftime("%Y-%m-%d")
    text = str(value or "").strip()
    text = text.replace("/", "-").replace(".", "-")
    match = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", text)
    if not match:
        raise ValidationError(f"无法识别日期：{value!r}（应为 YYYY-MM-DD）")
    return f"{int(match.group(1)):04d}-{int(match.group(2)):02d}-{int(match.group(3)):02d}"


def _parse_number(value: Any) -> Any:
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return value
    text = str(value).strip().lower().replace("h", "").replace("小时", "")
    text = re.sub(r"[~～约]", "", text)
    try:
        return float(text)
    except ValueError:
        return None


def read_backup(path: Path | str) -> list[dict[str, Any]]:
    """Parse a workbook exported by export_backup(). Returns normalized games (without covers)."""
    wb = load_workbook(path, data_only=True, read_only=True)
    ws = wb[SHEET_TITLE] if SHEET_TITLE in wb.sheetnames else wb.worksheets[0]
    rows = ws.iter_rows(values_only=True)
    header = [str(c or "").strip() for c in next(rows)]
    if "名称" not in header or "日期" not in header:
        raise ValidationError("这不是 Game Life 备份文件：缺少「名称」或「日期」列")

    def col(*names: str) -> int | None:
        for name in names:
            if name in header:
                return header.index(name)
        return None

    idx = {
        "id": col("ID"),
        "name_cn": col("名称"),
        "name_en": col("英文名"),
        "date": col("日期"),
        "playtime_hours": col("游玩时长(h)", "游玩时长"),
        "rating": col("评分"),
        "days": col("游玩天数", "天数"),
        "platform": col("平台"),
        "extra_info": col("版本/附加信息", "版本信息", "附加信息"),
        "notes": col("个人短评", "备注", "短评"),
        "genres": col("类型"),
    }

    def cell(row: tuple[Any, ...], key: str) -> Any:
        i = idx.get(key)
        return row[i] if i is not None and i < len(row) else None

    games: list[dict[str, Any]] = []
    for line_no, row in enumerate(rows, start=2):
        name = str(cell(row, "name_cn") or "").strip()
        if not name:
            continue
        try:
            payload = {
                "name_cn": name,
                "name_en": cell(row, "name_en"),
                "date": _parse_date(cell(row, "date")),
                "playtime_hours": _parse_number(cell(row, "playtime_hours")),
                "rating": _parse_number(cell(row, "rating")),
                "days": cell(row, "days"),
                "platform": cell(row, "platform"),
                "genres": str(cell(row, "genres") or "").replace(",", "、").replace("/", "、"),
                "notes": cell(row, "notes"),
                "extra_info": cell(row, "extra_info"),
            }
            fields = normalize_fields(payload)
        except ValidationError as exc:
            raise ValidationError(f"第 {line_no} 行「{name}」：{exc}")
        gid = str(cell(row, "id") or "").strip()
        fields["id"] = gid if re.fullmatch(r"g\d{3,6}", gid) else None
        games.append(fields)
    return games
