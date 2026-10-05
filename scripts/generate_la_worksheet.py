#!/usr/bin/env python3
"""
產生線性代數課堂學習單（A4 空白紙 + 右上角 QR 與身分資訊）。

規格（君 2026-10-05 指定）：
  * A4 直向、空白（不印任何題目/內容，學生自行書寫）。
  * 右上角：QR code（payload = PGD:<token>，QR 內不含金名/學號等 PII）
            + 姓名、學號、token 人眼碼、評量代碼、分堆。
  * 每位學生一份 → 一份 PDF 共 N 頁，直接整份列印即為 N 張個人化學習單。

token 由 scripts/papergrade_tokens.py 產生，與 papergrade-demo/app.js 逐位元等價，
所以列印出來的 QR 可以直接被 demo 掃描器 / 掃描槍登分。

資料來源：data/grades.db 的線性代數班級（class_id 由課程名稱查得）。
          本腳本唯讀 DB，絕不寫入。

用法：
  .venv/bin/python scripts/generate_la_worksheet.py \
      --date 2026-10-05 --week 5 [--room R457] [--out DIR]

輸出：
  學習單_線代130028_<YYYYMMDD>.pdf
  papergrade-manifest_<YYYYMMDD>.csv   （§12.8 欄位，可重建列印序）
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import sqlite3
import sys
from datetime import date, datetime
from pathlib import Path

import qrcode
from PIL import Image  # noqa: F401  （qrcode 的 PilImage 即 PIL.Image.Image）
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as pdfcanvas
from reportlab.lib.utils import ImageReader

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT / "scripts"))
import papergrade_tokens as pt  # noqa: E402

DB_PATH = PROJECT_ROOT / "data" / "grades.db"
DEFAULT_OUT = Path("/Users/bs10081/Documents/線性代數_1151")

COURSE_NAME = "線性代數"
COURSE_YEAR, COURSE_SEMESTER = 2026, 1

# 中文字型：Arial Unicode 為 macOS 內建、reportlab TTFont 可載入
CJK_FONT = "ArialUnicode"
CJK_FONT_PATH = "/System/Library/Fonts/Supplemental/Arial Unicode.ttf"

# 版面（spec §12.5：QR 距紙邊 ≥ margin，QR 印出固定尺寸不被縮放）
MARGIN_MM = 12.0
QR_MM = 24.0
LINE_MM = 4.6

# 分堆（對齊 demo 的 A–F 六堆 + 形狀，黑白影印可辨識）。
# ⚠️ 形狀字元必須在 Arial Unicode（PDF 內嵌字型）有 glyph：
#    ⬟(U+2B1F)/⬢(U+2B22) 缺 glyph 會印成 .notdef 方框，故改用 ★/✦。
STACKS = [
    ("A", "●"), ("B", "▲"), ("C", "■"),
    ("D", "◆"), ("E", "★"), ("F", "✦"),
]


def load_roster() -> list[tuple[str, str]]:
    db = sqlite3.connect(f"file:{DB_PATH}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    cls = db.execute(
        "select id from classes where name=? and year=? and semester=?",
        (COURSE_NAME, COURSE_YEAR, COURSE_SEMESTER),
    ).fetchone()
    if cls is None:
        raise SystemExit(f"DB 內找不到 {COURSE_NAME} {COURSE_YEAR}-{COURSE_SEMESTER}，"
                         "請先跑 scripts/import_la_roster.py --commit")
    rows = db.execute(
        "select s.student_id, s.name from students s "
        "join class_students cs on cs.student_id = s.id "
        "where cs.class_id = ? order by s.student_id",
        (cls["id"],),
    ).fetchall()
    db.close()
    if not rows:
        raise SystemExit("線性代數班級沒有學生")
    return [(r["student_id"], r["name"]) for r in rows]


def assign_stacks(n: int) -> list[tuple[str, str, int, int]]:
    """把 n 人依列印序填進 A–F 六堆，回 [(堆碼, 形狀, 堆內序, 堆大小)]。"""
    per, extra = divmod(n, len(STACKS))
    sizes = [per + (1 if i < extra else 0) for i in range(len(STACKS))]
    out: list[tuple[str, str, int, int]] = []
    idx = 0
    for (code, shape), size in zip(STACKS, sizes):
        for k in range(1, size + 1):
            out.append((code, shape, k, size))
            idx += 1
            if idx >= n:
                return out
    return out


def stack_sizes(n: int) -> list[int]:
    """A–F 六堆各自人數（前 extra 堆多 1 人），與 assign_stacks 一致。"""
    per, extra = divmod(n, len(STACKS))
    return [per + (1 if i < extra else 0) for i in range(len(STACKS))]


def make_qr_image(payload: str):
    """回傳 reportlab 可用的 ImageReader（QR EC level Q + 4 module quiet zone）。"""
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_Q,
                       box_size=10, border=4)
    qr.add_data(payload)
    qr.make(fit=True)
    pil = qr.make_image(fill_color="black", back_color="white").convert("1")
    return ImageReader(pil)


def build_pdf(out_path: Path, roster, assessment_code: str, title: str,
              date_str: str, room: str) -> list[dict]:
    pdfmetrics.registerFont(TTFont(CJK_FONT, CJK_FONT_PATH))
    width, height = A4
    c = pdfcanvas.Canvas(str(out_path), pagesize=A4)
    c.setTitle(f"學習單 {assessment_code} {date_str}")

    margin = MARGIN_MM * mm
    qr_side = QR_MM * mm
    line = LINE_MM * mm

    manifest: list[dict] = []
    stacks = assign_stacks(len(roster))

    for print_order, ((sid, name), (scode, shape, sidx, ssize)) in enumerate(
            zip(roster, stacks), start=1):
        token = pt.mint_token(assessment_code, print_order)
        payload = pt.payload(token)
        human = pt.human_code(token)

        png = make_qr_image(payload)
        c.saveState()
        c.drawImage(png, width - margin - qr_side, height - margin - qr_side,
                    width=qr_side, height=qr_side, preserveAspectRatio=True)
        c.restoreState()

        # 身分資訊：QR 正下方，左對齊 QR 左緣
        x = width - margin - qr_side
        y = height - margin - qr_side - line
        c.setFont(CJK_FONT, 11)
        c.drawString(x, y, f"{name}  {sid}")
        c.setFont(CJK_FONT, 8.5)
        c.drawString(x, y - line, f"{assessment_code}  {scode}-{sidx:02d}/{ssize:02d} {shape}")
        c.setFont("Courier-Bold", 8.5)
        c.drawString(x, y - line * 2, human)

        # 左上角：課程／日期／教室／節次（小字，不影響空白書寫區）
        c.setFont(CJK_FONT, 9)
        c.drawString(margin, height - margin, f"{COURSE_NAME}（130028）　{date_str}（一）　{room}")
        c.setFont(CJK_FONT, 8)
        c.drawString(margin, height - margin - line * 1.4, title)

        manifest.append({
            "print_order": print_order,
            "stack_code": scode,
            "stack_index": sidx,
            "student_no": sid,
            "student_name": name,
            "assessment_code": assessment_code,
            "token": token,
            "page_no": print_order,
            "source_filename": "",
            "source_file_hash": "no_source_file",
            "generation_mode": "blank_worksheet",
            "paper_instance_id": f"{assessment_code}-{print_order:03d}",
            "paper_page_id": f"{assessment_code}-{print_order:03d}-p1",
        })
        c.showPage()

    c.save()
    return manifest


def build_session(assessment_id: str, assessment_code: str, title: str,
                  d: date, room: str, roster, manifest: list[dict],
                  pdf_path: Path, stacks_sizes: list[int]) -> dict:
    """papergrade-session-v1：掃描器載入這批學習單登分所需的完整憑據。

    tokens 直接內嵌（依 print_order），掃描器不必自己 mint，
    保證「列印出來的 QR」與「掃描器接受的 token」必然一致。
    """
    shapes = {"A": "圓形", "B": "三角形", "C": "正方形",
              "D": "菱形", "E": "五邊形", "F": "六邊形"}
    return {
        "schemaVersion": "papergrade-session-v1",
        "generatedAt": datetime.now().astimezone().isoformat(),
        "assessment": {
            "id": assessment_id,
            "courseName": COURSE_NAME,
            "courseCode": "130028",
            "code": assessment_code,
            "title": title,
            "maxScore": 10,
            "generationMode": "blank_worksheet",
            "paperRequired": True,
            "lessonDate": d.isoformat(),
            "room": room,
        },
        "tokenAlphabet": pt.ALPHABET,
        "stacks": [{"code": c, "shape": s, "shapeName": shapes[c], "target": n}
                   for (c, s), n in zip(STACKS, stacks_sizes)],
        "roster": [{"studentNo": sid, "name": nm} for sid, nm in roster],
        "tokens": [row["token"] for row in manifest],
        "source": {
            "pdf_filename": pdf_path.name,
            "pdf_sha256": hashlib.sha256(pdf_path.read_bytes()).hexdigest(),
        },
    }


def write_manifest(path: Path, manifest: list[dict]) -> None:
    headers = ["print_order", "stack_code", "stack_index", "student_no", "student_name",
               "assessment_code", "token", "page_no", "source_filename",
               "source_file_hash", "generation_mode", "paper_instance_id", "paper_page_id"]
    with path.open("w", encoding="utf-8-sig", newline="") as fh:  # BOM：Excel 中文不亂碼
        w = csv.DictWriter(fh, fieldnames=headers)
        w.writeheader()
        for row in manifest:
            w.writerow(row)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", default="2026-10-05")
    ap.add_argument("--week", type=int, default=5)
    ap.add_argument("--room", default="R457")
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    args = ap.parse_args()

    d = date.fromisoformat(args.date)
    roster = load_roster()
    assessment_code = f"LA-W{args.week:02d}"
    title = f"第 {args.week} 週　學習單（13:30–16:20）"

    out_dir = Path(args.out).expanduser()
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = d.strftime("%Y%m%d")
    pdf_path = out_dir / f"學習單_線代130028_{stamp}.pdf"
    csv_path = out_dir / f"papergrade-manifest_{stamp}.csv"
    session_path = out_dir / f"papergrade-session_{stamp}.json"

    manifest = build_pdf(pdf_path, roster, assessment_code, title,
                         f"{d.year}-{d.month:02d}-{d.day:02d}", args.room)
    write_manifest(csv_path, manifest)

    assessment_id = f"LA-1151-{assessment_code}"
    session = build_session(assessment_id, assessment_code, title, d, args.room,
                            roster, manifest, pdf_path, stack_sizes(len(roster)))
    session_path.write_text(json.dumps(session, ensure_ascii=False, indent=2),
                            encoding="utf-8")

    size = pdf_path.stat().st_size
    data = pdf_path.read_bytes()
    pages = data.count(b"/Type /Page") + data.count(b"/Type/Page")
    print(f"✓ {pdf_path}")
    print(f"  {len(roster)} 頁（每人一頁）· {size/1024:.0f} KB · 偵測頁數 {pages}")
    print(f"✓ {csv_path}")
    print(f"✓ {session_path}（掃描器載入用）")
    sha = hashlib.sha256(data).hexdigest()
    print(f"  PDF SHA-256 {sha[:16]}…")
    print(f"  評量代碼 {assessment_code}｜token 範例 "
          f"{manifest[0]['token']}（{pt.human_code(manifest[0]['token'])}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
