-- Migration 003: 新增班級層級的期中/期末滿分設定
-- 建立時間: 2026-05-04

ALTER TABLE classes
ADD COLUMN midterm_max_score REAL NOT NULL DEFAULT 100
CHECK(midterm_max_score > 0);

ALTER TABLE classes
ADD COLUMN final_max_score REAL NOT NULL DEFAULT 100
CHECK(final_max_score > 0);

UPDATE classes
SET midterm_max_score = COALESCE(
    (
        SELECT e.max_score
        FROM exams e
        WHERE e.class_id = classes.id AND e.exam_type = 'midterm'
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT 1
    ),
    midterm_max_score
);

UPDATE classes
SET final_max_score = COALESCE(
    (
        SELECT e.max_score
        FROM exams e
        WHERE e.class_id = classes.id AND e.exam_type = 'final'
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT 1
    ),
    final_max_score
);
