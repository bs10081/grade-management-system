# PaperGrade 資料模型規格

狀態：Active v0.2  
日期：2026-07-16

## 1. 設計原則

新版資料模型以「課程、學生、評量、紙本實體、QR token、成績事件」為核心。舊系統只把成績當主要資料，新系統需要把「紙本」納入一等公民。

核心原則：

1. QR token 不直接含個資。
2. 一位學生對一份評量可以有一個或多個 paper instance。
3. 多頁紙本每頁都有 page token。
4. 成績與紙本可關聯，但成績不完全依賴紙本。
5. audit log 必須記錄所有成績變更。
6. 舊系統資料要能遷移。
7. QR token 只能定位資源，不能取代 authentication 與 object ownership authorization。
8. Template 以 immutable published version + course snapshot 避免跨課程隱性變更。
9. 快速掃描、學生核對與風險預警都要保留輸入版本、規則版本與人工處理歷史。

## 2. 舊系統對照

| 舊表 | 新表 | 備註 |
|---|---|---|
| users | users | 增加 auth provider 與角色 |
| classes | courses | class 改稱 course |
| students | students | 保留 student_no、name、department、email |
| class_students | enrollments | 增加狀態、分組、座位 |
| groups | groups | 可保留課程分組 |
| group_members | group_members | 可對應 enrollment |
| assignments | assessments | assignment / worksheet 統一 |
| exams | assessments | midterm / final / workshop 統一 |
| assignment_scores | grades | 統一成績表 |
| exam_scores | grades | 統一成績表 |
| grade_weights | course_category_weights | 類別權重照搬，見 §6.3 |
| daily_interactions | interaction_events 或 grades | 可視為特殊 assessment |
| attendance_records | attendance_records | 保留 |
| audit_log | grade_events / audit_events | 拆分或統一 |
| email_log | notification_events | 未來使用 |
| settings | app_settings | 降低依賴 |

## 3. Entity Overview

```text
users
courses
course_members
students
enrollments
groups
group_members
assessments
assessment_items
course_category_weights
grader_assignments
paper_sets
paper_instances
paper_pages
qr_tokens
grades
grade_events
grade_change_requests
attendance_records
scan_events
files
exports
notification_events
```

## 4. Core Tables

### 4.1 users

```sql
users (
  id uuid primary key,
  email text unique,
  name text not null,
  role text not null,
  auth_provider text,
  auth_subject text,
  created_at timestamptz not null,
  updated_at timestamptz not null
)
```

### 4.2 courses

```sql
courses (
  id uuid primary key,
  name text not null,
  academic_year integer not null,
  semester integer not null,
  description text,
  semester_start_date date,
  total_weeks integer,
  timezone text not null default 'Asia/Taipei',
  grade_lock_on_save boolean not null default false,
  grade_change_approval_threshold numeric,
  is_locked boolean not null default false,
  locked_at timestamptz,
  locked_by uuid references users(id),
  created_by uuid references users(id),
  created_at timestamptz not null,
  updated_at timestamptz not null
)
```

課程級開關（僅 teacher 以上可修改，所有變更寫入 audit）：

- `grade_lock_on_save`（T1，預設 false）：開啟時成績存檔後即鎖定（`grades.locked = true`）；修改鎖定成績需 teacher 以上解鎖，或走 §8.3 的改分申請流程。關閉時維持現行為：可直接修改，但留 audit。
- `grade_change_approval_threshold`（T2，NULL = 關閉）：設定數值（絕對分數）時，assistant / grader 對**既有**成績的修改若幅度超過門檻，不直接寫入，改為建立 §8.3 的 pending 改分申請，由 teacher 以上核准。NULL 時直接寫入並留 audit。
- 兩者與 `is_locked`（學期鎖定）的優先序見 §12 第 5 條。

### 4.3 course_members

```sql
course_members (
  id uuid primary key,
  course_id uuid references courses(id),
  user_id uuid references users(id),
  role text not null,
  created_at timestamptz not null,
  unique(course_id, user_id)
)
```

### 4.4 students

```sql
students (
  id uuid primary key,
  user_id uuid unique references users(id),
  student_no text not null unique,
  name text not null,
  department text,
  email text,
  created_at timestamptz not null,
  updated_at timestamptz not null
)
```

`user_id` 將登入身分綁到學生主檔；學生端所有 ownership 判斷必須沿 `session.user_id -> students.user_id -> enrollments -> paper_instances` 查詢，不接受 client 傳入的 `student_id` 作為授權依據。尚未啟用學生 portal 的舊資料可暫時為 NULL。

### 4.5 enrollments

```sql
enrollments (
  id uuid primary key,
  course_id uuid references courses(id),
  student_id uuid references students(id),
  status text not null default 'active',
  seat_no text,
  paper_group_code text,
  paper_group_symbol text,
  enrolled_at timestamptz not null,
  unique(course_id, student_id)
)
```

## 5. Group Tables

### 5.1 groups

```sql
groups (
  id uuid primary key,
  course_id uuid references courses(id),
  name text not null,
  type text not null default 'course',
  code text,
  symbol text,
  pattern text,
  description text,
  created_at timestamptz not null
)
```

`type` 可為：

- course：課程討論或作業分組。
- paper_stack：印刷與發卷分堆。
- grading：批改分配。

### 5.2 group_members

```sql
group_members (
  id uuid primary key,
  group_id uuid references groups(id),
  enrollment_id uuid references enrollments(id),
  is_adjusted boolean not null default false,
  joined_at timestamptz not null,
  unique(group_id, enrollment_id)
)
```

## 6. Assessment Tables

### 6.1 assessments

```sql
assessments (
  id uuid primary key,
  course_id uuid references courses(id),
  title text not null,
  type text not null,
  max_score numeric not null,
  weight numeric not null default 1,
  makeup_for_assessment_id uuid references assessments(id),
  score_policy text not null default 'replace',
  assessment_date date,
  due_date date,
  lesson_date date,
  grading_mode text not null default 'manual_score',
  paper_required boolean not null default false,
  description text,
  created_at timestamptz not null,
  updated_at timestamptz not null
)
```

`type` 可為：

- interaction
- worksheet
- assignment
- midterm
- final
- workshop
- custom

`grading_mode` 可為：

- manual_score
- rubric
- omr
- mixed

權重語意：

- `weight` = 該項目在**類別內**的 per-item 權重（對應舊系統 `assignments.weight`，預設 1；考試類固定 1）。
- 類別對總成績的權重存於 §6.3 `course_category_weights`，assessments 表**不再有** `category_weight` 欄位。

主考試唯一性與補考/重考模型（D2）：

```sql
create unique index uq_assessments_primary_exam
  on assessments(course_id, type)
  where type in ('midterm', 'final', 'workshop') and makeup_for_assessment_id is null;
```

- 每課程每考試 type 至多一筆 **primary**（`makeup_for_assessment_id is null`）。
- 補考（學生缺考後補行測驗）與重考（已考但再考一次）都以**新 assessment 列**表達：同課程、同 type、`makeup_for_assessment_id` 指向 primary（service 層檢查同課程同 type）。
- `score_policy` 僅對 makeup 列有意義，決定有效成績的採計方式：
  - `replace`：補考結果完全取代原成績（即使較低）。
  - `max`：取原成績與補考中較高者。
  - `latest`：取 `assessment_date` 最新者（平手比 `created_at`）。
- 同一 primary 可有多筆 makeup（補考後再重考），依 `assessment_date` 排序、成對套用 policy；有效成績解析規則見 §12 第 4 條。
- makeup 是一等 assessment：有自己的 paper_set、paper_instances 與 QR token；掃描登分 UI 需顯示「補考」徽章與原考目前成績。
- makeup 不建立新類別、不帶類別權重；課程鎖定（`is_locked`）時不可建立 makeup。

### 6.2 assessment_items

未來 rubric 或題目批改使用。

```sql
assessment_items (
  id uuid primary key,
  assessment_id uuid references assessments(id),
  label text not null,
  max_score numeric not null,
  order_index integer not null,
  grading_mode text not null default 'manual_score',
  created_at timestamptz not null
)
```

### 6.3 course_category_weights

類別權重表，鏡像舊系統 `grade_weights(class_id, category)`，遷移時直接照搬。

```sql
course_category_weights (
  id uuid primary key,
  course_id uuid not null references courses(id),
  category text not null,
  weight numeric not null check (weight >= 0 and weight <= 100),
  updated_by uuid references users(id),
  updated_at timestamptz not null,
  unique(course_id, category)
)
```

- `category` 為六類別之一：interaction、worksheet、assignment、midterm、final、workshop。
- 權重總和**不強制為 100**——總成績計算以實際出現類別的權重總和為分母（見 §12 第 1 條）。
- 權重變更必須留 audit（誰、何時、舊值→新值），支撐匯出快照與學期中改權重的追溯（review §5.1）。

### 6.4 grader_assignments

grader 角色的評量指派表，支撐權限表中 grader「limited」的定義（review §2.6）。

```sql
grader_assignments (
  id uuid primary key,
  course_id uuid not null references courses(id),
  user_id uuid not null references users(id),
  assessment_id uuid not null references assessments(id),
  assigned_by uuid references users(id),
  created_at timestamptz not null,
  unique(user_id, assessment_id)
)
```

- role = grader 的使用者，resolve token 與登分 API 都必須檢查該 assessment 是否在其指派清單內；未指派一律回 404（防枚舉，見 system-architecture §4.2.1）。
- assistant 以上不受此表限制（course 內全評量可登分）。

## 7. Paper Tables

### 7.1 paper_sets

一次列印批次。

```sql
paper_sets (
  id uuid primary key,
  assessment_id uuid references assessments(id),
  title text not null,
  layout_type text not null,
  page_count integer not null default 1,
  status text not null default 'draft',
  generated_file_id uuid references files(id),
  generated_by uuid references users(id),
  generated_at timestamptz,
  created_at timestamptz not null
)
```

`layout_type` 可為：

- cover_sheet
- label_sheet
- per_page_qr
- booklet

### 7.2 paper_instances

```sql
paper_instances (
  id uuid primary key,
  paper_set_id uuid references paper_sets(id),
  assessment_id uuid references assessments(id),
  enrollment_id uuid references enrollments(id),
  instance_token text not null unique,
  version_no integer not null default 1,
  group_code text,
  group_symbol text,
  status text not null default 'generated',
  printed_at timestamptz,
  distributed_at timestamptz,
  collected_at timestamptz,
  voided_at timestamptz,
  created_at timestamptz not null
)
```

`status` 可為：

- generated
- printed
- distributed
- collected
- scanned
- graded
- void

### 7.3 paper_pages

```sql
paper_pages (
  id uuid primary key,
  paper_instance_id uuid references paper_instances(id),
  page_no integer not null,
  page_token text not null unique,
  qr_payload text not null,
  scan_file_id uuid references files(id),
  scan_status text,
  created_at timestamptz not null,
  unique(paper_instance_id, page_no)
)
```

### 7.4 qr_tokens

```sql
qr_tokens (
  id uuid primary key,
  token text not null unique,
  token_type text not null,
  target_type text not null,
  target_id uuid not null,
  payload text not null,
  status text not null default 'active',
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references users(id),
  revoke_reason text,
  superseded_by uuid references qr_tokens(id),
  created_at timestamptz not null
)
```

`token_type` 可為：

- paper_instance
- paper_page
- collect
- grade_entry

`status` 可為：

- active
- revoked：人工作廢。僅 teacher 以上可執行，必填 `revoke_reason`；不可復原（un-revoke），需要時重新產生。
- superseded：被補印/重印取代。重印產生新 paper set 時，舊 set 的所有 token **自動**標記 superseded，`superseded_by` 指向對應的新 token；掃到 superseded token 時顯示專屬錯誤與新版本編號（qr-paper-workflow §8.3）。
- expired：超過 `expires_at`。

token 產生規格（正式版）：CSPRNG + Crockford Base32 + Damm check digit，見 claude-code-action-plan §6.3。

## 8. Grade Tables

### 8.1 grades

```sql
grades (
  id uuid primary key,
  assessment_id uuid references assessments(id),
  enrollment_id uuid references enrollments(id),
  paper_instance_id uuid references paper_instances(id),
  score numeric,
  max_score numeric not null,
  status text not null default 'normal',
  version integer not null default 1,
  locked boolean not null default false,
  locked_at timestamptz,
  note text,
  graded_by uuid references users(id),
  graded_at timestamptz,
  published_at timestamptz,
  published_by uuid references users(id),
  updated_at timestamptz,
  unique(assessment_id, enrollment_id),
  check (
    (status in ('normal', 'late') and score is not null)
    or (status in ('missing', 'absent', 'excused', 'void') and score is null)
  )
)
```

- `version`：optimistic lock（S3）。每次寫入 +1；API 更新需帶 `expected_version`，不符回 409（含對方寫入者姓名/分數/時間，供 UI 呈現衝突對話框）。
- `locked` / `locked_at`：T1 開關（courses.grade_lock_on_save）開啟時，存檔即鎖定；解鎖需 teacher 以上，寫 `grade_events(action='unlock')`。
- `max_score` 為登分當下的 audit 快照；百分比換算一律以 `assessments.max_score` 為準，兩者不一致時 UI 顯示警告（不阻擋）。
- `published_at` 非 NULL 才能出現在學生端；取消發布與重新發布都必須寫 `grade_events`，避免學生看到 TA 尚未完成的草稿。

status × score 語意表：

| status | score | 計入類別分母 | 計算值 | 匯出顯示 |
|---|---|---|---|---|
| normal | 必填 0..max | 是 | score / max × 100 | 數值 |
| late | 必填 0..max | 是 | 同 normal | 數值＋遲交標記 |
| missing | NULL | 是 | 0 | 缺交 |
| absent | NULL | 是 | 0 | 缺考（紅底） |
| excused | NULL | **否** | —（分子分母皆剔除） | 免 |
| void | NULL | 否 | — | — |

註：`excused` 通常是**計算時自動導出**的狀態（attendance JOIN，見 §12 第 2 條），資料表中儲存的 `status='excused'` 僅作為人工覆寫；有效 excused = 自動導出 OR 人工覆寫。

### 8.2 grade_events

```sql
grade_events (
  id uuid primary key,
  grade_id uuid references grades(id),
  action text not null,
  old_value jsonb,
  new_value jsonb,
  actor_id uuid references users(id),
  scan_event_id uuid references scan_events(id),
  note text,
  created_at timestamptz not null
)
```

`action` 枚舉：

- create、update、status_change、void
- lock、unlock（T1）
- request_change、approve_change、reject_change、cancel_change（T2，見 §8.3）
- override_excused（人工覆寫請假狀態）
- import（migration 或批次匯入）

規則：

1. **append-only**：本表不允許 UPDATE / DELETE。
2. 修改既有分數（action=update 且 old_value 有分數）時 `note`（修改原因）必填。
3. 由掃描流程觸發的事件填 `scan_event_id`，與 scan_events 互相關聯（S6）。

### 8.3 grade_change_requests

T2 改分核准流程與鎖定成績（T1）修改申請共用此表。

```sql
grade_change_requests (
  id uuid primary key,
  grade_id uuid not null references grades(id),
  course_id uuid not null references courses(id),
  requested_by uuid not null references users(id),
  old_score numeric,
  old_status text,
  new_score numeric,
  new_status text,
  reason text not null,
  request_type text not null,
  status text not null default 'pending',
  grade_version integer not null,
  reviewed_by uuid references users(id),
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null
);

create unique index uq_gcr_pending
  on grade_change_requests(grade_id)
  where status = 'pending';
```

- `request_type`：threshold_exceeded（T2 門檻觸發）| locked_grade_edit（T1 鎖定成績的修改申請）。
- `status`：pending | approved | rejected | cancelled | superseded。
- `grade_version` 記錄申請當下的 `grades.version`。核准（僅 teacher 以上）時檢查版本仍相符才套用變更並 bump version、寫 `grade_events(action='approve_change')`；版本已漂移則自動標 `superseded`，申請人需重新送出。申請人可自行 cancel。
- 每筆成績同時僅允許一筆 pending（partial unique index）；已有 pending 時再送出回 409 `PENDING_REQUEST_EXISTS`。

## 9. Attendance Tables

```sql
attendance_records (
  id uuid primary key,
  course_id uuid references courses(id),
  enrollment_id uuid references enrollments(id),
  date date not null,
  record_type text not null,
  week_number integer,
  note text,
  recorded_by uuid references users(id),
  created_at timestamptz not null,
  unique(course_id, enrollment_id, date, record_type)
)
```

`record_type`：

- absent
- late
- leave

## 10. Scan and File Tables

### 10.1 scan_events

```sql
scan_events (
  id uuid primary key,
  token text,
  qr_token_id uuid references qr_tokens(id),
  action text not null,
  actor_id uuid references users(id),
  device_info jsonb,
  result jsonb,
  grade_event_id uuid references grade_events(id),
  created_at timestamptz not null
)
```

`action` 枚舉：

- resolve_success：token 成功解析為 paper_instance
- resolve_denied：已登入但角色不足（course 成員但非 assistant+，或 grader 未被指派）
- resolve_not_found：token 不存在，或請求者非 course 成員（DD-4：兩者對外皆為 404）
- resolve_revoked / resolve_superseded：token 已作廢／已被補印取代
- grade_submit：登分寫入成功（`grade_event_id` 指向對應 grade_event）
- grade_conflict：optimistic lock 版本衝突（409）
- collect_mark：收卷模式標記
- manual_input：以手動輸入 token 而非掃描
- rate_limited：觸發 rate limit

`result` 建議結構：`{ decoded_text, token, is_valid, paper_instance_id, error_code, resolve_duration_ms }`。

### 10.2 files

```sql
files (
  id uuid primary key,
  storage_key text not null,
  filename text not null,
  mime_type text not null,
  size_bytes integer,
  checksum text,
  created_by uuid references users(id),
  created_at timestamptz not null
)
```


## 10.5 Source Document Tables

臨時 Word / PDF 學習單需要追蹤原始檔、轉檔結果、版本與 preview 狀態。

### source_documents

```sql
source_documents (
  id uuid primary key,
  assessment_id uuid references assessments(id),
  original_filename text not null,
  file_type text not null,
  file_hash text not null,
  original_file_id uuid references files(id),
  converted_pdf_file_id uuid references files(id),
  conversion_status text not null default 'not_required',
  page_count integer,
  page_size_report jsonb,
  layout_risk_level text,
  preview_file_id uuid references files(id),
  preview_approved_at timestamptz,
  preview_approved_by uuid references users(id),
  source_version_no integer not null default 1,
  created_at timestamptz not null,
  updated_at timestamptz not null
)
```

`file_type` 可為：

- pdf
- docx
- doc
- google_doc_export
- scanned_pdf
- unknown

`conversion_status` 可為：

- not_required
- pending
- converted
- failed
- skipped

`layout_risk_level` 可為：

- low
- medium
- high

### paper_sets 新增欄位

```sql
paper_sets (
  ...,
  source_document_id uuid references source_documents(id),
  generation_mode text not null,
  source_file_hash text,
  layout_risk_level text,
  preview_required boolean not null default false,
  preview_approved_at timestamptz,
  preview_approved_by uuid references users(id)
)
```

`generation_mode` 可為：

- emergency_label_sheet
- cover_sheet
- cover_strip
- first_page_overlay
- per_page_overlay
- qr_only

### paper_instances 新增欄位

```sql
paper_instances (
  ...,
  print_order integer,
  stack_code text,
  stack_index integer,
  source_version_no integer,
  human_code text
)
```

### paper_pages 新增欄位

```sql
paper_pages (
  ...,
  human_code text,
  overlay_position text,
  overlay_applied boolean not null default false
)
```

## 10.6 臨時文件模式資料規則

1. 每次輸出 label、cover 或 overlay 都必須綁定 source file hash 或標記為 no_source_file。
2. 老師重新上傳檔案時，建立新的 source version。
3. 新 source version 產生新 paper set，舊 paper set 應標記 superseded。
4. overlay 模式必須有 preview approval。
5. emergency label mode 可不需要 source document，但仍需 manifest。
6. manifest 中的 `print_order`、`stack_code`、`student_no`、`token` 必須可重建當次列印順序。

## 10.7 三端 Web、分數條碼、預警與 Template Tables

### score_barcode_sets / score_barcodes

```sql
score_barcode_sets (
  id uuid primary key,
  course_id uuid not null references courses(id),
  assessment_id uuid references assessments(id),
  title text not null,
  min_score numeric not null,
  max_score numeric not null,
  step numeric not null check (step > 0),
  version integer not null,
  status text not null default 'draft',
  created_by uuid not null references users(id),
  created_at timestamptz not null,
  unique(course_id, assessment_id, version)
)

score_barcodes (
  id uuid primary key,
  set_id uuid not null references score_barcode_sets(id),
  score numeric not null,
  payload text not null unique,
  checksum text not null,
  created_at timestamptz not null,
  unique(set_id, score)
)
```

payload 格式為 `PGS:<set-version>:<score>:<checksum>`，以 Code 128 列印。分數仍由伺服器依 set、assessment 與 max_score 驗證；client 解出的 score 不可信。發布後的 set 不可原地修改，改用新 version。

### grade_scan_sessions / idempotency_records

```sql
grade_scan_sessions (
  id uuid primary key,
  actor_id uuid not null references users(id),
  course_id uuid not null references courses(id),
  state text not null,
  paper_instance_id uuid references paper_instances(id),
  expected_grade_version integer,
  expires_at timestamptz not null,
  updated_at timestamptz not null
)

idempotency_records (
  id uuid primary key,
  actor_id uuid not null references users(id),
  idempotency_key text not null,
  request_hash text not null,
  response_status integer not null,
  response_body jsonb not null,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  unique(actor_id, idempotency_key)
)
```

`state` 僅允許 `WAITING_PAPER`、`WAITING_SCORE`、`COMMITTING`、`CONFLICT`。只有 `WAITING_SCORE` 可接受 score barcode；成功或逾時後清除 paper context 回到 `WAITING_PAPER`。相同 idempotency key 但 request_hash 不同回 409，不可重用舊回應寫入不同分數。

### student_discrepancy_reports

```sql
student_discrepancy_reports (
  id uuid primary key,
  grade_id uuid not null references grades(id),
  student_id uuid not null references students(id),
  reported_physical_score numeric,
  reason text not null,
  status text not null default 'open',
  grade_version integer not null,
  resolved_by uuid references users(id),
  resolution_note text,
  resolved_at timestamptz,
  created_at timestamptz not null
)
```

建立時必須由 session ownership 導出 student_id，且 grade 必須已發布。學生只有建立與查看本人報告的權限；處理者不得透過此表直接改分，仍須走 GradeService 與 grade_events。

### course_templates / course_template_versions / course_template_applications

```sql
course_templates (
  id uuid primary key,
  name text not null,
  description text,
  owner_id uuid not null references users(id),
  status text not null default 'active',
  created_at timestamptz not null,
  updated_at timestamptz not null
)

course_template_versions (
  id uuid primary key,
  template_id uuid not null references course_templates(id),
  version integer not null,
  schema_version integer not null,
  definition jsonb not null,
  definition_hash text not null,
  published_by uuid references users(id),
  published_at timestamptz,
  unique(template_id, version)
)

course_template_applications (
  id uuid primary key,
  course_id uuid not null references courses(id),
  template_version_id uuid not null references course_template_versions(id),
  snapshot jsonb not null,
  snapshot_hash text not null,
  applied_by uuid not null references users(id),
  applied_at timestamptz not null
)
```

發布版本 immutable；套用時保留完整 snapshot 與 hash。`definition` 至少包含 assessment blueprints、category weights、paper layout、score barcode scale 與 warning rules，並以 versioned JSON Schema 驗證。

### risk_rule_sets / student_risk_alerts / risk_interventions

```sql
risk_rule_sets (
  id uuid primary key,
  course_id uuid not null references courses(id),
  version integer not null,
  rules jsonb not null,
  activated_by uuid references users(id),
  activated_at timestamptz,
  unique(course_id, version)
)

student_risk_alerts (
  id uuid primary key,
  course_id uuid not null references courses(id),
  enrollment_id uuid not null references enrollments(id),
  rule_set_id uuid not null references risk_rule_sets(id),
  rule_id text not null,
  severity text not null,
  evidence jsonb not null,
  status text not null default 'open',
  first_detected_at timestamptz not null,
  last_detected_at timestamptz not null,
  unique(enrollment_id, rule_set_id, rule_id)
)

risk_interventions (
  id uuid primary key,
  alert_id uuid not null references student_risk_alerts(id),
  action text not null,
  note text,
  actor_id uuid not null references users(id),
  created_at timestamptz not null
)
```

`evidence` 保存實際觸發值、門檻、資料截至時間與缺失欄位，支援老師理解與覆核；alert 不得直接觸發成績或學籍處分。規則重算更新 last_detected_at，不覆寫 intervention 歷史。

## 11. Export Tables

```sql
exports (
  id uuid primary key,
  course_id uuid references courses(id),
  export_type text not null,
  file_id uuid references files(id),
  status text not null,
  created_by uuid references users(id),
  created_at timestamptz not null
)
```

## 12. 成績計算規則

新版必須保留舊系統語意（ground truth：`src/grade_tui/database/models.py:202-231` 的 `with_total`、`src/grade_tui/services/grade.py:500-544` 的請假 bypass）。以下為正式演算法：

### 12.1 總成績公式（with_total 語意）

```text
total = Σ(category_score_i × weight_i) / Σ(weight_i)
```

- 僅計 `category_score ≠ None` 的類別；分母 = **實際出現類別**的權重總和。
- **不得正規化到 100、不得強制權重總和為 100**——權重總和為 70 就除以 70、為 120 就除以 120。
- 類別無任何項目（例如本學期沒有 worksheet）→ 該類別 score = None，權重從分子**與分母**同時剔除。
- 全部類別皆 None → total = None。
- 某類別權重為 0 → 對分子與分母各加 0（該類別實質不影響總分，但不算 None）。
- 權重來源：`course_category_weights`；類別不在表中視同 weight = 0。

### 12.2 請假 bypass（自動導出，DD-6）

- 某 worksheet / assignment 項目對某學生 excused 的**導出條件**：`assessments.lesson_date` 非 NULL，且 `attendance_records` 中該學生於同日有 `record_type='leave'` 的紀錄。
- 僅 `leave` 觸發；`absent`、`late` 永不觸發 bypass。
- 於**讀取／計算時** JOIN 導出，因此具回溯性：先登分、後補登請假紀錄 → 該項自動變為 bypass；先請假、後補分 → 仍 bypass。
- 人工覆寫：`grades.status='excused'`（寫 `grade_events(action='override_excused')`）。有效 excused = 自動導出 OR 人工覆寫。
- excused 項目從類別平均的分子與分母**同時剔除**；若某類別全部項目皆 excused → 該類別 score = None（進入 12.1 的 None 語意）。

### 12.3 類別平均

```text
category_score = Σ(COALESCE(score / assessments.max_score × 100, 0) × item_weight) / Σ(item_weight)
```

- 加總範圍 = 該類別中非 bypass 的項目；`item_weight` = `assessments.weight`。
- score 為 NULL 且 status ∈ {missing, absent} → 計 0（COALESCE 語意，見 §8.1 語意表）。
- interaction 為累積點數，直接以 0-100 尺度進入總成績公式，不做 max_score 換算。
- midterm、final、workshop 先以 `assessments.max_score` 換算百分制再乘權重。

### 12.4 補考有效成績（D2）

- 候選集合 = primary 的成績 + 各 makeup 中**有成績列**者（該 makeup 上 status ∈ {excused, void} 或無成績列者不參與）。
- 依 `score_policy`（記錄在 makeup 列上）成對套用，多筆 makeup 依 `assessment_date` 順序：
  - `replace`：補考結果完全取代原成績（即使較低；補考 missing / absent 計 0 亦取代）。學生在補考**無成績列** → 原成績維持。
  - `max`：取兩者百分比較高者。
  - `latest`：取 `assessment_date` 最新者（平手比 `created_at`）。
- 紅字判定（單科原始分 < 60，見 product-requirements §7.5）以**有效成績的原始分**為準。

### 12.5 成績寫入閘門順序

任何成績寫入依序通過：

1. course lock（`courses.is_locked`）→ 423 `COURSE_LOCKED`
2. grade lock（T1，`grades.locked`）→ 423 `GRADE_LOCKED`，或轉入改分申請
3. threshold（T2）→ 建立 pending change request，回應「待核准」
4. optimistic version check（`expected_version`）→ 不符回 409 `VERSION_CONFLICT`
5. 寫入 + `version` bump + grade_event

## 13. 總成績計算 Worked Example

課程權重（**刻意總和 = 120**，驗證不得重正規化）：interaction 10、worksheet 20、assignment 20、midterm 25、final 25、workshop 20。midterm `max_score = 80`，其餘考試 100。

| 學生 | interaction | worksheet% | assignment% | midterm | final% | workshop% | 分母 | total |
|---|---|---|---|---|---|---|---|---|
| A 正常 | 80 | 90 | 85 | 56/80 → 70（**紅字**：raw 56 < 60） | 60 | 75 | 120 | 9050 / 120 = **75.42** |
| B 期末缺考 | 80 | 90 | 85 | 70 | 0（absent 計 0） | 75 | 120 | 7550 / 120 = **62.92** |
| C 學習單全部請假 | 80 | None（bypass） | 85 | 70 | 60 | 75 | **100** | 7250 / 100 = **72.50** |
| D workshop 權重設 0 | 80 | 90 | 85 | 70 | 60 | 75 × 0 | **100** | 7550 / 100 = **75.50** |
| E 全類別 None | — | — | — | — | — | — | 0 | **None** |

實作斷言：

1. A、B 的分母是 120 而不是 100——實作**不得除以 100、不得將權重重正規化**。
2. A 的期中 70%（加權後不低）仍標紅字，因為 raw 56 < 60——紅字看原始分，與百分比及總成績無關。
3. C 的 worksheet 為 None，權重 20 從分母消失（120 → 100）。
4. D 的 workshop 有成績但權重 0：分子加 0、分母加 0（100 而非 120）。
5. E 回傳 None，不是 0。

## 14. Migration Mapping Example

### 舊 assignments 到新 assessments

```text
assignments.category = 'worksheet'
  -> assessments.type = 'worksheet'

assignments.category = 'assignment'
  -> assessments.type = 'assignment'
```

### 舊 exams 到新 assessments

```text
exams.exam_type = 'midterm'
  -> assessments.type = 'midterm'

exams.exam_type = 'final'
  -> assessments.type = 'final'

exams.exam_type = 'workshop'
  -> assessments.type = 'workshop'
```

### 舊 scores 到新 grades

```text
assignment_scores.assignment_id
  -> assessments.id via migrated assignment mapping

exam_scores.exam_id
  -> assessments.id via migrated exam mapping
```

## 15. 參考資料

- 舊 schema：`src/grade_tui/database/schema.sql`
- 舊 models：`src/grade_tui/database/models.py`
- 舊 grade service：`src/grade_tui/services/grade.py`
- 舊 group service：`src/grade_tui/services/group_service.py`
- Gradescope labeled printouts: https://guides.gradescope.com/hc/en-us/articles/23589009565709-Managing-Scans-for-Exam-Quiz-Assignments
- Crowdmark administered assessment: https://www.crowdmark.com/help/creating-an-administered-assessment/
