# PaperGrade 系統架構規格

狀態：Active v0.2  
日期：2026-07-16

## 1. 架構目標

新版系統要從現有 Python Console CLI 重構為 Web-first 系統，支援桌機管理與手機掃描登分。架構重點是將 domain logic、QR paper workflow、成績計算、匯出與稽核拆成清楚模組。

## 2. 建議技術棧

### 2.1 推薦方案

| 層級 | 技術 |
|---|---|
| Frontend | Next.js App Router |
| Backend | Next.js Route Handlers 或 Hono API |
| DB | PostgreSQL，開發期可 SQLite/Turso |
| ORM | Prisma 或 Drizzle |
| Auth | Google OAuth，開發期可 local admin |
| QR generation | qrcode / qr-code-styling |
| QR scanning | ZXing browser 或 jsQR |
| PDF generation | Playwright HTML to PDF |
| XLSX export | SheetJS 或 ExcelJS |
| File storage | Local filesystem，未來 S3/R2 |
| Background jobs | BullMQ / Inngest / simple queue |

### 2.2 為什麼不直接延伸舊 Python CLI

舊系統已驗證 domain，但不適合直接擴充 QR 與 Web：

1. `console.py` 集中處理互動流程，難以多人協作。
2. 沒有 Web / mobile UI。
3. 沒有 PDF / QR / scanner 模組。
4. 單人 CLI 固定 `user_id=1`，權限與 audit 不完整。
5. SQLite local DB 不適合長期多人同時使用。

因此新版應重寫架構，但遷移舊資料與規則。

## 3. 高階架構

```text
Browser Web UI
  |-- Teacher desktop UI
  |-- TA mobile scanner UI
  |-- Grader UI
  |-- Student self-verification UI

API Layer
  |-- Auth API
  |-- Course API
  |-- Assessment API
  |-- Paper API
  |-- Grade API
  |-- Export API
  |-- Scan API
  |-- Template API
  |-- Risk API

Domain Services
  |-- CourseService
  |-- EnrollmentService
  |-- AssessmentService
  |-- PaperService
  |-- QRTokenService
  |-- GradeService
  |-- AttendanceService
  |-- ExportService
  |-- AuditService
  |-- TemplateService
  |-- RiskService

Persistence
  |-- PostgreSQL
  |-- File storage

Background Jobs
  |-- PDF generation
  |-- XLSX export
  |-- Scan PDF processing
  |-- Email notification
```

## 4. 模組分層

### 4.1 UI Layer

頁面：

- `/courses`
- `/courses/[courseId]`
- `/courses/[courseId]/students`
- `/courses/[courseId]/groups`
- `/courses/[courseId]/assessments`
- `/assessments/[assessmentId]`
- `/assessments/[assessmentId]/papers`
- `/scan`
- `/p/[token]`
- `/student/grades`
- `/teacher/alerts`
- `/templates`
- `/exports`

### 4.2 API Layer

API 應該保持 thin controller，只做：

- auth check。
- input validation。
- 呼叫 domain service。
- 回傳 DTO。

### 4.2.1 API 認證與錯誤格式

認證規則（D1：未登入者看不到任何 token 資訊；2026-07-16 擴充學生 ownership 分支）：

- `/p/[token]` 頁面與 `GET /api/qr/resolve`：**一律要求已登入**。授權成立的唯一情況為：(a) token 所屬 paper instance 的學生本人；(b) 該課程角色 ≥ assistant；(c) 被 `grader_assignments` 指派該 assessment 的 grader。**沒有公開模式、沒有只靠 token 的極簡資訊模式。**
- 學生分支只回傳已公布的本人評量、滿分、系統分數與更新時間，不回傳內部備註、他人成績或登分操作；教職員分支依角色回傳登分需要的 DTO。
- 未登入 → 401，導向登入頁。
- 已登入但不是 paper owner、該課程教職員或被指派 grader → 一律回 **404 `TOKEN_NOT_FOUND`**，與 token 不存在完全相同（DD-4：防止跨學生／跨課程 token 枚舉）。403 只保留給已確認是課程成員、但操作權限不足且不會洩漏新資源存在性的情境。
- `POST /api/grades`：只允許授權教職員，且須攜帶 `expected_version`（optimistic lock）與 `Idempotency-Key` header——同一 (token, actor, key) 重送回傳相同結果、只產生一筆 grade_event。學生不可寫入成績，只能建立 discrepancy report。

錯誤回應格式（所有 API 統一）：

```json
{ "error": { "code": "...", "message": "...", "details": {} } }
```

| code | HTTP | 情境 |
|---|---|---|
| UNAUTHENTICATED | 401 | 未登入 |
| FORBIDDEN | 403 | 課程成員但角色不足 / grader 未被指派 |
| TOKEN_NOT_FOUND | 404 | token 不存在，或請求者非課程成員（DD-4） |
| TOKEN_REVOKED / TOKEN_SUPERSEDED | 410 | token 已作廢／已被補印取代 |
| VERSION_CONFLICT | 409 | optimistic lock 版本不符；details 含目前值、最後寫入者姓名與時間 |
| PENDING_REQUEST_EXISTS | 409 | 該成績已有 pending 改分申請 |
| COURSE_LOCKED / GRADE_LOCKED | 423 | 學期鎖定／成績鎖定（T1） |
| RATE_LIMITED | 429 | 超過 resolve 速率限制 |

安全基線：

- Rate limit：`/api/qr/resolve` 10 次/分/IP + 60 次/分/使用者；觸發時寫 `scan_events(action='rate_limited')`。
- 掃描頁 session timeout 5 分鐘（S2，防手機遺失／被動手）；覆寫既有成績需 PIN 或明確二次確認。
- QR token 採高熵隨機 opaque identifier；複雜 token 只是 defense in depth，ownership/RBAC 必須在每個請求重新驗證。

### 4.3 Domain Service Layer

所有規則放這層：

- 成績計算。
- 請假 bypass。
- paper instance 生成。
- QR token 作廢與補印。
- 權重計算。
- audit log。

### 4.4 Persistence Layer

由 ORM 控制。禁止 UI 或 API 直接拼 SQL 查複雜規則。

## 5. Domain Service 職責

### 5.1 CourseService

- 建立課程。
- 更新學期設定。
- 鎖定與解鎖學期。
- 取得課程 dashboard。

### 5.2 EnrollmentService

- 匯入學生。
- 管理修課狀態。
- 指派課程分組。
- 指派紙本分堆組。

### 5.3 AssessmentService

- 建立作業、學習單、考試。
- 設定滿分、權重、日期、lesson date。
- 取得評量進度。

### 5.4 PaperService

- 建立 paper set。
- 產生 paper instance。
- 產生 paper page。
- 補印。
- 作廢。
- 標記 printed / collected / graded。

### 5.5 QRTokenService

- 產生短 token。
- 查 token。
- revoke token。
- 防止 token collision。
- 控制 token scope。

### 5.6 GradeService

- 手動登分。
- 更新分數。
- 缺交、缺考、請假處理。
- 計算總成績。
- 維持舊系統 `StudentGradeSummary.with_total()` 的語意（正式演算法與 worked example 見 data-model §12、§13）。
- 補考有效成績解析（score_policy：replace / max / latest，data-model §12.4）。
- 成績寫入閘門：course lock → grade lock（T1）→ threshold（T2）→ version check（data-model §12.5）。
- grade_change_requests 生命週期（建立、核准、駁回、版本漂移自動 superseded）。
- optimistic lock 衝突呈現（409 body 含對方寫入者姓名/分數/時間）。
- 紅字旗標計算：midterm / final / workshop **原始分 < 60**（與 max_score、百分比、總成績無關），供 UI 與匯出使用。

### 5.7 AttendanceService

- 記錄 absent、late、leave。
- 判斷 lesson date bypass：提供 `isExcused(enrollmentId, assessmentId)` 導出檢查——`assessments.lesson_date` 非 NULL 且同日有 `leave` 紀錄即為 excused（僅 leave 觸發）。
- bypass 為**讀取時導出**，具回溯性：請假紀錄後補登，先前已登的分數自動變為 bypass；不依賴人工標記（DD-6，對齊舊系統 `grade.py:500-544` 的 NOT EXISTS JOIN 語意）。

### 5.8 ExportService

- CSV。
- XLSX。
- 舊格式相容匯出。
- 多工作表匯出。

### 5.9 AuditService

- 記錄所有資料變更。
- 查詢 actor、時間、資料表、record id。


### 5.10 DocumentProcessingService

處理老師臨時提供的 Word/PDF 學習單。此服務的目標不是完美重排版，而是快速、安全地產生可識別紙本。

職責：

- 上傳 source document。
- 計算 file hash。
- DOC/DOCX 轉 PDF。
- inspect PDF page size、rotation、encryption、page count。
- 產生 overlay preview。
- stamp PDF with QR / token。
- 產生 Emergency Label Sheet。
- 產生 Cover Sheet / Cover Strip。
- 產生 manifest CSV。
- 標記 layout risk level。

技術路線：

| 任務 | 可用技術 |
|---|---|
| DOCX 轉 PDF | LibreOffice / soffice headless worker |
| PDF 檢查 | pypdf / PyMuPDF |
| PDF stamp / overlay | pypdf merge_page 或 PyMuPDF show_pdf_page / insert_image |
| QR / label PDF | ReportLab、Playwright HTML to PDF、或前端 HTML template |
| manifest | CSV / JSON |

臨時文件決策：

```text
< 15 分鐘：DocumentProcessingService 不處理原檔，只產 label / cover
15-30 分鐘：可嘗試 cover 或 first-page overlay preview
> 30 分鐘：可嘗試 per-page overlay
```

風險控制：

1. Word 轉 PDF 後必須 preview。
2. overlay 模式未 preview approval 不得 approved_for_print。
3. 滿版 PDF、掃描 PDF、混合頁面尺寸時預設 fallback label / cover。
4. 每次輸出都產生 manifest CSV。

### 5.11 TemplateService

- 管理 template draft、immutable published version、archive 與 provenance。
- 驗證評量、類別權重、預警門檻、paper layout 與 score barcode scale 的 schema。
- 套用前產生 dry-run diff；套用時複製為 course-owned snapshot，不以外鍵動態讀取來源 template 的可變內容。
- 記錄建立、發布、套用與課程覆寫事件，讓不同老師能安全重用又不互相影響。

### 5.12 RiskService

- 從已公布成績、缺交／缺考、完成率與近期趨勢產生可解釋的 warning facts。
- 第一版採版本化規則集，不使用無法說明原因的黑箱分類；每個結果包含 `rule_id`、門檻、觸發資料、嚴重度與資料新鮮度。
- 支援老師確認、暫緩、指派跟進與結案；預警本身不得自動修改成績或對學生作成處分。
- 所有規則版本與老師介入狀態進 audit，方便檢查誤報與偏差。

## 6. 權限模型

### 6.1 角色

- owner
- teacher
- assistant
- grader
- viewer
- student（由 enrollment ownership 導出，不是教職員 role）

### 6.2 權限表

| 功能 | owner | teacher | assistant | grader | viewer | student |
|---|---|---|---|---|---|---|
| 建立課程 | yes | yes | no | no | no | no |
| 匯入學生 | yes | yes | yes | no | no | no |
| 建立 assessment | yes | yes | yes | no | no | no |
| 建立補考（makeup）assessment | yes | yes | no | no | no | no |
| 產生紙本 | yes | yes | yes | no | no | no |
| 開啟 /p/[token] 與 resolve | yes | yes | yes | limited* | no | own published only** |
| 掃 QR 登分 | yes | yes | yes | limited* | no | no |
| 回報紙本／系統分數不一致 | yes | yes | yes | no | no | own only |
| 檢視／處理預警 | yes | yes | limited | no | view only | own published summary |
| 管理／套用 Template | yes | yes | no | no | no | no |
| 解鎖已鎖定成績（T1） | yes | yes | no | no | no | no |
| 核准／駁回改分申請（T2） | yes | yes | no | no | no | no |
| 設定課程開關（T1/T2）與權重 | yes | yes | no | no | no | no |
| 作廢／補印 token | yes | yes | 申請 | no | no | no |
| 修改權重 | yes | yes | no | no | no | no |
| 匯出成績 | yes | yes | yes | no | view only | own only |
| 鎖定學期 | yes | yes | no | no | no | no |

\* limited = 僅限 `grader_assignments`（data-model §6.4）指派給該 grader 的 assessment；未指派的 token 一律回 404（防枚舉）。

\** own published only = token 對應 paper instance 的 `student_id` 必須屬於目前登入者，且 grade 已公布；不符時一律回與 token 不存在相同的 404。

## 7. 錯誤處理與併發

### 7.1 錯誤格式與閘門順序

- 統一錯誤 envelope 與錯誤碼表見 §4.2.1。
- 成績寫入閘門順序（data-model §12.5）：course lock → grade lock（T1）→ threshold（T2）→ version check → 寫入。任一層擋下時回對應錯誤碼，不再往下檢查。

### 7.2 併發衝突契約

- 兩位 TA 併發寫同一筆成績：後寫者收到 409 `VERSION_CONFLICT`，response `details` 必含 `{ current_score, current_status, last_actor_name, last_written_at }`，前端據此渲染衝突對話框（選項：重載後重試／放棄）。
- 同一成績已有 pending 改分申請：409 `PENDING_REQUEST_EXISTS`，details 含申請人與時間。

### 7.3 掃描端防護

- 同裝置 1.5 秒 debounce（client）+ server 冪等 key（§4.2.1）。
- token check digit 驗證失敗 → **擋存**，要求重掃或重新輸入（不得僅警告放行）。
- 鏡頭同框偵測到多個 QR → 警告並要求單一紙本入框。

### 7.4 Presenter Mode（S7）

- 掃描登分 UI 需提供 presenter mode：投影或共享螢幕時遮蔽分數與他人資訊，僅顯示目前掃描對象的姓名確認資訊。

## 8. QR 掃描流程架構

```text
User scans QR
  -> Browser decodes token
  -> GET /api/qr/resolve?token=...
  -> Auth check: session + (paper owner OR course role >= assistant OR assigned grader)
  -> QRTokenService resolves token (active? revoked? superseded?)
  -> PaperService loads paper page and instance
  -> If student owner: return published self-verification DTO only
  -> If authorized staff: GradeService loads/creates grade draft
  -> Staff scanner enters WAITING_SCORE and accepts validated score barcode
  -> GradeService writes with expected_version + Idempotency-Key
  -> AuditService links scan event, score code and grade event
```

## 9. PDF 產生流程架構

```text
Teacher creates paper set
  -> PaperService creates instances and pages
  -> QRTokenService creates tokens
  -> Render HTML template
  -> Playwright prints PDF
  -> Store file
  -> Mark paper set generated
```

## 10. 掃描 PDF 歸檔的未來架構

```text
Upload scanned PDF
  -> Split pages
  -> Decode QR per page
  -> Match page token
  -> Attach image/PDF page to paper_page
  -> Detect missing pages
  -> Generate scan report
```

第一版先不做，但 schema 要預留 `scan_file_id` 與 `scan_events`。

## 11. 部署模式

### 11.1 開發期

- Local Next.js。
- SQLite 或 local PostgreSQL。
- Local file storage。
- 管理學 seed data。

### 11.2 實際使用期

- 可部署到 VPS / Railway / Fly.io / Render。
- PostgreSQL。
- Cloudflare R2 或 S3。
- HTTPS required for mobile camera scanning。

## 12. 測試策略

### 12.1 Unit Tests

- 成績計算（含 with_total 分母語意、data-model §13 worked example 五組斷言）。
- 請假 bypass（含回溯案例）。
- 補考有效成績（score_policy 三種）。
- token 生成與 check digit。
- paper instance 生成。
- 權限判斷（含 grader_assignments、DD-4 的 404 語意）。
- T1/T2 閘門與 grade_change_requests 流程。

### 12.2 Integration Tests

- 匯入舊 DB。
- 建立 assessment。
- 產生 paper set。
- 掃 token 登分。
- 匯出 XLSX。

### 12.3 Manual Tests

- 實際列印 QR。
- 手機掃描。
- 黑白影印。
- 裁切安全範圍。
- 連續登分。

## 13. 參考資料

- 現有系統：`/Users/bs10081/Developer/grade-management-system`
- Current CLI entrypoint：`grade_tui.console:main`
- Gradescope labeled printouts: https://guides.gradescope.com/hc/en-us/articles/23589009565709-Managing-Scans-for-Exam-Quiz-Assignments
- Crowdmark administered assessment: https://www.crowdmark.com/help/creating-an-administered-assessment/
- QR Code quiet zone: https://www.qrcode.com/en/howto/code.html
