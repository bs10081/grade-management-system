-- 評量代碼（例 LA-W05、MG-期中）。
--
-- 為什麼需要：紙本學習單把代碼印在每一張紙上，掃描器與 CSV 都以它作為評量的
-- 人類可讀識別碼。`scripts/import_la_grades.py` 的契約是
-- `assessment_code == session.code`，而 grades CSV 的 `assessment_code` 欄位
-- 必須是這個代碼、不是 UUID，否則紙本登分成績匯不回成績系統。
--
-- 可空：既有評量（含既有紙本）沒有代碼時保持 NULL，不強制回填。
ALTER TABLE assessments
  ADD COLUMN code text;

ALTER TABLE assessments
  ADD CONSTRAINT assessments_code_format_check CHECK (
    code IS NULL
    OR (code = upper(code) AND code ~ '^[A-Z0-9][A-Z0-9-]{1,23}$')
  );

-- 同一門課內代碼唯一：掃描器以「代碼 + token」定位評量，重複即歧義。
CREATE UNIQUE INDEX assessments_course_code_idx
  ON assessments(course_id, code)
  WHERE code IS NOT NULL;
