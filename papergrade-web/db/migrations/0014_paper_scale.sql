-- 紙本滿分（paper scale）與系統滿分（max_score）分離。
--
-- 為什麼需要：學習單印出來是 10 分（`scripts/generate_la_worksheet.py` 的
-- `maxScore`，也是 `import_la_grades.py` 讀的 session 值），但成績簿以 100 分為基準
-- （第 1～3 週就是 100）。助教掃的是紙上的 0–10，總成績、預警線、CSV 都要 100 分制。
-- 把兩件事塞在同一個 `max_score` 上，一定要選邊；這裡不選邊：
--   `max_score`      = 系統／成績簿尺度（計算、預警、匯出都用它）
--   `paper_max_score`= 紙本尺度（登分輸入、Code128、差異回報都用它）
--
-- 登分時輸入值以紙本尺度驗證，寫入前換算成系統尺度：
--   system = paper * max_score / paper_max_score
--
-- 可空：NULL 代表「紙本尺度等於系統尺度」，既有評量與既有成績行為完全不變，
-- 不需要回填、也不需要換算歷史資料。
ALTER TABLE assessments
  ADD COLUMN IF NOT EXISTS paper_max_score double precision;

-- 紙本滿分必須是正數，且不得超過系統滿分（換算後才不會超過 100%）。
ALTER TABLE assessments
  ADD CONSTRAINT assessments_paper_max_score_check
  CHECK (paper_max_score IS NULL OR (paper_max_score > 0 AND paper_max_score <= max_score));

-- 範本也要帶紙本尺度：套用範本建立下週評量時，尺度要跟著走，
-- 否則下一週又會變回「印 10 分、系統 100 分」的錯位。
ALTER TABLE course_templates
  ADD COLUMN IF NOT EXISTS paper_max_score double precision;

ALTER TABLE course_templates
  ADD CONSTRAINT course_templates_paper_max_score_check
  CHECK (paper_max_score IS NULL OR (paper_max_score > 0 AND paper_max_score <= max_score));
