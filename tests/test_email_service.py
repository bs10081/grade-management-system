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

    assert "第一部分成績明細" in body_with
    assert "・HW1：9 / 10" in body_with
    assert "【期中考】100 / 120" in body_with
    assert "・HW1：未繳交" in body_without
    assert "【期中考】缺考" in body_without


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
