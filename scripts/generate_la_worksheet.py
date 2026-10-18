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


def load_roster() -> list[tuple[str, str, str]]:
    """[(學號, 姓名, 備註)]，依學號升冪。備註（如「助教・旁聽」）不印在 PDF，
    只進 session 供掃描後顯示。"""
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
        "select s.student_id, s.name, coalesce(s.notes,'') as notes from students s "
        "join class_students cs on cs.student_id = s.id "
        "where cs.class_id = ? order by s.student_id",
        (cls["id"],),
    ).fetchall()
    db.close()
    if not rows:
        raise SystemExit("線性代數班級沒有學生")
    # Print contiguous A–F stacks; the hash assignment itself stays fixed.
    return sorted(
        [(r["student_id"], r["name"], r["notes"]) for r in rows],
        key=lambda row: (stack_index_for(row[0]), row[0]),
    )


def assign_stacks(roster) -> list[tuple[str, str, int, int]]:
    """每人依【學號】hash 決定 A–F 堆 → 整學期固定，不隨週次/名單順序/退選變動。

    回傳與 roster 同序的 [(堆碼, 形狀, 堆內序, 堆大小)]；堆內序 = 該生在
    「本週列印序中、同堆的人」裡的第幾位（僅供參考編號，學生靠符號認攤）。
    """
    sizes = stack_sizes(roster)
    out: list[tuple[str, str, int, int]] = []
    counters = [0] * len(STACKS)
    for sid, _name, _note in roster:
        i = stack_index_for(sid)
        counters[i] += 1
        code, shape = STACKS[i]
        out.append((code, shape, counters[i], sizes[i]))
    return out


def stack_index_for(student_no: str) -> int:
    """學號 → A–F（0–5）。固定 salt，整學期同一套分攤。"""
    return int(hashlib.sha256(("LA-1151-stack|" + student_no).encode()).hexdigest(), 16) % len(STACKS)


def stack_sizes(roster) -> list[int]:
    """A–F 六堆各自人數（依學號 hash 分攤，與 assign_stacks 一致）。"""
    sizes = [0] * len(STACKS)
    for sid, _name, _note in roster:
        sizes[stack_index_for(sid)] += 1
    return sizes


def make_qr_image(payload: str):
    """回傳 reportlab 可用的 ImageReader（QR EC level Q + 4 module quiet zone）。"""
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_Q,
                       box_size=10, border=4)
    qr.add_data(payload)
    qr.make(fit=True)
    pil = qr.make_image(fill_color="black", back_color="white").convert("1")
    return ImageReader(pil)


def build_pdf(out_path: Path, roster, assessment_code: str, title: str,
              date_str: str, room: str, token_format: str = "current") -> list[dict]:
    pdfmetrics.registerFont(TTFont(CJK_FONT, CJK_FONT_PATH))
    width, height = A4
    c = pdfcanvas.Canvas(str(out_path), pagesize=A4)
    c.setTitle(f"學習單 {assessment_code} {date_str}")

    margin = MARGIN_MM * mm
    qr_side = QR_MM * mm
    line = LINE_MM * mm

    manifest: list[dict] = []
    stacks = assign_stacks(roster)

    for print_order, (((sid, name, _note), (scode, shape, sidx, ssize))) in enumerate(
            zip(roster, stacks), start=1):
        # current（預設）：secrets 隨機 + Damm 檢查碼，不可從印在紙上的評量代碼推導。
        # legacy：由代碼雙射推導，只用於重印既有紙本（例補印 LA-W05），掃碼端兩代都驗。
        token = (pt.mint_random_token() if token_format == "current"
                 else pt.mint_token(assessment_code, print_order))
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
                  pdf_path: Path, stacks_sizes: list[int],
                  token_format: str = "current") -> dict:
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
        # tokenFormat/tokenAlphabet 必須跟著這批紙本實際用的那一代，
        # 掃描器靠它判別驗碼字元集；兩者不一致會讓印出來的 QR 掃不進。
        "tokenFormat": token_format,
        "tokenAlphabet": pt.CURRENT_ALPHABET if token_format == "current" else pt.ALPHABET,
        "stacks": [{"code": c, "shape": s, "shapeName": shapes[c], "target": n}
                   for (c, s), n in zip(STACKS, stacks_sizes)],
        "roster": [{"studentNo": sid, "name": nm, **({"note": nt} if nt else {})}
                   for sid, nm, nt in roster],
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


def build_stack_signs_pdf(out_path: Path, roster, assessment_code: str,
                          title: str, date_str: str, room: str) -> list[str]:
    """堆別標示：每堆一頁 A4，中間超大符號，讓學生照自己學習單上的符號找攤位。

    只產「有人」的堆（stack_sizes>0）。回傳有人的堆代碼。
    """
    pdfmetrics.registerFont(TTFont(CJK_FONT, CJK_FONT_PATH))
    width, height = A4
    c = pdfcanvas.Canvas(str(out_path), pagesize=A4)
    c.setTitle(f"堆別標示 {assessment_code} {date_str}")

    sizes = stack_sizes(roster)
    codes: list[str] = []
    for (scode, shape), size in zip(STACKS, sizes):
        if size == 0:
            continue
        codes.append(scode)
        c.saveState()
        # 頂部小字：課程（不寫週次/日期 → 這份 PDF 印一次、整學期通用）
        c.setFont(CJK_FONT, 12)
        c.drawCentredString(width / 2, height - 30 * mm,
                            f"{COURSE_NAME}（130028）　堆別標示")
        # 中央超大符號（學生學習單右上角 QR 下方那一行的符號）
        c.setFont(CJK_FONT, 300)
        c.drawCentredString(width / 2, height * 0.42, shape)
        # 符號下方：堆代碼大字（英文字母用 Helvetica-Bold，「堆」必須用 CJK 字型，
        # 否則 Helvetica 缺字形會印成 .notdef 方框）
        c.setFont("Helvetica-Bold", 96)
        letter_w = c.stringWidth(scode, "Helvetica-Bold", 96)
        c.setFont(CJK_FONT, 96)
        han_w = c.stringWidth("堆", CJK_FONT, 96)
        gap = 18
        total = letter_w + gap + han_w
        x0 = (width - total) / 2
        c.setFont("Helvetica-Bold", 96)
        c.drawString(x0, height * 0.18, scode)
        c.setFont(CJK_FONT, 96)
        c.drawString(x0 + letter_w + gap, height * 0.18, "堆")
        # 底部小字：這一堆幾人（老師用）
        c.setFont(CJK_FONT, 14)
        c.drawCentredString(width / 2, 25 * mm, f"共 {size} 人")
        c.restoreState()
        c.showPage()
    c.save()
    return codes


def build_lookup_pdf(out_path: Path, roster) -> None:
    """分組快速查詢表：單頁 A4、兩欄、依學號排序，新同學照學號秒查自己在哪堆。"""
    pdfmetrics.registerFont(TTFont(CJK_FONT, CJK_FONT_PATH))
    width, height = A4
    c = pdfcanvas.Canvas(str(out_path), pagesize=A4)
    c.setTitle("學習單分類快速查詢表 線性代數")

    margin = 15 * mm
    # 標題
    c.setFont(CJK_FONT, 18)
    c.drawCentredString(width / 2, height - 28 * mm, f"{COURSE_NAME}（130028）學習單分類快速查詢表")
    c.setFont(CJK_FONT, 10.5)
    c.drawCentredString(width / 2, height - 37 * mm,
                         "請依學號查找，符號及ABC堆名與學習單右上角一致")

    entries = sorted(((sid, name, note, STACKS[stack_index_for(sid)]) for sid, name, note in roster))
    per_col = (len(entries) + 1) // 2
    col_x = [margin, width / 2 + 4 * mm]      # 左欄 15mm、右欄 109mm（A4=210mm）
    col_w = 84 * mm                            # 每欄內容寬度：左欄 15→99、右欄 109→193
    top_y = height - 50 * mm
    bottom_limit = 26 * mm                      # 表末行至少離紙底 26mm（腳註＋印表機安全邊界）
    # 動態行距：名單變多時自動收緊，絕不超出頁面（48 人→9.1mm、46 人→9.5mm…上限 10.6mm）
    pitch = min(10.6 * mm, (top_y - bottom_limit) / max(per_col - 1, 1))

    # 備註（如「助教・旁聽」）用 ※ 標記＋底部腳註，避免長字串壓到符號欄
    footnotes = []
    c.setFont(CJK_FONT, 11.5)
    for i, (sid, name, note, (scode, shape)) in enumerate(entries):
        col = 0 if i < per_col else 1
        row = i if i < per_col else i - per_col
        x = col_x[col]
        y = top_y - row * pitch
        disp = name + ("※" if note else "")
        if note:
            footnotes.append(f"{name}（{sid}）：{note}")
        c.drawString(x, y, sid)
        c.drawString(x + 27 * mm, y, disp)
        # 符號＋堆碼：對齊「本欄」右緣（x+col_w）。
        # ⚠️ 不可用固定絕對位置——兩欄起點不同，會跨欄貼到鄰欄名字上或超出頁面。
        c.setFont(CJK_FONT, 15)
        c.drawRightString(x + col_w, y - 1, f"{shape} {scode}")
        c.setFont(CJK_FONT, 11.5)

    if footnotes:
        c.setFont(CJK_FONT, 9.5)
        c.drawString(margin, 20 * mm, "※ " + "；".join(footnotes))

    c.save()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--date", default="2026-10-05")
    ap.add_argument("--week", type=int, default=5)
    ap.add_argument("--room", default="R457")
    ap.add_argument("--out", default=str(DEFAULT_OUT))
    ap.add_argument("--token-format", choices=["current", "legacy"], default="current",
                    help="current（預設，11 字元隨機，不可推導）；legacy（7 字元，由代碼推導，"
                         "僅用於重印既有紙本以對齊已收回的 token）")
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
    signs_path = out_dir / "堆別標示_線代130028.pdf"  # 整學期固定（符號綁定學號），每週重產內容相同
    lookup_path = out_dir / "分組快速查詢表_線代130028.pdf"  # 同上，單頁

    manifest = build_pdf(pdf_path, roster, assessment_code, title,
                         f"{d.year}-{d.month:02d}-{d.day:02d}", args.room, args.token_format)
    write_manifest(csv_path, manifest)
    sign_codes = build_stack_signs_pdf(signs_path, roster, assessment_code,
                                       title, f"{d.year}-{d.month:02d}-{d.day:02d}",
                                       args.room)
    build_lookup_pdf(lookup_path, roster)

    assessment_id = f"LA-1151-{assessment_code}"
    session = build_session(assessment_id, assessment_code, title, d, args.room,
                            roster, manifest, pdf_path, stack_sizes(roster), args.token_format)
    session_path.write_text(json.dumps(session, ensure_ascii=False, indent=2),
                            encoding="utf-8")

    size = pdf_path.stat().st_size
    data = pdf_path.read_bytes()
    pages = data.count(b"/Type /Page") + data.count(b"/Type/Page")
    print(f"✓ {pdf_path}")
    print(f"  {len(roster)} 頁（每人一頁）· {size/1024:.0f} KB · 偵測頁數 {pages}")
    print(f"✓ {csv_path}")
    print(f"✓ {session_path}（掃描器載入用）")
    print(f"✓ {signs_path}（堆別標示，{len(sign_codes)} 頁：{'、'.join(sign_codes)}；整學期固定）")
    print(f"✓ {lookup_path}（分組快速查詢表，單頁；整學期固定）")
    sha = hashlib.sha256(data).hexdigest()
    print(f"  PDF SHA-256 {sha[:16]}…")
    print(f"  評量代碼 {assessment_code}｜token 格式 {args.token_format}｜token 範例 "
          f"{manifest[0]['token']}（{pt.human_code(manifest[0]['token'])}）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
