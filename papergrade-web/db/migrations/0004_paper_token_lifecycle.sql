ALTER TABLE paper_instances
  ADD COLUMN superseded_by_paper_id text REFERENCES paper_instances(id),
  ADD COLUMN status_reason text,
  ADD COLUMN status_changed_at timestamptz,
  ADD COLUMN status_changed_by text REFERENCES app_users(id);

CREATE INDEX paper_instances_superseded_by_idx ON paper_instances(superseded_by_paper_id);

