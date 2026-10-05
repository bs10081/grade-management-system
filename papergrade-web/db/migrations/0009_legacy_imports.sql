CREATE TABLE student_groups (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL,
  UNIQUE (course_id, name)
);

CREATE INDEX student_groups_course_idx ON student_groups(course_id, name);

CREATE TABLE student_group_members (
  id text PRIMARY KEY,
  group_id text NOT NULL REFERENCES student_groups(id) ON DELETE CASCADE,
  student_user_id text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  is_adjusted boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL,
  UNIQUE (group_id, student_user_id)
);

CREATE INDEX student_group_members_student_idx
  ON student_group_members(student_user_id, group_id);

CREATE TABLE legacy_migration_runs (
  id text PRIMARY KEY,
  source_sha256 text NOT NULL UNIQUE CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
  source_filename text NOT NULL,
  plan_checksum text NOT NULL UNIQUE CHECK (plan_checksum ~ '^[0-9a-f]{64}$'),
  imported_course_ids jsonb NOT NULL,
  source_counts jsonb NOT NULL,
  target_counts jsonb NOT NULL,
  reconciliation jsonb NOT NULL,
  created_by text NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL,
  status text NOT NULL CHECK (status IN ('verified'))
);

CREATE INDEX legacy_migration_runs_time_idx
  ON legacy_migration_runs(created_at DESC);
