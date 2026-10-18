-- 帳號密碼登入（PAPERGRADE_AUTH_MODE=local）。
-- 學生以 student_id 登入，教職人員以 username 登入；兩者共用 web_sessions 伺服器端 session。
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS username text;
CREATE UNIQUE INDEX IF NOT EXISTS app_users_username_key ON app_users(username) WHERE username IS NOT NULL;

CREATE TABLE user_credentials (
  user_id text PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  algorithm text NOT NULL CHECK (algorithm IN ('scrypt')),
  salt text NOT NULL CHECK (salt ~ '^[0-9a-f]{32}$'),
  cost integer NOT NULL CHECK (cost >= 16384),
  block_size integer NOT NULL CHECK (block_size = 8),
  parallelization integer NOT NULL CHECK (parallelization BETWEEN 1 AND 16),
  key_length integer NOT NULL CHECK (key_length >= 32),
  hash text NOT NULL CHECK (hash ~ '^[0-9a-f]{64,128}$'),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_verified_at timestamptz
);

CREATE INDEX user_credentials_updated_idx ON user_credentials(updated_at);
