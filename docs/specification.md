# 成績管理系統規格說明書（Specification）

> 版本：2026-10-10 ｜ 適用：`papergrade-mvp` 分支
> 系統由兩個協作半邊組成：**Python 控制台成績系統**（權威成績簿）與 **PaperGrade Web**（紙本 QR 掃描登分與治理）。
> 相關文件：`docs/system-architecture.md`、`docs/data-model.md`、`docs/qr-paper-workflow.md`、`docs/design-system.md`

---

## 1. 系統概述

### 1.1 目的

保留紙筆教學（學習單、紙本考卷）的彈性，同時建立**可稽核、防競態、防列舉**的數位成績鏈：
紙本 → opaque QR → 助教掃描登分 → 學生線上核對 → 教師治理與預警。

### 1.2 角色

| 角色 | Python 控制台 | PaperGrade Web |
|---|---|---|
| 教師（teacher） | 全部功能 | 全部治理、成績簿、印表、稽核 |
| 助教（assistant） | 全部功能（政策槓桿除外） | 掃描登分、成績簿唯讀＋登分、稽核；無治理/公布權 |
| 學生（student） | 不直接操作 | 掃自己的紙本 QR、核對分數、回報差異 |

### 1.3 部署形態

- **Python 半邊**：SQLite（`data/grades.db`），console 入口 `grade-tui`。
- **Web 半邊**：Next.js 16 + PostgreSQL 17；三種認證模式（`demo` / `local` / `oidc`）與兩種 repository（`memory` / `postgres-snapshot`）由環境變數切換。
- **紙本往返**：`scripts/generate_la_worksheet.py` 產 A4 PDF（每人一頁、QR `PGD:<token>`）；`scripts/import_la_grades.py` 把掃描 CSV 寫回 `grades.db`。

---

## 2. 功能規格

### 2.1 Python 控制台（選單 1–13 + c）

| 選單 | 功能 | 關鍵規則 |
|---|---|---|
| 1 | 課堂互動加分 | 依日期/週次記錄 `daily_interactions`；預設分值來自 `settings.default_interaction_score` |
| 2 | 作業成績登記 | `assignments.category ∈ {assignment, worksheet}`；`lesson_date` 有請假紀錄 → 該學習單 **bypass**（不計 0 分，從分母排除） |
| 3 / 4 | 期中／期末考成績 | `exams.exam_type ∈ {midterm, final, workshop}`；`max_score` 由班級設定 |
| 5 | 查詢學生成績 | 六類加權總分（見 §4.4 公式） |
| 6 | 設定權重 | `grade_weights` 六類固定字串；權重**不要求總和 100**，總分除以實際存在的權重和 |
| 7 | 同步到 Excel | 多工作表 + live formulas（`services/export.py`） |
| 8 | 按週加分記錄 | 週次彙總 |
| 9 | 學期設定 | `semester_start_date`、`total_weeks ∈ {16,18}`；**學期鎖定**（§4.6） |
| 10 | Season AI Workflow 分組 | `groups` / `group_members`（手動調整標記 `is_adjusted`） |
| 11 | 班級統計 | 分布與缺漏 |
| 12 | 稽核日誌查詢 | `audit_log`（append-only，INSERT/UPDATE/DELETE + 新舊值 JSON） |
| 13 | 成績通知信 | SMTP（`NCNU_SMTP_USER/PASS`）；`email_log` 版本化去重（同版本不重寄） |
| c | 切換班級 | 持久化到 `settings.current_class_id` |

### 2.2 PaperGrade Web

| 路由 | 角色 | 功能 |
|---|---|---|
| `/student` | 學生 | 列出本人已公布的紙本與成績；輸入紙上分數 → 一致性比對 |
| `/p/[token]` | 學生 | 掃 QR 進入該張紙本的查詢頁；跨人 token → `404 TOKEN_NOT_FOUND`（與不存在相同，防列舉） |
| `/ta/scan` | 助教/教師 | 兩階段掃描：①紙本 QR ②Code128 分數碼；投影隱私模式（模糊 PII）；覆寫確認；版本衝突重讀 |
| `/ta/score-sheet` | 助教/教師 | A4 Code128 分數表列印頁（0–10 分，⌘P 直印） |
| `/m/*` | 助教/教師 | 手機 App：選評量 → 相機連續掃描 → 分數鍵盤即入帳；登分清單（缺登高亮）、輸出包（CSV、設定） |
| `/teacher` | 教師/助教 | 學習風險總覽：加權進度、缺漏、預警分級（高風險/需要關注/穩定） |
| `/teacher/gradebook` | 教師/助教 | 評量建立、權重設定（`course_category_weights`）、匯出快照 |
| `/teacher/governance` | 教師 | 課程鎖定、年級政策（`score_policy`）、改分審核佇列、補出席 |
| `/teacher/academic-operations` | 教師 | 成績公布（`results_state: draft → published`，版本化）、補考評量（`makeup_for_assessment_id`） |
| `/teacher/papers` | 教師 | 紙本生命週期：補印（supersede 舊版）、作廢（revoke） |
| `/teacher/templates` | 教師 | 課程範本（快速建立下一學期評量結構） |
| `/teacher/discrepancies` | 教師/助教 | 學生差異回報的逐張核對與結案 |
| `/audit` | 教師/助教 | `audit_events` 時間軸 + JSON diff |

### 2.3 寫入安全契約（所有成績寫入路徑）

1. `Idempotency-Key`（≤128 字元）：重送安全；同 key 不同 payload → `IDEMPOTENCY_MISMATCH`。
2. `expectedVersion` 樂觀鎖：版本不符 → 409，前端重新讀取。
3. 覆寫既有成績需明確 `confirmOverwrite` + 原因。
4. 改分超過課程閾值（`grade_change_approval_threshold`）→ 不直接入帳，轉 `grade_change_requests` 待審。
5. 每次變更寫 `audit_events`（actor、前後值、時間）。
6. 寫交易採 `SERIALIZABLE` + 全域 `pg_advisory_xact_lock`（正確性優先，刻意序列化）。

---

## 3. ER Model

### 3.1 Python 端（SQLite）

```mermaid
erDiagram
    users ||--o{ classes : "created_by"
    users ||--o{ daily_interactions : "recorded_by"
    users ||--o{ assignment_scores : "recorded_by"
    users ||--o{ exam_scores : "recorded_by"
    users ||--o{ attendance_records : "recorded_by"
    users ||--o{ audit_log : "changed_by"
    classes ||--o{ class_students : ""
    students ||--o{ class_students : ""
    classes ||--o{ grade_weights : "六類權重"
    classes ||--o{ daily_interactions : ""
    students ||--o{ daily_interactions : ""
    classes ||--o{ assignments : "assignment|worksheet"
    assignments ||--o{ assignment_scores : ""
    students ||--o{ assignment_scores : ""
    classes ||--o{ exams : "midterm|final|workshop"
    exams ||--o{ exam_scores : ""
    students ||--o{ exam_scores : ""
    classes ||--o{ attendance_records : "absent|late|leave"
    students ||--o{ attendance_records : ""
    classes ||--o{ groups : ""
    groups ||--o{ group_members : ""
    students ||--o{ group_members : ""
    classes ||--o{ email_log : "學號字串"

    users {
        int id PK
        text username UK
        text display_name
        text role "teacher|assistant"
    }
    classes {
        int id PK
        text name
        int year
        int semester "1|2"
        date semester_start_date
        int total_weeks "16|18"
        real midterm_max_score
        real final_max_score
        int created_by FK
    }
    students {
        int id PK
        text student_id UK "9位學號"
        text name
        text department
        text email
        text notes "不印在 PDF"
    }
    grade_weights {
        int id PK
        int class_id FK
        text category "interaction|worksheet|assignment|midterm|final|workshop"
        real weight "0-100"
    }
    assignments {
        int id PK
        int class_id FK
        text name
        real max_score
        real weight "類別內權重"
        text category "assignment|worksheet"
        date due_date
        date lesson_date "請假→bypass"
    }
    exams {
        int id PK
        int class_id FK
        text exam_type "midterm|final|workshop"
        real max_score
    }
    attendance_records {
        int id PK
        text record_type "absent|late|leave"
        int week_number
    }
    audit_log {
        int id PK
        text table_name
        int record_id
        text action "INSERT|UPDATE|DELETE"
        text old_value "JSON"
        text new_value "JSON"
        int changed_by FK
    }
    email_log {
        int id PK
        int class_id
        text student_id "學號字串"
        text status "sent|failed"
        int version "V1/V2 去重"
    }
```

另有 `settings`（key-value：current_class_id、default_interaction_score、excel 路徑）與 `schema_migrations`（version 閘門）。

### 3.2 Web 端（PostgreSQL）

```mermaid
erDiagram
    app_users ||--o{ course_memberships : ""
    courses ||--o{ course_memberships : ""
    app_users ||--o| external_identities : "OIDC 綁定"
    app_users ||--o| user_credentials : "scrypt"
    app_users ||--o{ web_sessions : "opaque session"
    courses ||--o{ course_templates : ""
    courses ||--o{ assessments : ""
    course_templates ||--o{ assessments : "created_from"
    courses ||--o{ paper_instances : ""
    assessments ||--o{ paper_instances : ""
    app_users ||--o{ paper_instances : "student_user"
    paper_instances |o--o| paper_instances : "superseded_by"
    courses ||--o{ grades : ""
    assessments ||--o{ grades : ""
    app_users ||--o{ grades : "student_user"
    grades ||--o{ grade_change_requests : "待審改分"
    courses ||--o{ discrepancy_reports : ""
    paper_instances ||--o{ discrepancy_reports : ""
    courses ||--o{ audit_events : ""
    courses ||--o{ scan_events : ""
    paper_instances ||--o{ scan_events : ""
    courses ||--o{ attendance_records : ""
    courses ||--o{ course_category_weights : ""
    courses ||--o{ interaction_records : ""
    courses ||--o{ export_snapshots : ""
    courses ||--o{ student_groups : ""
    student_groups ||--o{ student_group_members : ""

    app_users {
        text id PK
        text username UK "local 登入"
        text role "student|assistant|teacher"
        text display_name
    }
    courses {
        text id PK
        boolean grade_lock_on_save
        double grade_change_approval_threshold
        boolean is_locked "課程鎖定"
        int policy_version
        text timezone "Asia/Taipei"
    }
    assessments {
        text id PK
        text code UK "課程內"
        text title
        double max_score
        double paper_max_score "紙本分制換算"
        date lesson_date
        text makeup_for_assessment_id FK "補考"
        text score_policy
        text results_state "draft|published"
        int publication_version
        boolean locked
    }
    paper_instances {
        text id PK
        text token_lookup_hash UK "HMAC"
        text token_ciphertext "AES-256-GCM"
        text token_hint "前4碼"
        int version
        text status "active|revoked|superseded"
    }
    grades {
        text id PK
        double score "NULL=missing"
        text status "normal|missing"
        int version "樂觀鎖"
    }
    grade_change_requests {
        text id PK
        text requested_by FK
        text status "pending|approved|rejected"
        double requested_score
        text reason
    }
    discrepancy_reports {
        text id PK
        text student_paper_score
        text status "open|resolved"
        text resolved_by FK
    }
```

另有 `idempotency_records`（key→response 重放）、`rate_limit_windows`、`legacy_migration_runs`（SQLite→PG 遷移溯源）、`schema_migrations`。

### 3.3 Token 契約（三方等價）

`scripts/papergrade_tokens.py` ↔ `papergrade-web/lib/domain/token.ts` ↔ `papergrade-demo/app.js`（已棄用，保留對照）：

- 字元集 `23456789ABCDEFGHJKLMNPQRSTUVWXYZ`（32 碼，無 0/O/1/I/L）
- 主體 10 碼 + 1 碼 generalized-Damm 檢查碼；QR payload = `PGD:<token>`
- 固定向量守門：legacy `9R9JDGW…`（7 碼）與 current `7K9M3QW2XAR`（11 碼）
- 儲存端：token 以 HMAC lookup hash + AES-256-GCM 加密落庫；**QR 內不含姓名/學號/評量 ID**

---

## 4. 流程圖

### 4.1 紙本往返（端到端）

```mermaid
sequenceDiagram
    autonumber
    participant T as 教師
    participant W as PaperGrade Web
    participant S as 學生（紙本）
    participant A as 助教（掃描）
    T->>W: 建立評量（max_score、paper_max_score）
    T->>S: 印發 A4 學習單（每人一頁、QR PGD:token）
    S->>S: 紙上作答並寫分數
    A->>W: /ta/scan 或 /m：掃 QR（定位 paper）
    A->>W: 掃 Code128 分數碼（或鍵盤 wedge／分數鍵盤）
    W->>W: ownership／版本／覆寫／治理閾值檢查
    W-->>A: 寫入 grades（version+1）＋ audit_events ＋ scan_events
    S->>W: /student 或 /p/token 核對已公布成績
    S->>W: 不一致 → discrepancy_report
    T->>W: 逐張核對 → resolve（必要時走改分審核）
```

### 4.2 兩階段掃描登分（含所有閘門）

```mermaid
flowchart TD
    A[掃紙本 QR token] --> B{token 有效且屬於本人?}
    B -- 否 --> B404[404 TOKEN_NOT_FOUND<br/>與不存在相同，防列舉]
    B -- 是 --> C{paper.status?}
    C -- superseded/revoked --> C410[410 已補印/已作廢]
    C -- active --> D[掃 Code128 分數碼]
    D --> E{分數在 paper_max_score 內?}
    E -- 否 --> E422[422 驗證失敗]
    E -- 是 --> F{已有成績?}
    F -- 是 --> G{帶 confirmOverwrite?}
    G -- 否 --> G409[409 需覆寫確認＋原因]
    G -- 是 --> H
    F -- 否 --> H{expectedVersion 相符?}
    H -- 否 --> H409[409 版本衝突，重新讀取]
    H -- 是 --> I{|新分-舊分| > 課程審核閾值?}
    I -- 是 --> J[grade_change_request 待審<br/>原成績不變]
    I -- 否 --> K[SERIALIZABLE 交易寫入<br/>grade version+1 ＋ audit_event]
    K --> L[回傳成功＋新版本號]
```

### 4.3 改分審核狀態機

```mermaid
stateDiagram-v2
    [*] --> pending: 助教改分超過閾值
    pending --> approved: 教師核准（套用新分、version+1）
    pending --> rejected: 教師駁回（原成績不變）
    pending --> pending: 同 grade 只允許一筆 pending（unique index）
```

### 4.4 總分計算（全系統唯一公式）

```mermaid
flowchart TD
    A[六類：interaction worksheet assignment midterm final workshop] --> B{該類別在班級有項目?}
    B -- 無任何項目 --> C[權重從分母排除 None]
    B -- 有 --> D{學生缺該項?}
    D -- 有成績 --> E[計入分子]
    D -- 缺 --> F[計 0 分 0 ≠ None]
    D -- 學習單 lesson_date 有請假 --> G[bypass：該項從分母排除]
    C & E & F & G --> H[總分 = Σ 得分×權重 ÷ Σ 實際存在權重]
```

> `None`（班級沒有此類）與 `0`（學生沒交）語義不同且不可互換；權重不要求總和 100。

### 4.5 紙本生命週期

```mermaid
stateDiagram-v2
    [*] --> active: 印發
    active --> superseded: 補印（新 version 取代，superseded_by 連結）
    active --> revoked: 作廢（原因記錄）
    superseded --> [*]
    revoked --> [*]: 掃描時回 410
```

### 4.6 學期／課程鎖定

- Python：`semester_lock` 為寫入閘門，所有成績寫入路徑先 `_ensure_semester_unlocked()`，鎖定時拋 `SemesterLockedError`。
- Web：`courses.is_locked` → 所有寫入回 `COURSE_LOCKED`（423）；`assessments.locked` → `GRADE_LOCKED`（423）。

### 4.7 認證（三模式）

```mermaid
flowchart LR
    R[請求] --> M{PAPERGRADE_AUTH_MODE}
    M -- demo --> D[右上角切換身分 cookie<br/>僅隔離展示站 ALLOW_DEMO_AUTH]
    M -- local --> L[學號/帳號 + scrypt 憑證<br/>web_sessions opaque token]
    M -- oidc --> O[學校 IdP + PKCE<br/>external_identities 綁定]
    L & O --> G[套 section layout 的 requireRoles 守門<br/>未登入 → /api/auth/login?returnTo=…]
```

---

## 5. 非功能規格

| 面向 | 規格 |
|---|---|
| 防列舉 | _foreign token 與不存在回相同 404_ |
| 冪等 | `Idempotency-Key` 記錄 response 重放 |
| 競態 | `expectedVersion` 樂觀鎖 + SERIALIZABLE + advisory lock |
| 稽核 | append-only `audit_events` / `audit_log`，含 actor 與前後值 |
| 限流 | `rate_limit_windows` → 429 + `retry-after` |
| Host 安全 | `PAPERGRADE_ALLOWED_HOSTS` 白名單（預設 loopback）→ 400 `INVALID_HOST`；CSRF：有 `Origin` 必須等於自身 origin |
| PII | QR 不含姓名/學號；token 加密落庫；投影隱私模式模糊 PII |
| 列印 | A4 210×297mm；Code128 分數表與學習單 PDF 單位為 mm |
| CI | 六 job：python（hard）、python-lint（advisory）、web（typecheck+vitest+build）、postgres-integration、token-parity、ui-smoke（22 路由×身分） |
| 測試基線 | pytest 224；vitest 107；Playwright smoke 22 |
