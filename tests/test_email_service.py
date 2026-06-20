"""
成績通知信服務測試

涵蓋：設定管理、信箱推導、信件組裝、寄送記錄（含 legacy CSV 整合）、
SMTP 寄送（mock）成功/失敗/續傳路徑。
"""
import csv
import smtplib
from unittest.mock import MagicMock, patch

import pytest

from grade_tui.database.connection import DatabaseConnection
from grade_tui.services.email_service import EmailService, SETTING_DEFAULTS
from grade_tui.services.grade import GradeService


@pytest.fixture
def db(tmp_path):
    """測試用資料庫（一班兩位學生）"""
    db = DatabaseConnection(tmp_path / "test_email.db")
    db.initialize_schema()

    db.execute(
        "INSERT INTO users (username, display_name, role) VALUES ('t', 't', 'teacher')"
    )
    db.execute(
        "INSERT INTO classes (name, year, semester, created_by) VALUES ('管理學', 2026, 2, 1)"
    )
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES ('113213001', '甲生', '資管系')"
    )
    db.execute(
        "INSERT INTO students (student_id, name, department) VALUES ('113213002', '乙生', '資管系')"
    )
    db.execute("INSERT INTO class_students (class_id, student_id) VALUES (1, 1)")
    db.execute("INSERT INTO class_students (class_id, student_id) VALUES (1, 2)")

    yield db
    db.close()


@pytest.fixture
def email_service(db):
    service = EmailService(db)
    service.SEND_INTERVAL_SECONDS = 0  # 測試不等待
    return service


@pytest.fixture
def mock_smtp(monkeypatch):
    """攔截 SMTP_SSL，回傳可檢查的 mock instance"""
    instance = MagicMock()
    smtp_cls = MagicMock()
    smtp_cls.return_value.__enter__ = MagicMock(return_value=instance)
    smtp_cls.return_value.__exit__ = MagicMock(return_value=False)
    monkeypatch.setattr(
        "grade_tui.services.email_service.smtplib.SMTP_SSL", smtp_cls
    )
    return instance


# ========== 設定 ==========

def test_get_settings_returns_defaults(email_service):
    settings = email_service.get_settings()
    assert settings == SETTING_DEFAULTS


def test_set_setting_upsert_and_read_back(email_service):
    email_service.set_setting("email_domain", "example.edu.tw")
    email_service.set_setting("email_prefix", "u")
    email_service.set_setting("email_domain", "mail.example.edu.tw")  # 再次更新

    settings = email_service.get_settings()
    assert settings["email_domain"] == "mail.example.edu.tw"
    assert settings["email_prefix"] == "u"
    assert settings["email_smtp_host"] == "smtp.ncnu.edu.tw"  # 未改的維持預設


def test_set_setting_rejects_unknown_key_and_bad_port(email_service):
    with pytest.raises(ValueError, match="Unknown email setting"):
        email_service.set_setting("email_password", "x")
    with pytest.raises(ValueError, match="連接埠"):
        email_service.set_setting("email_smtp_port", "abc")
    with pytest.raises(ValueError, match="連接埠"):
        email_service.set_setting("email_smtp_port", "70000")


def test_student_email_applies_prefix_and_domain(email_service):
    assert email_service.student_email("113213001") == "s113213001@ncnu.edu.tw"

    email_service.set_setting("email_prefix", "stu")
    email_service.set_setting("email_domain", "example.edu.tw")
    assert email_service.student_email("113213001") == "stu113213001@example.edu.tw"


# ========== 信件組裝 ==========

def test_render_email_body_with_missing_items(email_service, db):
    """缺交作業顯示「未繳交」、缺考顯示「缺考」"""
    grade_service = GradeService(db)
    assignment = grade_service.create_assignment(1, "HW1", 10.0)
    grade_service.record_assignment_score(assignment.id, 1, 9.0, 1)
    midterm = grade_service.create_exam(1, "期中考", "midterm", 120.0)
    grade_service.record_exam_score(midterm.id, 1, 100.0, 1)

    class_info, reports = email_service.collect_grade_report(1)
    body_with = email_service.render_email_body(class_info, reports[0])
    body_without = email_service.render_email_body(class_info, reports[1])

    assert "成績明細" in body_with
    assert "・HW1：9 / 10" in body_with
    assert "【期中考】100 / 120" in body_with
    assert "・HW1：未繳交" in body_without
    assert "【期中考】缺考" in body_without


def test_render_email_body_six_categories(email_service, db):
    """信件分出【學習單】【作業成績】兩段，並列出期中/期末/AI Workshop 三考試"""
    grade_service = GradeService(db)

    hw = grade_service.create_assignment(1, "閱讀心得", 100.0)
    grade_service.record_assignment_score(hw.id, 1, 88.0, 1)
    ws = grade_service.create_assignment(1, "學習單一", 10.0)
    db.execute("UPDATE assignments SET category='worksheet' WHERE id=?", (ws.id,))
    grade_service.record_assignment_score(ws.id, 1, 9.0, 1)

    midterm = grade_service.create_exam(1, "期中考", "midterm", 120.0)
    grade_service.record_exam_score(midterm.id, 1, 79.0, 1)
    final = grade_service.create_exam(1, "期末考", "final", 134.0)  # 學生 1 缺考
    workshop = grade_service.create_exam(1, "AI Workshop", "workshop", 100.0)
    grade_service.record_exam_score(workshop.id, 1, 66.0, 1)

    class_info, reports = email_service.collect_grade_report(1)
    body = email_service.render_email_body(class_info, reports[0])

    assert "【學習單】" in body and "・學習單一：9 / 10" in body
    assert "【作業成績】" in body and "・閱讀心得：88 / 100" in body
    assert "【期中考】79 / 120" in body
    assert "【期末考】缺考" in body          # 班上有期末考但學生缺考
    assert "【AI Workshop】66 / 100" in body


def test_render_email_body_reply_deadline(email_service, db):
    """設定 email_reply_deadline 後 footer 顯示該日期；未設定則沿用「一週內」措辭"""
    grade_service = GradeService(db)
    midterm = grade_service.create_exam(1, "期中考", "midterm", 100.0)
    grade_service.record_exam_score(midterm.id, 1, 80.0, 1)

    class_info, reports = email_service.collect_grade_report(1)

    # 未設定 → 舊措辭
    body_default = email_service.render_email_body(class_info, reports[0])
    assert "請於收到此信一週內回信與助教聯繫。" in body_default

    # 設定後 → 顯示日期、不再出現「一週內」
    email_service.set_setting("email_reply_deadline", "2026-06-21")
    deadline = email_service.get_settings()["email_reply_deadline"]
    body = email_service.render_email_body(class_info, reports[0], deadline)
    assert "請於 2026-06-21 前回信與助教聯繫。" in body
    assert "一週內" not in body


def test_write_previews_uses_reply_deadline(email_service, tmp_path):
    """預覽檔套用 email_reply_deadline 設定"""
    email_service.set_setting("email_reply_deadline", "2026-06-21")
    preview_dir, _ = email_service.write_previews(1, tmp_path / "p")
    text = (preview_dir / "113213001_甲生.txt").read_text(encoding="utf-8")
    assert "請於 2026-06-21 前回信與助教聯繫。" in text


def test_write_previews_creates_files(email_service, tmp_path):
    preview_dir, count = email_service.write_previews(1, tmp_path / "previews")
    assert count == 2
    files = sorted(preview_dir.glob("*.txt"))
    assert len(files) == 2
    assert files[0].name == "113213001_甲生.txt"
    assert "To: s113213001@ncnu.edu.tw" in files[0].read_text(encoding="utf-8")


# ========== 寄送 ==========

def test_send_emails_success_logs_to_db(email_service, mock_smtp):
    result = email_service.send_emails(1, "ta@ncnu.edu.tw", "pw", progress=None)

    assert result == {"success": 2, "fail": 0, "skipped": 0}
    mock_smtp.login.assert_called_once_with("ta@ncnu.edu.tw", "pw")
    assert mock_smtp.send_message.call_count == 2

    log = email_service.get_send_log(1)
    assert len(log) == 2
    assert all(entry["status"] == "sent" for entry in log)


def test_send_emails_skips_already_sent(email_service, mock_smtp):
    """續傳：DB 已有 sent 記錄的學生自動跳過"""
    email_service.log_send(1, "113213001", "s113213001@ncnu.edu.tw", "sent")

    result = email_service.send_emails(1, "ta@ncnu.edu.tw", "pw", progress=None)

    assert result == {"success": 1, "fail": 0, "skipped": 1}
    assert mock_smtp.send_message.call_count == 1


def test_send_emails_unions_legacy_csv(email_service, mock_smtp, tmp_path):
    """legacy CSV 中的 sent 記錄也要跳過（升級防重寄）"""
    legacy = tmp_path / "sent_log.csv"
    with open(legacy, "w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["timestamp", "student_id", "email", "status", "detail"])
        writer.writerow(["2026-06-12T22:00:00", "113213001", "x@x", "sent", ""])
        writer.writerow(["2026-06-12T22:00:01", "113213002", "y@y", "failed", "err"])

    result = email_service.send_emails(
        1, "ta@ncnu.edu.tw", "pw", legacy_csv=legacy, progress=None
    )

    # 甲生在 CSV 中 sent → 跳過；乙生 failed → 仍要寄
    assert result == {"success": 1, "fail": 0, "skipped": 1}


def test_send_emails_failure_logged_with_detail(email_service, mock_smtp):
    mock_smtp.send_message.side_effect = smtplib.SMTPException("mailbox full")

    result = email_service.send_emails(1, "ta@ncnu.edu.tw", "pw", progress=None)

    assert result == {"success": 0, "fail": 2, "skipped": 0}
    log = email_service.get_send_log(1)
    assert all(entry["status"] == "failed" for entry in log)
    assert "mailbox full" in log[0]["detail"]


def test_send_emails_override_recipient_no_log(email_service, mock_smtp):
    """測試模式：全部寄到指定信箱、預設 3 封上限、不寫寄送記錄"""
    result = email_service.send_emails(
        1, "ta@ncnu.edu.tw", "pw",
        override_recipient="me@ncnu.edu.tw", progress=None
    )

    assert result["success"] == 2  # 班上只有 2 人，未達預設上限 3
    assert email_service.get_send_log(1) == []

    sent_msg = mock_smtp.send_message.call_args[0][0]
    assert sent_msg["To"] == "me@ncnu.edu.tw"


def test_get_send_log_order_and_limit(email_service):
    for i in range(5):
        email_service.log_send(1, f"11321300{i}", f"s{i}@x", "sent")
    email_service.log_send(2, "999999999", "other@x", "sent")  # 其他班級

    log = email_service.get_send_log(1, limit=3)
    assert len(log) == 3
    assert log[0]["student_id"] == "113213004"  # 最新在前
    assert all(entry["student_id"] != "999999999" for entry in log)


# ========== 版本化寄送 ==========

def test_resolve_send_version_new_and_resume(email_service):
    """最新版本寄完→開新版本；未寄完→沿用補寄（班上 2 人）"""
    assert email_service.resolve_send_version(1, 2) == (1, True)   # 尚無寄送

    email_service.log_send(1, "113213001", "a@x", "sent", version=1)
    assert email_service.resolve_send_version(1, 2) == (1, False)  # V1 只寄 1 人

    email_service.log_send(1, "113213002", "b@x", "sent", version=1)
    assert email_service.resolve_send_version(1, 2) == (2, True)   # V1 完成→V2


def test_load_sent_ids_scoped_to_version(email_service):
    """已寄清單只看指定版本"""
    email_service.log_send(1, "113213001", "a@x", "sent", version=1)
    assert email_service.load_sent_ids(1, 1) == {"113213001"}
    assert email_service.load_sent_ids(1, 2) == set()  # V2 尚未寄


def test_send_emails_new_version_resends_everyone(email_service, mock_smtp):
    """核心修復：同版本去重、跨版本可重寄；每次寄送都有版本記錄"""
    r1 = email_service.send_emails(1, "ta@x", "pw", version=1, progress=None)
    assert r1 == {"success": 2, "fail": 0, "skipped": 0}

    # 同版本再寄 → 全跳過
    r1b = email_service.send_emails(1, "ta@x", "pw", version=1, progress=None)
    assert r1b["success"] == 0 and r1b["skipped"] == 2

    # 新版本 V2 → 兩人都重新寄出
    r2 = email_service.send_emails(1, "ta@x", "pw", version=2, progress=None)
    assert r2 == {"success": 2, "fail": 0, "skipped": 0}

    # email_log 同時保有 V1、V2 記錄供審查
    versions = {entry["version"] for entry in email_service.get_send_log(1)}
    assert versions == {1, 2}


def test_get_smtp_credentials_from_env(monkeypatch):
    monkeypatch.setenv("NCNU_SMTP_USER", "env@ncnu.edu.tw")
    monkeypatch.setenv("NCNU_SMTP_PASS", "secret")
    user, password = EmailService.get_smtp_credentials()
    assert (user, password) == ("env@ncnu.edu.tw", "secret")


def test_get_smtp_credentials_interactive(monkeypatch):
    monkeypatch.delenv("NCNU_SMTP_USER", raising=False)
    monkeypatch.delenv("NCNU_SMTP_PASS", raising=False)
    monkeypatch.setattr("builtins.input", lambda _: "")  # 留空 → 用預設帳號
    monkeypatch.setattr(
        "grade_tui.services.email_service.getpass.getpass", lambda _: "typed-pw"
    )
    user, password = EmailService.get_smtp_credentials(default_user="ta@ncnu.edu.tw")
    assert (user, password) == ("ta@ncnu.edu.tw", "typed-pw")
