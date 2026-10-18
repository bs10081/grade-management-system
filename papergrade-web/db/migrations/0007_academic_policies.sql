ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check
  CHECK (target_type IN ('grade', 'paper', 'template', 'assessment', 'session', 'discrepancy', 'course', 'attendance'));

ALTER TABLE assessments
  ADD COLUMN lesson_date date,
  ADD COLUMN makeup_for_assessment_id text REFERENCES assessments(id),
  ADD COLUMN score_policy text,
  ADD COLUMN assessment_date date,
  ADD COLUMN results_state text NOT NULL DEFAULT 'draft',
  ADD COLUMN results_published_at timestamptz,
  ADD COLUMN results_published_by text REFERENCES app_users(id),
  ADD COLUMN publication_version integer NOT NULL DEFAULT 1 CHECK (publication_version > 0),
  ADD CONSTRAINT assessments_makeup_policy_check CHECK (
    (makeup_for_assessment_id IS NULL AND score_policy IS NULL)
    OR
    (makeup_for_assessment_id IS NOT NULL
      AND score_policy IN ('replace', 'max', 'latest')
      AND assessment_date IS NOT NULL)
  ),
  ADD CONSTRAINT assessments_results_state_check
    CHECK (results_state IN ('draft', 'published')),
  ADD CONSTRAINT assessments_publication_metadata_check CHECK (
    (results_state = 'draft' AND results_published_at IS NULL AND results_published_by IS NULL)
    OR
    (results_state = 'published' AND results_published_at IS NOT NULL AND results_published_by IS NOT NULL)
  );

CREATE UNIQUE INDEX assessments_primary_exam_idx
  ON assessments(course_id, category)
  WHERE category IN ('midterm', 'final', 'workshop') AND makeup_for_assessment_id IS NULL;
CREATE INDEX assessments_makeup_idx ON assessments(makeup_for_assessment_id, assessment_date);

ALTER TABLE grades DROP CONSTRAINT IF EXISTS grades_status_check;
ALTER TABLE grades DROP CONSTRAINT IF EXISTS grades_check;
ALTER TABLE grades ADD CONSTRAINT grades_status_check
  CHECK (status IN ('normal', 'late', 'missing', 'absent', 'excused', 'void'));
ALTER TABLE grades ADD CONSTRAINT grades_score_status_check CHECK (
  (status IN ('normal', 'late') AND score IS NOT NULL)
  OR
  (status IN ('missing', 'absent', 'excused', 'void') AND score IS NULL)
);

CREATE TABLE attendance_records (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  student_user_id text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  attendance_date date NOT NULL,
  record_type text NOT NULL CHECK (record_type IN ('absent', 'late', 'leave')),
  note text NOT NULL DEFAULT '',
  recorded_by text NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL,
  UNIQUE (course_id, student_user_id, attendance_date, record_type)
);

CREATE INDEX attendance_course_student_date_idx
  ON attendance_records(course_id, student_user_id, attendance_date);
