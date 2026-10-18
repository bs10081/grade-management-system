# 從 grade-management-system 遷移到 PaperGrade 規格

狀態：Implemented and verified v1.0  
日期：2026-07-16  
舊系統路徑：`/Users/bs10081/Developer/grade-management-system`

## 1. 目標

將現有 Python Console CLI 系統中的管理學資料、評分規則與歷史成績遷移到新版 PaperGrade。重點不是保留舊架構，而是保留經過實際使用驗證的 domain knowledge。

## 2. 舊系統現況

### 2.1 技術棧

- Python 3.10+
- SQLite：`data/grades.db`
- openpyxl
- rich
- rapidfuzz
- Console CLI：`grade_tui.console:main`

### 2.2 主要檔案

- `src/grade_tui/database/schema.sql`
- `src/grade_tui/database/models.py`
- `src/grade_tui/services/grade.py`
- `src/grade_tui/services/export.py`
- `src/grade_tui/services/group_service.py`
- `src/grade_tui/console.py`
- `scripts/import_students.py`

### 2.3 管理學資料摘要

根據目前 `data/grades.db`：

- 課程：管理學。
- 學生：53 人。
- 分組：10 組。
- assignments / worksheets：9 筆。
- exams / workshop：3 筆。
- assignment_scores：450 筆。
- exam_scores：149 筆。

### 2.4 既有重要規則

1. 學號為 9 位數字。
2. 課程有學期開始日期與週數。
3. 課堂互動依日期與週次記錄。
4. assignment 有 category：assignment / worksheet。
5. worksheet 可設定 lesson_date。
6. 學生若 lesson_date 當日請假，該 worksheet 可 bypass。
7. exam 有 exam_type：midterm / final / workshop。
8. 期中、期末、Workshop 以原始分數記錄，計算時換算百分制。
9. 學期總成績根據權重計算。
10. 學期可鎖定，鎖定後禁止寫入。
11. audit log 記錄寫入。

## 3. 遷移策略

### 3.1 原則

1. 不直接修改舊 DB。
2. 先匯出 snapshot。
3. 建立 migration mapping table。
4. 每次 migration 可重跑。
5. 遷移完成後產生 validation report。

### 3.2 建議步驟

```text
Backup old DB
  -> Read old schema
  -> Export rows to JSON
  -> Create new DB schema
  -> Import users
  -> Import courses
  -> Import students
  -> Import enrollments
  -> Import groups
  -> Import assessments
  -> Import attendance
  -> Import grades
  -> Import audit reference
  -> Validate counts and sampled scores
```

## 4. Mapping Table

### 4.1 users

舊表：`users`

```text
users.id -> users.legacy_id
users.username -> users.email or username
users.display_name -> users.name
users.role -> users.role
```

若舊系統只有固定 user_id=1，可建立一個預設 user：

```text
name: RegChien
role: owner
legacy_user_id: 1
```

### 4.2 classes 到 courses

```text
classes.id -> courses.legacy_class_id
classes.name -> courses.name
classes.year -> courses.academic_year
classes.semester -> courses.semester
classes.description -> courses.description
classes.semester_start_date -> courses.semester_start_date
classes.total_weeks -> courses.total_weeks
classes.is_locked -> courses.is_locked
classes.locked_at -> courses.locked_at
```

### 4.3 students

```text
students.id -> students.legacy_student_id
students.student_id -> students.student_no
students.name -> students.name
students.department -> students.department
students.email -> students.email
```

### 4.4 class_students 到 enrollments

```text
class_students.id -> enrollments.legacy_class_student_id
class_students.class_id -> courses via mapping
class_students.student_id -> students via mapping
enrolled_at -> enrolled_at
status -> 'active'
```

### 4.5 groups

```text
groups.id -> groups.legacy_group_id
groups.class_id -> courses via mapping
groups.name -> groups.name
groups.description -> groups.description
groups.type -> 'course'
```

### 4.6 group_members

```text
group_members.id -> group_members.legacy_group_member_id
group_members.group_id -> groups via mapping
group_members.student_id -> enrollment via course + student mapping
group_members.is_adjusted -> group_members.is_adjusted
```

### 4.7 assignments 到 assessments

```text
assignments.id -> assessments.legacy_assignment_id
assignments.class_id -> courses via mapping
assignments.name -> assessments.title
assignments.max_score -> assessments.max_score
assignments.weight -> assessments.weight（類別內 per-item 權重，語意不變）
assignments.category -> assessments.type
assessments.makeup_for_assessment_id -> NULL（舊系統無補考概念，全部為 primary）
assignments.due_date -> assessments.due_date
assignments.lesson_date -> assessments.lesson_date
assignments.description -> assessments.description
assessments.paper_required -> false initially
```

轉換：

```text
category = 'worksheet' -> type = 'worksheet'
category = 'assignment' -> type = 'assignment'
```

### 4.8 exams 到 assessments

```text
exams.id -> assessments.legacy_exam_id
exams.class_id -> courses via mapping
exams.name -> assessments.title
exams.exam_type -> assessments.type
exams.max_score -> assessments.max_score
exams.exam_date -> assessments.assessment_date
exams.description -> assessments.description
assessments.weight -> 1（考試無類別內 per-item 權重）
assessments.makeup_for_assessment_id -> NULL
```

轉換：

```text
exam_type = 'midterm' -> type = 'midterm'
exam_type = 'final' -> type = 'final'
exam_type = 'workshop' -> type = 'workshop'
```

唯一性：舊系統 app 層已保證每 (class, exam_type) 至多一筆（`grade.py:626-638` raise ValueError），因此新 schema 的 partial unique index `uq_assessments_primary_exam`（data-model §6.1）必然滿足，migration 乾淨、無需資料轉換。

### 4.9 grade_weights 到 course_category_weights

類別權重直接照搬（data-model §6.3）：

```text
grade_weights.class_id -> course_category_weights.course_id via mapping
grade_weights.category -> course_category_weights.category（六類別名稱一對一）
grade_weights.weight -> course_category_weights.weight
grade_weights.updated_at -> course_category_weights.updated_at
```

驗證：權重總和**不強制為 100**，原值照搬，不做任何正規化（with_total 分母語意見 data-model §12.1）。

### 4.10 assignment_scores 到 grades

```text
assignment_scores.id -> grades.legacy_assignment_score_id
assignment_scores.assignment_id -> assessments via mapping
assignment_scores.student_id -> enrollment via course + student mapping
assignment_scores.score -> grades.score
assignment_scores.note -> grades.note
assignment_scores.recorded_by -> users via mapping
assignment_scores.created_at -> grades.graded_at
assignment_scores.updated_at -> grades.updated_at
status -> 'normal'
version -> 1
locked -> false
```

### 4.11 exam_scores 到 grades

```text
exam_scores.id -> grades.legacy_exam_score_id
exam_scores.exam_id -> assessments via mapping
exam_scores.student_id -> enrollment via course + student mapping
exam_scores.score -> grades.score
exam_scores.note -> grades.note
exam_scores.recorded_by -> users via mapping
exam_scores.created_at -> grades.graded_at
exam_scores.updated_at -> grades.updated_at
status -> 'normal'
version -> 1
locked -> false
```

### 4.12 daily_interactions

兩種選項：

#### 選項 A：保留為 interaction_events

```text
daily_interactions -> interaction_events
```

適合保留原始互動紀錄。

#### 選項 B：轉成每週或學期 interaction assessment

```text
SUM(daily_interactions.score) -> grades for interaction assessment
```

第一版建議用 A，計算時再加總。

### 4.13 attendance_records

```text
attendance_records.id -> attendance_records.legacy_attendance_id
attendance_records.class_id -> courses via mapping
attendance_records.student_id -> enrollment via mapping
attendance_records.date -> date
attendance_records.record_type -> record_type
attendance_records.week_number -> week_number
attendance_records.note -> note
attendance_records.recorded_by -> users via mapping
```

## 5. Migration Validation

### 5.1 Count Validation

遷移後應檢查：

```text
courses count = old classes count
students count = old students count
enrollments count = old class_students count
groups count = old groups count
group_members count = old group_members count
assessments count = old assignments + old exams
grades count = old assignment_scores + old exam_scores
attendance count = old attendance_records count
course_category_weights count = old grade_weights count
```

### 5.2 管理學 verified counts

目前 `data/grades.db`（SHA-256 `66d52d1e6ec0c660d736d232234079aabf66ef31c69b7bd3509e8b0188edfae3`）dry-run 已驗證：

```text
students = 53
groups = 10
group_members = 53
assignments = 9
exams = 3
assignment_scores = 450
exam_scores = 149
daily_interactions = 267
attendance_records = 18
audit_log = 199
```

目標 plan：54 users（53 學生 + 1 教師）、1 course、54 memberships、10 groups、53 group members、12 assessments、599 grades、4 category weights、267 interactions、18 attendance records、200 audit events（含 migration receipt）與 636 個新 paper instances。

### 5.3 Score Validation

runner 不只抽樣，而是逐一檢查 53 位學生：

1. 全部 53 位學生。
2. 比對作業平均。
3. 比對學習單平均。
4. 比對期中分數。
5. 比對期末分數。
6. 比對學期總成績。

### 5.4 Bypass Validation

針對有 leave 的日期：

1. 找到同日 lesson_date 的 worksheet。
2. 確認該學生該 assessment 的**有效狀態**為 excused（計算時導出，非人工標記，見 data-model §12.2）。
3. 確認計算平均時分子與分母皆不列入。

回溯案例（必測，對應舊系統 `test_leave_bypass.py` 語意）：

4. 先登分、後補登請假紀錄 → 該項回溯變為 bypass。
5. 先請假、後補登分數 → 仍為 bypass。
6. absent / late 紀錄 → **不**觸發 bypass。
7. assessment.lesson_date 為 NULL → 不觸發 bypass。

## 6. Migration Runner

已實作兩階段 runner：

```text
papergrade-web/scripts/export-legacy-sqlite.py
papergrade-web/scripts/import-legacy-plan.ts
```

第一階段只讀 SQLite，建立帶有 source SHA-256 與 canonical payload checksum 的 plan 和詳細 report：

```text
cd papergrade-web
npm run legacy:export -- \
  --source ../data/grades.db \
  --output /secure/migration/legacy-plan.json \
  --report /secure/migration/legacy-report.json \
  --strict
```

第二階段先驗證 plan，不接觸資料庫：

```bash
npm run legacy:import -- --plan /secure/migration/legacy-plan.json
```

資料負責人完成 PostgreSQL 備份、warning 審查與 migration 後，才可用一次性的明確 gate 執行：

```bash
PAPERGRADE_ALLOW_LEGACY_IMPORT=1 \
npm run legacy:import -- --plan /secure/migration/legacy-plan.json --apply
```

apply 另需 `DATABASE_URL`、`PAPERGRADE_TOKEN_ENCRYPTION_KEY` 與 `PAPERGRADE_TOKEN_LOOKUP_KEY`。runner 在一個 SERIALIZABLE transaction 中：

1. 驗證 schema migration 已套用到 `0010_course_timezone.sql`。
2. 拒絕相同 source SHA-256、plan checksum、course IDs 或學號衝突。
3. 產生 636 個新的 random opaque paper tokens；plan 永不保存明文 token。
4. 寫入 users、memberships、groups、assessments、grades、weights、attendance、interactions 與 legacy audit。
5. 核對 scoped target counts。
6. 重新以 Web domain calculator 計算全部 53 人總成績並與來源比較。
7. 寫入 `legacy_migration_runs` verified receipt 後才 commit；任何一步失敗即 rollback。

本次實際 dry-run：53 / 53 總成績一致，mismatch = 0。唯一 warning 是舊資料的 worksheet 與 workshop 有項目但沒有 `grade_weights` row；依既有 `with_total` 語意保留為 0 權重，不擅自補值或重正規化。

## 7. 風險

1. 舊 DB 可能有 migration 後 schema 與 `schema.sql` 不完全一致。
2. 舊資料有已刪除學生或歷史 email log，需要保留但不一定進主表。
3. assignment 和 exam 合併成 assessment 時，ID mapping 必須清楚。
4. `student_id` 在舊系統有時指 students.id，有時是學號字串，例如 email_log；runner 僅遷移已明確 mapping 的核心表。
5. 請假 bypass 的計算邏輯需完整測試。
6. 舊 Excel 匯出格式可能包含老師既有使用習慣，不可直接丟掉。

## 8. 建議保留的舊系統程式碼價值

### 8.1 可直接參考

- `GradeService.get_student_grade_summary`
- `StudentGradeSummary.with_total`
- `ExcelService.create_grade_excel`
- `GroupService.create_season_ai_workflow_groups`
- `AttendanceService` 相關邏輯

### 8.2 不建議沿用

- Console interaction flow。
- 單人 `current_user_id = 1`。
- settings-based current class。
- 大型 `console.py` 流程集中式設計。

## 9. 完成定義

Migration 完成需滿足：

1. 舊 DB 完整備份。
2. 新 DB 可重建。
3. 管理學資料完整進入新系統。
4. Count validation 通過。
5. 全體學生逐筆成績 validation 通過。
6. 請假 bypass validation 通過。
7. 匯出結果與舊系統主要欄位一致。
8. 舊系統仍可保留為 archive。

## 10. 參考資料

- 舊 DB：`data/grades.db`
- 舊 schema：`src/grade_tui/database/schema.sql`
- 舊 models：`src/grade_tui/database/models.py`
- 舊 grade service：`src/grade_tui/services/grade.py`
- 舊 export service：`src/grade_tui/services/export.py`
- 舊 group service：`src/grade_tui/services/group_service.py`
