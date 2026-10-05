CREATE TABLE external_identities (
  issuer text NOT NULL,
  subject text NOT NULL,
  user_id text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, subject),
  UNIQUE (issuer, user_id)
);

CREATE INDEX external_identities_user_idx ON external_identities(user_id);

CREATE TABLE web_sessions (
  token_hash text PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  user_id text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  user_agent_hash text,
  ip_prefix_hash text
);

CREATE INDEX web_sessions_user_expiry_idx ON web_sessions(user_id, expires_at);
CREATE INDEX web_sessions_expiry_idx ON web_sessions(expires_at);

