-- Migration 004: 新增學期結算鎖定欄位
-- 用途：學期結算後鎖定成績，防止誤修改

ALTER TABLE classes ADD COLUMN is_locked BOOLEAN NOT NULL DEFAULT 0;
ALTER TABLE classes ADD COLUMN locked_at TIMESTAMP;
ALTER TABLE classes ADD COLUMN locked_by INTEGER REFERENCES users(id);
