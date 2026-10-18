ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check
  CHECK (target_type IN ('grade', 'paper', 'template', 'assessment', 'session', 'discrepancy'));

CREATE TABLE discrepancy_reports (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  paper_id text NOT NULL REFERENCES paper_instances(id) ON DELETE CASCADE,
  student_user_id text NOT NULL REFERENCES app_users(id),
  assessment_id text NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  grade_version integer NOT NULL CHECK (grade_version > 0),
  physical_score double precision NOT NULL,
  system_score double precision NOT NULL,
  note text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('open', 'resolved', 'rejected')),
  created_at timestamptz NOT NULL,
  resolved_at timestamptz,
  resolved_by text REFERENCES app_users(id),
  resolution_note text,
  CHECK (physical_score <> system_score),
  CHECK ((status = 'open' AND resolved_at IS NULL AND resolved_by IS NULL)
      OR (status <> 'open' AND resolved_at IS NOT NULL AND resolved_by IS NOT NULL))
);

CREATE UNIQUE INDEX discrepancy_reports_one_open_version_idx
  ON discrepancy_reports(paper_id, grade_version) WHERE status = 'open';
CREATE INDEX discrepancy_reports_course_status_idx
  ON discrepancy_reports(course_id, status, created_at DESC);

