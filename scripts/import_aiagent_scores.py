"""一次性匯入「AI Agent Engineer Workshop」作業成績。

透過 GradeService 走與 TUI 相同的驗證 / upsert 路徑，並補上 audit_log。
空白成績（未評分）依使用者指示略過，不寫入。
"""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from grade_tui.database.connection import get_db, close_db
from grade_tui.services.grade import GradeService
from grade_tui.services.audit_service import AuditService

CLASS_ID = 1
ASSIGNMENT_ID = 10
RECORDED_BY = 1  # 單人 CLI 固定使用者

# (學號, 分數) — 空白者已排除
SCORES = [
    ("111213060", 85), ("112213011", 76), ("112213071", 72), ("112453006", 70),
    ("113108048", 91), ("113213002", 86), ("113213005", 87), ("113213006", 93),
    ("113213009", 91), ("113213010", 0),  ("113213011", 72), ("113213012", 88),
    ("113213013", 88), ("113213014", 93), ("113213018", 90), ("113213019", 90),
    ("113213021", 77), ("113213022", 86), ("113213023", 86), ("113213027", 88),
    ("113213028", 91), ("113213029", 91), ("113213033", 88), ("113213035", 93),
    ("113213036", 95), ("113213037", 95), ("113213041", 85), ("113213044", 87),
    ("113213045", 87), ("113213053", 88), ("113213055", 93), ("113213057", 95),
    ("113213058", 90), ("113213061", 85), ("113213062", 86), ("113213063", 86),
    ("113213064", 87), ("113213065", 87), ("113213066", 93), ("113213067", 93),
    ("113213068", 91), ("113213069", 91), ("113213071", 72), ("113213074", 93),
    ("113213075", 95), ("113213078", 90), ("113213081", 85), ("113328021", 88),
]


def main():
    db = get_db(Path(__file__).resolve().parent.parent / "data" / "grades.db")
    grade = GradeService(db)
    audit = AuditService(db)

    asn = db.fetchone("SELECT name, max_score FROM assignments WHERE id = ?", (ASSIGNMENT_ID,))
    print(f"作業: {asn['name']} (滿分 {asn['max_score']:g})")
    print(f"待登記 {len(SCORES)} 筆\n")

    ok = 0
    for student_no, score in SCORES:
        row = db.fetchone("SELECT id, name FROM students WHERE student_id = ?", (student_no,))
        if not row:
            print(f"✗ 找不到學號 {student_no}，跳過")
            continue
        student_pk, name = row["id"], row["name"]
        try:
            grade.record_assignment_score(
                assignment_id=ASSIGNMENT_ID,
                student_id=student_pk,
                score=float(score),
                recorded_by=RECORDED_BY,
            )
            audit.log(
                RECORDED_BY, "INSERT", "assignment_scores", ASSIGNMENT_ID,
                note=f"{name} {asn['name']} {score}/{asn['max_score']:g}",
            )
            ok += 1
            print(f"✓ {student_no} {name}: {score}")
        except Exception as e:
            print(f"✗ {student_no} {name}: 登記失敗 - {e}")

    print(f"\n完成：成功 {ok} / {len(SCORES)} 筆")
    close_db()


if __name__ == "__main__":
    main()
