-- Migration: 新增學期設定與週次欄位
-- Date: 2026-03-03

-- 新增 classes 表的學期設定欄位
ALTER TABLE classes ADD COLUMN semester_start_date DATE;
ALTER TABLE classes ADD COLUMN total_weeks INTEGER DEFAULT 16 CHECK(total_weeks IN (16, 18));

-- 新增 daily_interactions 表的週次欄位
ALTER TABLE daily_interactions ADD COLUMN week_number INTEGER;

-- 為週次欄位新增索引，方便查詢
CREATE INDEX IF NOT EXISTS idx_daily_interactions_week
    ON daily_interactions(class_id, week_number);
