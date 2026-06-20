"""
成績通知信服務

整理每位學生的各項原始成績、組裝信件，透過 SMTP 寄送到學校信箱
（{prefix}{學號}@{domain}）。SMTP 主機、信箱規則等設定存於 settings 表；
密碼不儲存，由呼叫端於寄送時提供。
"""
import csv
import getpass
import os
import smtplib
import ssl
import time
from email.message import EmailMessage
from email.utils import formataddr
from pathlib import Path
from typing import Callable, Optional

from ..database.connection import DatabaseConnection, get_db
from .grade import GradeService
from .student import StudentService

# 設定預設值（settings 表沒有值時採用）
SETTING_DEFAULTS = {
    "email_smtp_host": "smtp.ncnu.edu.tw",
    "email_smtp_port": "465",
    "email_domain": "ncnu.edu.tw",
    "email_prefix": "s",
    "email_smtp_user": "",
    "email_reply_deadline": "",
}

SETTING_DESCRIPTIONS = {
    "email_smtp_host": "SMTP 伺服器位址",
    "email_smtp_port": "SMTP 連接埠（SSL）",
    "email_domain": "學生信箱網域",
    "email_prefix": "學生信箱學號前綴",
    "email_smtp_user": "SMTP 寄件帳號（完整 email）",
    "email_reply_deadline": "回信截止日期（顯示於信件結尾，如 2026-06-21）",
}


class EmailService:
    """成績通知信服務"""

    SEND_INTERVAL_SECONDS = 2.0  # 逐封間隔，避免被郵件伺服器限流（測試可設 0）

    def __init__(self, db: Optional[DatabaseConnection] = None):
        self.db = db or get_db()
        self.grade_service = GradeService(self.db)
        self.student_service = StudentService(self.db)

    # ========== 設定 ==========

    def get_settings(self) -> dict[str, str]:
        """取得郵件設定（DB 值與預設值合併）。"""
        settings = dict(SETTING_DEFAULTS)
        placeholders = ",".join("?" * len(SETTING_DEFAULTS))
        rows = self.db.fetchall(
            f"SELECT key, value FROM settings WHERE key IN ({placeholders})",
            tuple(SETTING_DEFAULTS)
        )
        for row in rows:
            if row["value"]:
                settings[row["key"]] = row["value"]
        return settings

    def set_setting(self, key: str, value: str) -> None:
        """更新單一郵件設定（settings 表 upsert）。"""
        if key not in SETTING_DEFAULTS:
            raise ValueError(f"Unknown email setting: {key}")

        value = str(value).strip()
        if key == "email_smtp_port":
            if not value.isdigit() or not 1 <= int(value) <= 65535:
                raise ValueError(f"連接埠必須是 1-65535 的整數，收到：{value}")

        self.db.execute(
            """
            INSERT INTO settings (key, value, description, updated_at)
            VALUES (?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
                value = excluded.value,
                description = excluded.description,
                updated_at = CURRENT_TIMESTAMP
            """,
            (key, value, SETTING_DESCRIPTIONS[key])
        )

    def student_email(self, student_id: str) -> str:
        """由學號推導學生信箱：{prefix}{學號}@{domain}。"""
        settings = self.get_settings()
        return f"{settings['email_prefix']}{student_id}@{settings['email_domain']}"

    @staticmethod
    def get_smtp_credentials(default_user: str = "") -> tuple[str, str]:
        """取得 SMTP 帳密（環境變數優先，否則互動輸入；密碼不回顯）。"""
        user = os.environ.get("NCNU_SMTP_USER", "").strip()
        if not user:
            prompt = (
                f"SMTP 寄件帳號 [{default_user}]: " if default_user
                else "SMTP 寄件帳號（完整 email）: "
            )
            user = input(prompt).strip() or default_user
        password = os.environ.get("NCNU_SMTP_PASS") or getpass.getpass(
            "SMTP 密碼（不會顯示、不會儲存）: "
        )
        if not user or not password:
            raise ValueError("帳號與密碼皆不可為空")
        return user, password

    # ========== 信件組裝 ==========

    def collect_grade_report(self, class_id: int) -> tuple[dict, list[dict]]:
        """整理班級資訊與每位學生的成績明細。"""
        class_row = self.db.fetchone(
            "SELECT * FROM classes WHERE id = ?", (class_id,)
        )
        if not class_row:
            raise ValueError(f"Class {class_id} does not exist")
        class_info = {
            "name": class_row["name"],
            "year": class_row["year"],
            "semester": class_row["semester"],
        }

        assignments = self.grade_service.get_class_assignments(class_id)
        assignment_items = [a for a in assignments if a.category == "assignment"]
        worksheet_items = [a for a in assignments if a.category == "worksheet"]

        # 班上實際存在的考試（依序：期中、期末、AI Workshop）
        exam_defs = []
        for exam_type, label in (
            ("midterm", "期中考"),
            ("final", "期末考"),
            ("workshop", "AI Workshop"),
        ):
            exam = self.grade_service.get_latest_exam(class_id, exam_type)
            if exam:
                exam_defs.append((exam_type, label, exam.max_score))

        reports = []
        for student in self.student_service.get_class_students(class_id):
            assignment_scores = self.grade_service.get_student_assignment_scores(
                class_id, student.id
            )
            exams = []
            for exam_type, label, max_score in exam_defs:
                result = self.grade_service.get_student_exam_result(
                    class_id, student.id, exam_type
                )
                exams.append(
                    (label, result.score if result else None, max_score)
                )
            reports.append({
                "student": student,
                "email": self.student_email(student.student_id),
                "interaction_total": self.grade_service.get_student_interaction_score(
                    class_id, student.id
                ),
                "worksheets": [
                    (a.name, assignment_scores.get(a.name), a.max_score)
                    for a in worksheet_items
                ],
                "assignments": [
                    (a.name, assignment_scores.get(a.name), a.max_score)
                    for a in assignment_items
                ],
                "exams": exams,
            })
        return class_info, reports

    @staticmethod
    def render_email_body(class_info: dict, report: dict, reply_deadline: str = "") -> str:
        """產生單一學生的信件內文（純文字、原始成績不換算）。

        reply_deadline 為回信截止日（來自 email_reply_deadline 設定）；留空則沿用
        「收到此信一週內」的舊措辭。
        """
        student = report["student"]
        lines = [
            f"{student.name} 同學您好：",
            "",
            f"以下是您目前在「{class_info['name']}」"
            f"（{class_info['year']} 學年第 {class_info['semester']} 學期）的成績明細，",
            "皆為原始分數，請核對是否相符。",
            "",
            "─" * 36,
            f"學號：{student.student_id}",
            f"姓名：{student.name}",
            "─" * 36,
            "",
            f"【課堂互動】次數：{report['interaction_total']:g}",
        ]

        def _item_section(title, items):
            section = ["", title]
            for name, score, max_score in items:
                score_text = (
                    f"{score:g} / {max_score:g}" if score is not None else "未繳交"
                )
                section.append(f"  ・{name}：{score_text}")
            return section

        if report["worksheets"]:
            lines += _item_section("【學習單】", report["worksheets"])
        if report["assignments"]:
            lines += _item_section("【作業成績】", report["assignments"])

        if report["exams"]:
            lines.append("")
            for label, score, max_score in report["exams"]:
                score_text = (
                    f"{score:g} / {max_score:g}" if score is not None else "缺考"
                )
                lines.append(f"【{label}】{score_text}")

        deadline_line = (
            f"若對以上成績有疑問，請於 {reply_deadline} 前回信與助教聯繫。"
            if reply_deadline
            else "若對以上成績有疑問，請於收到此信一週內回信與助教聯繫。"
        )
        lines += [
            "",
            "─" * 36,
            deadline_line,
            "此信件由系統自動寄送。",
        ]
        return "\n".join(lines)

    def build_message(
        self,
        class_info: dict,
        report: dict,
        sender_addr: str,
        override_recipient: Optional[str] = None,
        reply_deadline: str = ""
    ) -> EmailMessage:
        """組裝單封信件。"""
        student = report["student"]
        msg = EmailMessage()
        msg["Subject"] = f"「{class_info['name']}」成績明細通知 - {student.name}"
        msg["From"] = formataddr((f"{class_info['name']}課程助教", sender_addr))
        msg["To"] = override_recipient or report["email"]
        msg.set_content(self.render_email_body(class_info, report, reply_deadline))
        return msg

    # ========== 寄送記錄 ==========

    def load_sent_ids(
        self,
        class_id: int,
        version: int,
        legacy_csv: Optional[Path] = None
    ) -> set[str]:
        """取得「指定版本」已成功寄送的學號集合（同版本去重；V1 併入 legacy CSV）。"""
        rows = self.db.fetchall(
            "SELECT DISTINCT student_id FROM email_log "
            "WHERE class_id = ? AND version = ? AND status = 'sent'",
            (class_id, version)
        )
        sent = {row["student_id"] for row in rows}

        # 舊版 CSV 記錄屬於最初批次（版本 1），僅在寄送 V1 時併入避免重寄
        if version == 1 and legacy_csv and legacy_csv.exists():
            with open(legacy_csv, newline="", encoding="utf-8") as f:
                sent |= {
                    row["student_id"]
                    for row in csv.DictReader(f)
                    if row.get("status") == "sent"
                }
        return sent

    def get_latest_version(self, class_id: int) -> int:
        """取得班級最新的寄送版本（尚無任何寄送則為 0）。"""
        row = self.db.fetchone(
            "SELECT MAX(version) AS v FROM email_log WHERE class_id = ?",
            (class_id,)
        )
        return int(row["v"]) if row and row["v"] is not None else 0

    def resolve_send_version(
        self, class_id: int, total_students: int
    ) -> tuple[int, bool]:
        """決定本次寄送版本與是否為新版本。

        最新版本已全數寄送（或尚無任何寄送）→ 新版本 (latest+1, True)；
        最新版本仍有未寄送/失敗 → 沿用該版本補寄 (latest, False)。
        """
        latest = self.get_latest_version(class_id)
        if latest == 0:
            return 1, True
        sent = self.db.fetchone(
            "SELECT COUNT(DISTINCT student_id) AS n FROM email_log "
            "WHERE class_id = ? AND version = ? AND status = 'sent'",
            (class_id, latest)
        )["n"]
        if sent >= total_students:
            return latest + 1, True
        return latest, False

    def log_send(
        self,
        class_id: int,
        student_id: str,
        email: str,
        status: str,
        detail: str = "",
        version: int = 1
    ) -> None:
        """寫入一筆寄送記錄（含版本）。"""
        self.db.execute(
            """
            INSERT INTO email_log (class_id, student_id, email, status, detail, version)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (class_id, student_id, email, status, detail, version)
        )

    def get_send_log(self, class_id: int, limit: int = 50) -> list[dict]:
        """查詢班級的寄送記錄（最新在前）。"""
        rows = self.db.fetchall(
            """
            SELECT student_id, email, status, detail, version, created_at
            FROM email_log
            WHERE class_id = ?
            ORDER BY created_at DESC, id DESC
            LIMIT ?
            """,
            (class_id, min(limit, 500))
        )
        return [dict(row) for row in rows]

    # ========== 寄送 ==========

    def write_previews(self, class_id: int, preview_dir: Path) -> tuple[Path, int]:
        """產生每封信的純文字預覽檔（不寄送）。"""
        class_info, reports = self.collect_grade_report(class_id)
        reply_deadline = self.get_settings()["email_reply_deadline"]
        preview_dir.mkdir(parents=True, exist_ok=True)

        for report in reports:
            student = report["student"]
            subject = (
                f"「{class_info['name']}」成績明細通知 - {student.name}"
            )
            content = (
                f"To: {report['email']}\n"
                f"Subject: {subject}\n"
                f"{'=' * 50}\n"
                f"{self.render_email_body(class_info, report, reply_deadline)}\n"
            )
            preview_path = preview_dir / f"{student.student_id}_{student.name}.txt"
            preview_path.write_text(content, encoding="utf-8")

        return preview_dir, len(reports)

    def send_emails(
        self,
        class_id: int,
        sender: str,
        password: str,
        *,
        version: int = 1,
        override_recipient: Optional[str] = None,
        limit: Optional[int] = None,
        skip_already_sent: bool = True,
        legacy_csv: Optional[Path] = None,
        progress: Optional[Callable[[str], None]] = print,
    ) -> dict:
        """
        寄送成績通知信。

        Args:
            class_id: 班級 ID
            sender: SMTP 寄件帳號
            password: SMTP 密碼（不儲存）
            version: 寄送版本（V1/V2/...）；去重與記錄都以此版本為界
            override_recipient: 測試模式——全部寄到此信箱、不寫寄送記錄
            limit: 限制封數（測試模式未指定時預設 3）
            skip_already_sent: 跳過「同版本」已成功寄送的學生（僅正式模式）
            legacy_csv: 舊版 CSV 寄送記錄路徑（僅 V1 與 DB 記錄聯集判斷已寄送）
            progress: 進度訊息 callback（預設 print，可傳 None 靜音）

        Returns:
            {"success": int, "fail": int, "skipped": int}
        """
        notify = progress or (lambda _msg: None)
        settings = self.get_settings()
        class_info, reports = self.collect_grade_report(class_id)

        skipped = 0
        if override_recipient:
            reports = reports[:limit if limit is not None else 3]
        else:
            if skip_already_sent:
                already_sent = self.load_sent_ids(class_id, version, legacy_csv)
                before = len(reports)
                reports = [
                    r for r in reports
                    if r["student"].student_id not in already_sent
                ]
                skipped = before - len(reports)
            if limit is not None:
                reports = reports[:limit]

        success = fail = 0
        context = ssl.create_default_context()
        with smtplib.SMTP_SSL(
            settings["email_smtp_host"],
            int(settings["email_smtp_port"]),
            context=context,
        ) as smtp:
            smtp.login(sender, password)
            for i, report in enumerate(reports, 1):
                student = report["student"]
                recipient = override_recipient or report["email"]
                try:
                    msg = self.build_message(
                        class_info, report, sender, override_recipient,
                        settings["email_reply_deadline"],
                    )
                    smtp.send_message(msg)
                    success += 1
                    notify(
                        f"  [{i}/{len(reports)}] ✓ "
                        f"{student.student_id} {student.name} → {recipient}"
                    )
                    if not override_recipient:
                        self.log_send(
                            class_id, student.student_id, recipient, "sent",
                            version=version,
                        )
                except smtplib.SMTPException as e:
                    fail += 1
                    notify(
                        f"  [{i}/{len(reports)}] ✗ "
                        f"{student.student_id} {student.name}: {e}"
                    )
                    if not override_recipient:
                        self.log_send(
                            class_id, student.student_id, recipient,
                            "failed", str(e), version=version,
                        )
                if i < len(reports):
                    time.sleep(self.SEND_INTERVAL_SECONDS)

        return {"success": success, "fail": fail, "skipped": skipped}
