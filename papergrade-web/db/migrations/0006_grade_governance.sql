ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check
  CHECK (target_type IN ('grade', 'paper', 'template', 'assessment', 'session', 'discrepancy', 'course'));

ALTER TABLE courses
  ADD COLUMN grade_lock_on_save boolean NOT NULL DEFAULT false,
  ADD COLUMN grade_change_approval_threshold double precision,
  ADD COLUMN is_locked boolean NOT NULL DEFAULT false,
  ADD COLUMN locked_at timestamptz,
  ADD COLUMN locked_by text REFERENCES app_users(id),
  ADD COLUMN policy_version integer NOT NULL DEFAULT 1 CHECK (policy_version > 0),
  ADD CONSTRAINT courses_grade_threshold_check
    CHECK (grade_change_approval_threshold IS NULL OR grade_change_approval_threshold >= 0),
  ADD CONSTRAINT courses_lock_metadata_check
    CHECK ((is_locked = false AND locked_at IS NULL AND locked_by IS NULL)
        OR (is_locked = true AND locked_at IS NOT NULL AND locked_by IS NOT NULL));

ALTER TABLE grades
  ADD COLUMN locked boolean NOT NULL DEFAULT false,
  ADD COLUMN locked_at timestamptz,
  ADD CONSTRAINT grades_lock_metadata_check
    CHECK ((locked = false AND locked_at IS NULL) OR (locked = true AND locked_at IS NOT NULL));

CREATE TABLE grade_change_requests (
  id text PRIMARY KEY,
  grade_id text NOT NULL REFERENCES grades(id) ON DELETE CASCADE,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  requested_by text NOT NULL REFERENCES app_users(id),
  old_score double precision,
  old_status text NOT NULL,
  new_score double precision,
  new_status text NOT NULL,
  reason text NOT NULL,
  request_type text NOT NULL CHECK (request_type IN ('threshold_exceeded', 'locked_grade_edit')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'superseded')),
  grade_version integer NOT NULL CHECK (grade_version > 0),
  reviewed_by text REFERENCES app_users(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz NOT NULL,
  CHECK ((status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
      OR (status <> 'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL))
);

CREATE UNIQUE INDEX grade_change_requests_one_pending_idx
  ON grade_change_requests(grade_id) WHERE status = 'pending';
CREATE INDEX grade_change_requests_course_status_idx
  ON grade_change_requests(course_id, status, created_at DESC);
