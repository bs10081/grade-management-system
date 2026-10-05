#!/usr/bin/env python3
"""Create a deterministic, read-only PaperGrade import plan from legacy SQLite."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sqlite3
import sys
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any


REQUIRED_TABLES = {
    "users", "classes", "students", "class_students", "groups", "group_members",
    "assignments", "assignment_scores", "exams", "exam_scores", "grade_weights",
    "attendance_records", "daily_interactions", "audit_log",
}
CATEGORIES = ("interaction", "worksheet", "assignment", "midterm", "final", "workshop")
TAIPEI = timezone(timedelta(hours=8))


def canonical_json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def iso_timestamp(value: Any, fallback: str) -> str:
    if value in (None, ""):
        return fallback
    raw = str(value).strip().replace(" ", "T")
    try:
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=TAIPEI)
        return parsed.isoformat()
    except ValueError:
        return fallback


def parse_json(value: Any) -> Any:
    if value in (None, ""):
        return None
    try:
        return json.loads(str(value))
    except json.JSONDecodeError:
        return {"legacyRaw": str(value)}


def rows(connection: sqlite3.Connection, statement: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
    return [dict(row) for row in connection.execute(statement, params).fetchall()]


def count(connection: sqlite3.Connection, table: str) -> int:
    return int(connection.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0])


def legacy_id(namespace: str, kind: str, source_id: Any) -> str:
    return f"legacy-{namespace}-{kind}-{source_id}"


def course_for_audit(
    connection: sqlite3.Connection,
    table_name: str,
    record_id: int,
    only_class_id: int | None,
) -> int | None:
    direct = {
        "classes": ("classes", "id"),
        "assignments": ("assignments", "id"),
        "exams": ("exams", "id"),
        "grade_weights": ("grade_weights", "id"),
        "daily_interactions": ("daily_interactions", "id"),
        "attendance_records": ("attendance_records", "id"),
        "groups": ("groups", "id"),
    }
    if table_name in direct:
        table, key = direct[table_name]
        column = "id" if table == "classes" else "class_id"
        result = connection.execute(
            f'SELECT {column} FROM "{table}" WHERE {key} = ?', (record_id,),
        ).fetchone()
        return int(result[0]) if result else only_class_id
    statements = {
        "assignment_scores": "SELECT a.class_id FROM assignment_scores s JOIN assignments a ON a.id=s.assignment_id WHERE s.id=?",
        "exam_scores": "SELECT e.class_id FROM exam_scores s JOIN exams e ON e.id=s.exam_id WHERE s.id=?",
        "group_members": "SELECT g.class_id FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.id=?",
        "class_students": "SELECT class_id FROM class_students WHERE id=?",
        # email_log 自帶 class_id；students 是跨課程共用表，走選課關聯判定，
        # 才不會在多班 DB 下把別門課的學生建立紀錄灌進目標班。
        "email_log": "SELECT class_id FROM email_log WHERE id=?",
        "students": "SELECT class_id FROM class_students WHERE student_id=? LIMIT 1",
    }
    if table_name in statements:
        result = connection.execute(statements[table_name], (record_id,)).fetchone()
        return int(result[0]) if result else only_class_id
    return only_class_id


def source_category_scores(
    connection: sqlite3.Connection,
    class_id: int,
    student_id: int,
) -> dict[str, float | None]:
    has_interaction = connection.execute(
        "SELECT 1 FROM daily_interactions WHERE class_id=? LIMIT 1", (class_id,),
    ).fetchone() is not None
    interaction = None
    if has_interaction:
        interaction = float(connection.execute(
            "SELECT COALESCE(SUM(score),0) FROM daily_interactions WHERE class_id=? AND student_id=?",
            (class_id, student_id),
        ).fetchone()[0])

    category_scores: dict[str, float | None] = {"interaction": interaction}
    for category in ("worksheet", "assignment"):
        items = rows(connection, """
            SELECT a.id, a.max_score, a.weight, a.lesson_date,
                   s.score,
                   EXISTS(
                     SELECT 1 FROM attendance_records ar
                     WHERE ar.class_id=a.class_id AND ar.student_id=?
                       AND ar.record_type='leave' AND a.lesson_date IS NOT NULL
                       AND ar.date=a.lesson_date
                   ) AS bypassed
            FROM assignments a
            LEFT JOIN assignment_scores s ON s.assignment_id=a.id AND s.student_id=?
            WHERE a.class_id=? AND a.category=? ORDER BY a.id
        """, (student_id, student_id, class_id, category))
        active = [item for item in items if not item["bypassed"]]
        denominator = sum(float(item["weight"]) for item in active)
        category_scores[category] = (
            sum(((float(item["score"]) if item["score"] is not None else 0.0)
                 / float(item["max_score"]) * 100.0) * float(item["weight"]) for item in active)
            / denominator if denominator > 0 else None
        )
    for category in ("midterm", "final", "workshop"):
        exams = rows(connection,
            "SELECT id,max_score FROM exams WHERE class_id=? AND exam_type=? ORDER BY id",
            (class_id, category))
        if not exams:
            category_scores[category] = None
            continue
        exam = exams[-1]
        result = connection.execute(
            "SELECT score FROM exam_scores WHERE exam_id=? AND student_id=?",
            (exam["id"], student_id),
        ).fetchone()
        category_scores[category] = (
            float(result[0]) / float(exam["max_score"]) * 100.0 if result else 0.0
        )
    return category_scores


def weighted_total(scores: dict[str, float | None], weights: dict[str, float]) -> float | None:
    numerator = 0.0
    denominator = 0.0
    for category in CATEGORIES:
        score = scores.get(category)
        if score is None:
            continue
        weight = float(weights.get(category, 0.0))
        numerator += score * weight
        denominator += weight
    return numerator / denominator if denominator > 0 else None


def target_category_scores(state: dict[str, Any], course_id: str, student_user_id: str) -> dict[str, float | None]:
    assessments = [item for item in state["assessments"] if item["courseId"] == course_id]
    grades = {(item["assessmentId"], item["studentUserId"]): item for item in state["grades"]}
    attendance = state["attendanceRecords"]
    interactions = [item for item in state["interactionRecords"] if item["courseId"] == course_id]
    scores: dict[str, float | None] = {
        "interaction": (
            sum(float(item["score"]) for item in interactions if item["studentUserId"] == student_user_id)
            if interactions else None
        )
    }
    for category in ("worksheet", "assignment"):
        category_items = [item for item in assessments if item["category"] == category]
        active = []
        for item in category_items:
            bypassed = item.get("lessonDate") and any(
                record["studentUserId"] == student_user_id
                and record["date"] == item["lessonDate"]
                and record["recordType"] == "leave"
                for record in attendance
            )
            if not bypassed:
                active.append(item)
        denominator = sum(float(item["weight"]) for item in active)
        scores[category] = (
            sum(((float(grades.get((item["id"], student_user_id), {}).get("score") or 0.0)
                 / float(item["maxScore"])) * 100.0) * float(item["weight"]) for item in active)
            / denominator if denominator > 0 else None
        )
    for category in ("midterm", "final", "workshop"):
        category_items = [item for item in assessments if item["category"] == category]
        if not category_items:
            scores[category] = None
            continue
        item = category_items[-1]
        grade = grades.get((item["id"], student_user_id))
        scores[category] = float(grade["score"]) / float(item["maxScore"]) * 100.0 if grade else 0.0
    return scores


def build_plan(source: Path, only_class: int | None = None) -> tuple[dict[str, Any], dict[str, Any]]:
    """only_class：只匯出該班級的資料（DB 可同時存在多門課，如管理學＋線性代數）。
    未指定＝沿用舊行為（整條 DB 全匯）。namespace 取自整條 DB 的 sha256，
    不受過濾影響，因此 legacy_id 在兩種模式下保持一致。"""
    source_hash = file_sha256(source)
    namespace = source_hash[:12]
    generated_at = datetime.fromtimestamp(source.stat().st_mtime, tz=timezone.utc).isoformat()
    connection = sqlite3.connect(f"file:{source.resolve()}?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA query_only=ON")
    connection.execute("PRAGMA foreign_keys=ON")

    table_names = {row[0] for row in connection.execute(
        "SELECT name FROM sqlite_master WHERE type='table'"
    )}
    missing_tables = sorted(REQUIRED_TABLES - table_names)
    if missing_tables:
        raise ValueError(f"缺少必要舊表：{', '.join(missing_tables)}")

    source_counts = {table: count(connection, table) for table in sorted(REQUIRED_TABLES)}
    errors: list[str] = []
    warnings: list[str] = []
    classes = rows(connection, "SELECT * FROM classes ORDER BY id")
    staff = rows(connection, "SELECT * FROM users ORDER BY id")
    if only_class is not None:
        classes = [item for item in classes if int(item["id"]) == only_class]
        if not classes:
            raise ValueError(f"classes 內沒有 id={only_class} 的班級")
        enrollments = rows(
            connection, "SELECT * FROM class_students WHERE class_id=? ORDER BY id", (only_class,),
        )
        students = rows(
            connection,
            "SELECT s.* FROM students s JOIN class_students cs ON cs.student_id=s.id "
            "WHERE cs.class_id=? ORDER BY s.id", (only_class,),
        )
        assignments = rows(connection, "SELECT * FROM assignments WHERE class_id=? ORDER BY id", (only_class,))
        assignment_scores = rows(
            connection,
            "SELECT s.* FROM assignment_scores s JOIN assignments a ON a.id=s.assignment_id "
            "WHERE a.class_id=? ORDER BY s.id", (only_class,),
        )
        exams = rows(connection, "SELECT * FROM exams WHERE class_id=? ORDER BY id", (only_class,))
        exam_scores = rows(
            connection,
            "SELECT s.* FROM exam_scores s JOIN exams e ON e.id=s.exam_id "
            "WHERE e.class_id=? ORDER BY s.id", (only_class,),
        )
        weights = rows(
            connection, "SELECT * FROM grade_weights WHERE class_id=? ORDER BY category,id", (only_class,),
        )
        attendance = rows(connection, "SELECT * FROM attendance_records WHERE class_id=? ORDER BY id", (only_class,))
        interactions = rows(connection, "SELECT * FROM daily_interactions WHERE class_id=? ORDER BY id", (only_class,))
        source_groups = rows(connection, "SELECT * FROM groups WHERE class_id=? ORDER BY id", (only_class,))
        source_group_members = rows(
            connection,
            "SELECT m.* FROM group_members m JOIN groups g ON g.id=m.group_id "
            "WHERE g.class_id=? ORDER BY m.id", (only_class,),
        )
    else:
        students = rows(connection, "SELECT * FROM students ORDER BY id")
        enrollments = rows(connection, "SELECT * FROM class_students ORDER BY id")
        assignments = rows(connection, "SELECT * FROM assignments ORDER BY id")
        assignment_scores = rows(connection, "SELECT * FROM assignment_scores ORDER BY id")
        exams = rows(connection, "SELECT * FROM exams ORDER BY id")
        exam_scores = rows(connection, "SELECT * FROM exam_scores ORDER BY id")
        weights = rows(connection, "SELECT * FROM grade_weights ORDER BY class_id,category,id")
        attendance = rows(connection, "SELECT * FROM attendance_records ORDER BY id")
        interactions = rows(connection, "SELECT * FROM daily_interactions ORDER BY id")
        source_groups = rows(connection, "SELECT * FROM groups ORDER BY id")
        source_group_members = rows(connection, "SELECT * FROM group_members ORDER BY id")

    for student in students:
        if not re.fullmatch(r"\d{9}", str(student["student_id"])):
            errors.append(f"students.id={student['id']} 的學號不是 9 位數字")
    duplicates = connection.execute("""
      SELECT class_id,exam_type,COUNT(*) AS n FROM exams
      GROUP BY class_id,exam_type HAVING COUNT(*) > 1
    """).fetchall()
    for duplicate in duplicates:
        errors.append(f"class={duplicate[0]} exam_type={duplicate[1]} 有 {duplicate[2]} 個主考，違反新系統唯一性")
    orphans = {
        "assignment_scores": connection.execute("""
          SELECT COUNT(*) FROM assignment_scores s LEFT JOIN assignments a ON a.id=s.assignment_id
          LEFT JOIN students st ON st.id=s.student_id WHERE a.id IS NULL OR st.id IS NULL
        """).fetchone()[0],
        "exam_scores": connection.execute("""
          SELECT COUNT(*) FROM exam_scores s LEFT JOIN exams e ON e.id=s.exam_id
          LEFT JOIN students st ON st.id=s.student_id WHERE e.id IS NULL OR st.id IS NULL
        """).fetchone()[0],
        "group_members": connection.execute("""
          SELECT COUNT(*) FROM group_members m LEFT JOIN groups g ON g.id=m.group_id
          LEFT JOIN class_students cs ON cs.class_id=g.class_id AND cs.student_id=m.student_id
          WHERE g.id IS NULL OR cs.id IS NULL
        """).fetchone()[0],
    }
    for table, total in orphans.items():
        if total:
            errors.append(f"{table} 有 {total} 筆 orphan row")
    above_max = connection.execute("""
      SELECT COUNT(*) FROM assignment_scores s JOIN assignments a ON a.id=s.assignment_id
      WHERE s.score > a.max_score
    """).fetchone()[0] + connection.execute("""
      SELECT COUNT(*) FROM exam_scores s JOIN exams e ON e.id=s.exam_id
      WHERE s.score > e.max_score
    """).fetchone()[0]
    if above_max:
        warnings.append(f"有 {above_max} 筆原始分數高於評量滿分；照原值保留")

    staff_ids = {item["id"]: legacy_id(namespace, "user", item["id"]) for item in staff}
    student_ids = {item["id"]: legacy_id(namespace, "student", item["id"]) for item in students}
    course_ids = {item["id"]: legacy_id(namespace, "class", item["id"]) for item in classes}
    assignment_ids = {item["id"]: legacy_id(namespace, "assignment", item["id"]) for item in assignments}
    exam_ids = {item["id"]: legacy_id(namespace, "exam", item["id"]) for item in exams}
    group_ids = {item["id"]: legacy_id(namespace, "group", item["id"]) for item in source_groups}
    class_by_id = {item["id"]: item for item in classes}
    assignment_by_id = {item["id"]: item for item in assignments}
    exam_by_id = {item["id"]: item for item in exams}

    state: dict[str, Any] = {
        "users": [], "courses": [], "assessments": [], "papers": [], "grades": [],
        "templates": [], "auditEvents": [], "scanEvents": [], "discrepancyReports": [],
        "gradeChangeRequests": [], "attendanceRecords": [], "interactionRecords": [],
        "categoryWeights": [], "exportSnapshots": [], "groups": [], "groupMembers": [],
        "idempotency": [],
    }
    state["users"].extend({
        "id": staff_ids[item["id"]], "displayName": item["display_name"], "role": item["role"],
    } for item in staff)
    state["users"].extend({
        "id": student_ids[item["id"]], "displayName": item["name"], "role": "student",
        "studentId": str(item["student_id"]),
    } for item in students)

    enrolled_by_class: dict[int, list[int]] = defaultdict(list)
    for item in enrollments:
        enrolled_by_class[item["class_id"]].append(item["student_id"])
    for item in classes:
        creator = staff_ids[item["created_by"]]
        member_ids = [student_ids[sid] for sid in sorted(enrolled_by_class[item["id"]])]
        member_ids.extend(staff_ids[row["id"]] for row in staff)
        member_ids = list(dict.fromkeys(member_ids))
        state["courses"].append({
            "id": course_ids[item["id"]], "name": item["name"],
            "term": f"{item['year']}-{item['semester']}", "timezone": "Asia/Taipei",
            "memberIds": member_ids,
            "gradeLockOnSave": False, "gradeChangeApprovalThreshold": None,
            "isLocked": bool(item["is_locked"]),
            **({"lockedAt": iso_timestamp(item["locked_at"], generated_at),
                "lockedBy": staff_ids.get(item["locked_by"], creator)} if item["is_locked"] else {}),
            "policyVersion": 1,
        })

    for item in weights:
        if item["category"] not in CATEGORIES:
            errors.append(f"grade_weights.id={item['id']} 類別不支援：{item['category']}")
            continue
        state["categoryWeights"].append({
            "id": legacy_id(namespace, "weight", item["id"]),
            "courseId": course_ids[item["class_id"]], "category": item["category"],
            "weight": float(item["weight"]), "version": 1,
            "updatedBy": staff_ids[class_by_id[item["class_id"]]["created_by"]],
            "updatedAt": iso_timestamp(item["updated_at"], generated_at),
        })

    for item in assignments:
        creator = staff_ids[class_by_id[item["class_id"]]["created_by"]]
        created_at = iso_timestamp(item["created_at"], generated_at)
        assessment = {
            "id": assignment_ids[item["id"]], "courseId": course_ids[item["class_id"]],
            "title": item["name"], "category": item["category"],
            "maxScore": float(item["max_score"]), "weight": float(item["weight"]),
            "riskThreshold": float(item["max_score"]) * 0.6,
            "resultsState": "published", "resultsPublishedAt": created_at,
            "resultsPublishedBy": creator, "publicationVersion": 1,
        }
        if item["lesson_date"]:
            assessment["lessonDate"] = item["lesson_date"]
        state["assessments"].append(assessment)
    for item in exams:
        creator = staff_ids[class_by_id[item["class_id"]]["created_by"]]
        created_at = iso_timestamp(item["created_at"], generated_at)
        assessment = {
            "id": exam_ids[item["id"]], "courseId": course_ids[item["class_id"]],
            "title": item["name"], "category": item["exam_type"],
            "maxScore": float(item["max_score"]), "weight": 1.0,
            "riskThreshold": min(60.0, float(item["max_score"])),
            "resultsState": "published", "resultsPublishedAt": created_at,
            "resultsPublishedBy": creator, "publicationVersion": 1,
        }
        if item["exam_date"]:
            assessment["assessmentDate"] = item["exam_date"]
        state["assessments"].append(assessment)

    for item in assignment_scores:
        assessment = assignment_by_id[item["assignment_id"]]
        fallback_actor = class_by_id[assessment["class_id"]]["created_by"]
        state["grades"].append({
            "id": legacy_id(namespace, "assignment-score", item["id"]),
            "studentUserId": student_ids[item["student_id"]],
            "assessmentId": assignment_ids[item["assignment_id"]],
            "score": float(item["score"]), "status": "normal", "version": 1,
            "updatedAt": iso_timestamp(item["updated_at"], generated_at),
            "updatedBy": staff_ids.get(item["recorded_by"], staff_ids[fallback_actor]),
            "locked": False,
        })
    for item in exam_scores:
        assessment = exam_by_id[item["exam_id"]]
        fallback_actor = class_by_id[assessment["class_id"]]["created_by"]
        state["grades"].append({
            "id": legacy_id(namespace, "exam-score", item["id"]),
            "studentUserId": student_ids[item["student_id"]],
            "assessmentId": exam_ids[item["exam_id"]],
            "score": float(item["score"]), "status": "normal", "version": 1,
            "updatedAt": iso_timestamp(item["updated_at"], generated_at),
            "updatedBy": staff_ids.get(item["recorded_by"], staff_ids[fallback_actor]),
            "locked": False,
        })
    for item in attendance:
        state["attendanceRecords"].append({
            "id": legacy_id(namespace, "attendance", item["id"]),
            "courseId": course_ids[item["class_id"]], "studentUserId": student_ids[item["student_id"]],
            "date": item["date"], "recordType": item["record_type"], "note": item["note"] or "",
            "recordedBy": staff_ids[item["recorded_by"]],
            "createdAt": iso_timestamp(item["created_at"], generated_at),
        })
    for item in interactions:
        state["interactionRecords"].append({
            "id": legacy_id(namespace, "interaction", item["id"]),
            "courseId": course_ids[item["class_id"]], "studentUserId": student_ids[item["student_id"]],
            "date": item["date"], "score": float(item["score"]), "note": item["note"] or "",
            "recordedBy": staff_ids[item["recorded_by"]],
            "createdAt": iso_timestamp(item["created_at"], generated_at),
        })
    for item in source_groups:
        state["groups"].append({
            "id": group_ids[item["id"]], "courseId": course_ids[item["class_id"]],
            "name": item["name"], "description": item["description"] or "",
            "createdAt": iso_timestamp(item["created_at"], generated_at),
        })
    for item in source_group_members:
        state["groupMembers"].append({
            "id": legacy_id(namespace, "group-member", item["id"]),
            "groupId": group_ids[item["group_id"]], "studentUserId": student_ids[item["student_id"]],
            "isAdjusted": bool(item["is_adjusted"]),
            "joinedAt": iso_timestamp(item["joined_at"], generated_at),
        })

    only_class_id = classes[0]["id"] if len(classes) == 1 else None
    # 無法判定班級的 audit（如指向已刪除 record 的 DELETE）：
    # plan 只含單一班級時歸給該班（沿用舊行為）；多班全匯時不猜，跳過。
    for item in rows(connection, "SELECT * FROM audit_log ORDER BY changed_at,id"):
        class_id = course_for_audit(connection, item["table_name"], item["record_id"], only_class_id)
        if class_id not in course_ids or item["changed_by"] not in staff_ids:
            warnings.append(f"audit_log.id={item['id']} 無法判定課程或操作者，未匯入")
            continue
        state["auditEvents"].append({
            "id": legacy_id(namespace, "audit", item["id"]), "courseId": course_ids[class_id],
            "actorId": staff_ids[item["changed_by"]],
            "actorName": next(row["display_name"] for row in staff if row["id"] == item["changed_by"]),
            "action": f"legacy.{item['table_name']}.{str(item['action']).lower()}",
            "targetType": "migration", "targetId": f"{item['table_name']}:{item['record_id']}",
            "oldValue": parse_json(item["old_value"]), "newValue": parse_json(item["new_value"]),
            "note": item["note"] or "", "createdAt": iso_timestamp(item["changed_at"], generated_at),
        })

    weight_by_class: dict[int, dict[str, float]] = defaultdict(dict)
    for item in weights:
        weight_by_class[item["class_id"]][item["category"]] = float(item["weight"])
    target_weight_by_course: dict[str, dict[str, float]] = defaultdict(dict)
    for item in state["categoryWeights"]:
        target_weight_by_course[item["courseId"]][item["category"]] = item["weight"]

    student_totals = []
    mismatches = []
    for enrollment in enrollments:
        class_id = enrollment["class_id"]
        student_id = enrollment["student_id"]
        course_id = course_ids[class_id]
        student_user_id = student_ids[student_id]
        source_categories = source_category_scores(connection, class_id, student_id)
        target_categories = target_category_scores(state, course_id, student_user_id)
        source_total = weighted_total(source_categories, weight_by_class[class_id])
        target_total = weighted_total(target_categories, target_weight_by_course[course_id])
        category_delta = {
            category: None if source_categories[category] is None and target_categories[category] is None
            else abs(float(source_categories[category] or 0) - float(target_categories[category] or 0))
            for category in CATEGORIES
        }
        delta = None if source_total is None and target_total is None else abs(float(source_total or 0) - float(target_total or 0))
        record = {
            "courseId": course_id, "studentUserId": student_user_id,
            "legacyClassId": class_id, "legacyStudentId": student_id,
            "studentId": next(item["student_id"] for item in students if item["id"] == student_id),
            "sourceTotal": None if source_total is None else round(source_total, 8),
            "targetTotal": None if target_total is None else round(target_total, 8),
            "delta": None if delta is None else round(delta, 10),
            "sourceCategories": {key: None if value is None else round(value, 8) for key, value in source_categories.items()},
            "targetCategories": {key: None if value is None else round(value, 8) for key, value in target_categories.items()},
        }
        student_totals.append(record)
        if (delta is not None and delta > 1e-8) or any(value is not None and value > 1e-8 for value in category_delta.values()):
            mismatches.append(record)

    configured_categories = {(item["class_id"], item["category"]) for item in weights}
    for class_item in classes:
        present = {item["category"] for item in assignments if item["class_id"] == class_item["id"]}
        present.update(item["exam_type"] for item in exams if item["class_id"] == class_item["id"])
        if any(item["class_id"] == class_item["id"] for item in interactions):
            present.add("interaction")
        zero_weight = sorted(category for category in present if (class_item["id"], category) not in configured_categories)
        if zero_weight:
            warnings.append(
                f"class={class_item['id']} 的 {', '.join(zero_weight)} 有資料但未設定類別權重；依舊版語意以 0 保留"
            )

    expected_papers = sum(
        len(enrolled_by_class[class_item["id"]])
        * sum(1 for assessment in state["assessments"] if assessment["courseId"] == course_ids[class_item["id"]])
        for class_item in classes
    )
    target_counts = {
        "users": len(state["users"]), "courses": len(state["courses"]),
        "courseMemberships": sum(len(item["memberIds"]) for item in state["courses"]),
        "groups": len(state["groups"]), "groupMembers": len(state["groupMembers"]),
        "assessments": len(state["assessments"]), "grades": len(state["grades"]),
        "categoryWeights": len(state["categoryWeights"]),
        "attendanceRecords": len(state["attendanceRecords"]),
        "interactionRecords": len(state["interactionRecords"]),
        "auditEvents": len(state["auditEvents"]) + len(state["courses"]),
        "papers": expected_papers,
    }
    report = {
        "sourceSha256": source_hash, "namespace": namespace,
        "sourceCounts": source_counts, "expectedTargetCounts": target_counts,
        "reconciliation": {
            "studentCount": len(student_totals), "tolerance": 1e-8,
            "mismatchCount": len(mismatches), "allTotalsMatch": len(mismatches) == 0,
            "studentTotals": student_totals,
        },
        "errors": errors, "warnings": warnings,
    }
    payload = {
        "schemaVersion": "papergrade-legacy-plan-v1", "generatedAt": generated_at,
        "source": {"filename": source.name, "sha256": source_hash, "namespace": namespace},
        "sourceCounts": source_counts, "state": state, "expectedTargetCounts": target_counts,
        "reconciliation": report["reconciliation"], "errors": errors, "warnings": warnings,
    }
    canonical_payload = canonical_json(payload)
    plan = {
        "schemaVersion": "papergrade-legacy-envelope-v1",
        "planChecksum": hashlib.sha256(canonical_payload.encode("utf-8")).hexdigest(),
        "payload": canonical_payload,
    }
    connection.close()
    return plan, report


def main() -> int:
    parser = argparse.ArgumentParser(description="Export a verified PaperGrade plan from legacy SQLite")
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--strict", action="store_true", help="fail when validation or reconciliation fails")
    parser.add_argument("--class", dest="only_class", type=int, default=None,
                        help="只匯出該 class_id 的班級（DB 內有多門課時必要；未指定＝整條 DB 全匯）")
    args = parser.parse_args()
    source = args.source.resolve()
    if not source.is_file():
        print(json.dumps({"ok": False, "error": f"找不到來源 DB：{source}"}, ensure_ascii=False))
        return 2
    try:
        plan, report = build_plan(source, args.only_class)
    except (sqlite3.Error, ValueError, KeyError) as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
        return 2
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.report.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(plan, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    success = not report["errors"] and report["reconciliation"]["allTotalsMatch"]
    print(json.dumps({
        "ok": success, "mode": "dry-run", "sourceSha256": report["sourceSha256"],
        "planChecksum": plan["planChecksum"], "sourceCounts": report["sourceCounts"],
        "expectedTargetCounts": report["expectedTargetCounts"],
        "reconciliationMismatchCount": report["reconciliation"]["mismatchCount"],
        "errors": report["errors"], "warnings": report["warnings"],
        "plan": str(args.output), "report": str(args.report),
    }, ensure_ascii=False))
    return 0 if success or not args.strict else 1


if __name__ == "__main__":
    sys.exit(main())
