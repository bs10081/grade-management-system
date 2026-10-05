CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_users (
  id text PRIMARY KEY,
  display_name text NOT NULL,
  default_role text NOT NULL CHECK (default_role IN ('student', 'assistant', 'teacher')),
  student_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE courses (
  id text PRIMARY KEY,
  name text NOT NULL,
  term text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE course_memberships (
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('student', 'assistant', 'teacher')),
  PRIMARY KEY (course_id, user_id)
);

CREATE INDEX course_memberships_user_idx ON course_memberships(user_id, course_id);

CREATE TABLE course_templates (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  assessment_title text NOT NULL,
  category text NOT NULL,
  max_score double precision NOT NULL CHECK (max_score > 0),
  weight double precision NOT NULL CHECK (weight >= 0 AND weight <= 100),
  risk_threshold double precision NOT NULL CHECK (risk_threshold >= 0 AND risk_threshold <= max_score),
  version integer NOT NULL CHECK (version > 0),
  created_by text NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX course_templates_course_idx ON course_templates(course_id, name);

CREATE TABLE assessments (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  title text NOT NULL,
  category text NOT NULL,
  max_score double precision NOT NULL CHECK (max_score > 0),
  weight double precision NOT NULL CHECK (weight >= 0 AND weight <= 100),
  risk_threshold double precision NOT NULL CHECK (risk_threshold >= 0 AND risk_threshold <= max_score),
  created_from_template_id text REFERENCES course_templates(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX assessments_course_idx ON assessments(course_id, created_at);

CREATE TABLE paper_instances (
  id text PRIMARY KEY,
  student_user_id text NOT NULL REFERENCES app_users(id),
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  assessment_id text NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  token_lookup_hash text NOT NULL UNIQUE,
  token_ciphertext text NOT NULL,
  token_iv text NOT NULL,
  token_auth_tag text NOT NULL,
  token_hint text NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  status text NOT NULL CHECK (status IN ('active', 'revoked', 'superseded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_user_id, assessment_id, version)
);

CREATE INDEX paper_instances_owner_idx ON paper_instances(student_user_id, status);
CREATE INDEX paper_instances_assessment_idx ON paper_instances(assessment_id, status);

CREATE TABLE grades (
  id text PRIMARY KEY,
  student_user_id text NOT NULL REFERENCES app_users(id),
  assessment_id text NOT NULL REFERENCES assessments(id) ON DELETE CASCADE,
  score double precision,
  status text NOT NULL CHECK (status IN ('normal', 'missing')),
  version integer NOT NULL CHECK (version > 0),
  updated_at timestamptz NOT NULL,
  updated_by text NOT NULL REFERENCES app_users(id),
  UNIQUE (student_user_id, assessment_id),
  CHECK ((status = 'missing' AND score IS NULL) OR (status = 'normal' AND score IS NOT NULL))
);

CREATE INDEX grades_assessment_idx ON grades(assessment_id, student_user_id);

CREATE TABLE audit_events (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  actor_id text NOT NULL REFERENCES app_users(id),
  actor_name text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL CHECK (target_type IN ('grade', 'paper', 'template', 'assessment', 'session')),
  target_id text NOT NULL,
  old_value jsonb,
  new_value jsonb,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL
);

CREATE INDEX audit_events_course_time_idx ON audit_events(course_id, created_at DESC);

CREATE TABLE scan_events (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  actor_id text NOT NULL REFERENCES app_users(id),
  paper_id text NOT NULL REFERENCES paper_instances(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('resolved', 'denied')),
  created_at timestamptz NOT NULL
);

CREATE INDEX scan_events_course_time_idx ON scan_events(course_id, created_at DESC);

CREATE TABLE idempotency_records (
  scope text NOT NULL,
  key text NOT NULL,
  fingerprint text NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, key)
);

