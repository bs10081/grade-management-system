ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check
  CHECK (target_type IN (
    'grade', 'paper', 'template', 'assessment', 'session', 'discrepancy',
    'course', 'attendance', 'category_weight', 'export', 'migration'
  ));

CREATE TABLE course_category_weights (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  category text NOT NULL CHECK (
    category IN ('interaction', 'worksheet', 'assignment', 'midterm', 'final', 'workshop')
  ),
  weight double precision NOT NULL CHECK (weight >= 0 AND weight <= 100),
  version integer NOT NULL CHECK (version > 0),
  updated_by text NOT NULL REFERENCES app_users(id),
  updated_at timestamptz NOT NULL,
  UNIQUE (course_id, category)
);

CREATE INDEX course_category_weights_course_idx
  ON course_category_weights(course_id, category);

CREATE TABLE interaction_records (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  student_user_id text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  interaction_date date NOT NULL,
  score double precision NOT NULL,
  note text NOT NULL DEFAULT '',
  recorded_by text NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL
);

CREATE INDEX interaction_records_course_student_date_idx
  ON interaction_records(course_id, student_user_id, interaction_date);

CREATE TABLE export_snapshots (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  created_by text NOT NULL REFERENCES app_users(id),
  format text NOT NULL CHECK (format IN ('csv')),
  checksum text NOT NULL CHECK (checksum ~ '^[0-9a-f]{64}$'),
  row_count integer NOT NULL CHECK (row_count >= 0),
  parameters jsonb NOT NULL,
  created_at timestamptz NOT NULL
);

CREATE INDEX export_snapshots_course_time_idx
  ON export_snapshots(course_id, created_at DESC);
