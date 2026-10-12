-- 課堂加分帳本 + 出缺勤有效狀態（classroom operations）
--
-- 兩件事都來自同一個需求：老師／助教要在課堂上即時反應，但系統必須保留可追溯的歷史。
--
-- 1) bonus_records：課堂加分是**獨立帳本**，不是把數字加進 grades.score。
--    原始成績永不被加分覆蓋；撤銷只推進 status，紀錄本身保留。
--    指定評量的加分以**紙本尺度**輸入（紙本 10 / 系統 100 時 +1 → 系統 +10），
--    所以入帳時同時保存輸入值與換算後的系統值，外加當下的尺度快照
--    （paper_max_score / system_max_score），之後評量改尺度也不會重算歷史。
--    小數用 numeric：0.5 分是常態，浮點連加會漂移。
--
-- 2) attendance_records 加有效狀態：同一（課程、學生、上課日期）只有一個有效事件。
--    更正／撤銷不刪舊列，改成 status='superseded'/'revoked' 並指向新事件。
--    注意：**刻意不加** UNIQUE(course_id, student_user_id, attendance_date) WHERE active——
--    既有資料允许同日多狀態（0007 的唯一鍵含 record_type），加硬性唯一索引會讓
--    正式資料庫 migration 失敗或逼我們刪歷史。衝突改由 domain 層清點並要求明確更正。
ALTER TABLE audit_events DROP CONSTRAINT IF EXISTS audit_events_target_type_check;
ALTER TABLE audit_events ADD CONSTRAINT audit_events_target_type_check
  CHECK (target_type IN (
    'grade', 'paper', 'template', 'assessment', 'session', 'discrepancy',
    'course', 'attendance', 'category_weight', 'export', 'migration', 'bonus'
  ));

ALTER TABLE attendance_records
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'superseded', 'revoked')),
  ADD COLUMN IF NOT EXISTS superseded_by text REFERENCES attendance_records(id),
  ADD COLUMN IF NOT EXISTS change_reason text,
  ADD COLUMN IF NOT EXISTS changed_at timestamptz,
  ADD COLUMN IF NOT EXISTS changed_by text REFERENCES app_users(id);

CREATE INDEX IF NOT EXISTS attendance_active_effective_idx
  ON attendance_records(course_id, student_user_id, attendance_date)
  WHERE status = 'active';

CREATE TABLE bonus_records (
  id text PRIMARY KEY,
  course_id text NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  student_user_id text NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  bonus_date date NOT NULL,
  target text NOT NULL CHECK (target IN ('semester', 'assessment', 'interaction')),
  assessment_id text REFERENCES assessments(id) ON DELETE CASCADE,
  -- 使用者輸入值：target='assessment' 時是紙本尺度，其餘是系統尺度。
  points_paper numeric NOT NULL CHECK (points_paper > 0 AND points_paper <= 100),
  -- 入帳後實際採計的系統尺度點數（換算結果，最多兩位小數）。
  points_system numeric NOT NULL CHECK (points_system > 0 AND points_system <= 1000),
  paper_max_score double precision,
  system_max_score double precision,
  reason text NOT NULL CHECK (length(reason) >= 3),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  recorded_by text NOT NULL REFERENCES app_users(id),
  created_at timestamptz NOT NULL,
  revoked_by text REFERENCES app_users(id),
  revoked_at timestamptz,
  revoke_reason text,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  -- 只有指定評量才允許（也必須）綁定評量；學期／互動加分不得帶 assessment_id。
  CONSTRAINT bonus_records_target_assessment_check CHECK (
    (target = 'assessment' AND assessment_id IS NOT NULL
      AND paper_max_score IS NOT NULL AND system_max_score IS NOT NULL)
    OR
    (target <> 'assessment' AND assessment_id IS NULL)
  ),
  -- 撤銷是推進狀態，不是刪除；撤銷三欄必須成對出現。
  CONSTRAINT bonus_records_revocation_metadata_check CHECK (
    (status = 'active' AND revoked_by IS NULL AND revoked_at IS NULL AND revoke_reason IS NULL)
    OR
    (status = 'revoked' AND revoked_by IS NOT NULL AND revoked_at IS NOT NULL
      AND revoke_reason IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS bonus_records_course_student_active_idx
  ON bonus_records(course_id, student_user_id)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS bonus_records_assessment_idx
  ON bonus_records(assessment_id)
  WHERE assessment_id IS NOT NULL;
