ALTER TABLE courses
  ADD COLUMN timezone text NOT NULL DEFAULT 'Asia/Taipei',
  ADD CONSTRAINT courses_timezone_check CHECK (
    char_length(timezone) BETWEEN 3 AND 64
    AND (timezone = 'UTC' OR timezone ~ '^[A-Za-z_+-]+(/[A-Za-z0-9_+-]+)+$')
  );
