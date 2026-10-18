-- 課程評量範本帶上課日期：套用範本建立評量時，lesson_date 一併帶入，
-- 手機登分清單才顯示得出日期，請假免登（Python 端依 lesson_date 推導）也才有依據。
ALTER TABLE course_templates ADD COLUMN IF NOT EXISTS lesson_date date;
