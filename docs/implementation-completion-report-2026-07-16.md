# PaperGrade Web Application 完成與驗證報告

日期：2026-07-16  
判定範圍：使用者原始三項需求、可在本機／staging 重現的安全與資料完整性  
判定：**Application 功能與交付文件完成；production acceptance 仍需校方外部 gate。**

## 1. 原始需求追蹤

| 原始需求 | 實作證據 | 驗證證據 | 判定 |
|---|---|---|---|
| 學術論文等級計畫書、QR 設計理由、替代方案與文獻 | `papergrade-web-application-proposal.md`、`research-and-literature-review.md`、`system-architecture.md`、`data-model.md`、`web-application-implementation-spec.md` | 文件含研究問題、替代方案、威脅模型、引用來源、分期 gate 與驗收矩陣 | 完成 |
| 學生掃自己 QR 查成績且只能讀本人 | `/student`、`/p/[token]`、student paper APIs、publication contract、discrepancy workflow | ownership／404 防枚舉、未公布防洩漏、跨學生負向測試；瀏覽器 E2E 已驗證公布／撤回後顯示 | 完成 |
| 助教先掃 paper QR、再掃 A4 Code128 分數 | `/ta/scan`、`/ta/score-sheet`、`BarcodeDetector` progressive camera、keyboard-wedge fallback | token/check digit、score code、角色授權、max score、覆寫確認、version conflict、idempotency、debounce 測試 | 完成 |
| 老師掌握成績與風險 | `/teacher`、資料品質佇列、`/teacher/governance`、`/teacher/academic-operations`、`/teacher/gradebook` | 可解釋 deterministic risk、raw exam < 60、missing、leave bypass、改分審核與 publication E2E | 完成 |
| 高度模組化、不同課程建立／套用 Template | repository/domain/API/UI 分層，course-scoped templates，版本條件套用並批次建立 papers | template 建立、權限、stale version、idempotent apply、每生 random token 與 PostgreSQL rollback 測試 | 完成 |

## 2. 本次完成的資料與治理缺口

### 2.1 舊版公式完全相容

- 分類內公式：`SUM(percent × item_weight) / SUM(item_weight)`。
- 缺交／缺考計 0；核准 leave 依 `lessonDate` 回溯排除分子與分母。
- interaction 直接累積為 0–100 量綱，不做 max score 轉換。
- 總成績：`SUM(category_score × course_weight) / SUM(present_category_weight)`。
- 權重可合計為 70、100、120 或其他值，不強制正規化為 100。
- midterm／final／workshop 以有效原始分數 `< 60` 產生獨立警示，不與百分制總成績混淆。

### 2.2 權重治理與教師匯出

- 六分類權重有 optimistic version、course lock、Idempotency-Key 與 old/new audit。
- `/teacher/gradebook` 明示實際分母語意並可一次更新全部類別。
- CSV 使用 UTF-8 BOM、Excel formula injection 防護、台北課程時區檔名。
- 每次匯出保存 export ID、SHA-256、row count、category-weight versions、assessment publication versions 與 grade versions。
- API 回 `private, no-store`、`nosniff`、UTF-8 filename 與 checksum headers。

### 2.3 真實 SQLite 遷移

來源 `data/grades.db` SHA-256：

```text
66d52d1e6ec0c660d736d232234079aabf66ef31c69b7bd3509e8b0188edfae3
```

read-only dry-run 已核對：

| 項目 | 數量 |
|---|---:|
| 學生 | 53 |
| 課程 | 1 |
| 分組／組員 | 10 / 53 |
| assignments／exams | 9 / 3 |
| assignment／exam grades | 450 / 149 |
| interactions／attendance | 267 / 18 |
| legacy audit | 199 |
| 新 paper instances | 636 |

53 / 53 位學生由來源演算法與 Web domain calculator 分別重算，mismatch = 0。Plan 不含 raw paper token；apply 時才產生 random token 並以 AES-256-GCM／HMAC-SHA-256 落盤。Source SHA、canonical plan checksum、course ID 或學號衝突皆會拒絕；transaction 只有在 row counts 與逐生總成績再次通過後才 commit。

唯一資料 warning：worksheet 與 workshop 在舊資料有項目但沒有 `grade_weights` row。依舊版語意保留 0 權重，不擅自補值。

## 3. 最終自動化與 E2E 證據

| 檢查 | 結果 |
|---|---|
| PaperGrade Web Vitest | 14 files、60 tests passed |
| 舊 Python TUI regression | 184 passed |
| TypeScript | `tsc --noEmit` passed |
| Next.js production build | 37 routes/pages generated |
| Dependency audit | 0 vulnerabilities |
| Docker Compose configuration | passed |
| Git whitespace | `git diff --check` passed |
| SQLite migration dry-run | 53 students、0 mismatch |
| PostgreSQL schema import integration | 54 users、12 assessments、599 grades、636 encrypted papers passed |
| Browser E2E | teacher weight 50 → 120、dashboard immediate recompute、CSV export proof passed |
| CSV protocol | HTTP 200；BOM `efbbbf`；header SHA-256 = file SHA-256；Taipei date passed |

## 4. Production acceptance 外部 gate

以下不再是缺少 Application code，但在接觸真實學生成績前仍須由校方或部署環境完成：

1. 以校方 OIDC provider 做真實 issuer／subject identity binding 與負向權限驗收。
2. 以目標 iOS／Android、兩款掃描槍與實際印表機做 10／50／100 份長時間 dry run、低墨與低光測試。
3. 在隔離 PostgreSQL 上執行正式 migration `--apply`，由資料負責人簽核 warning、counts 與抽樣紙本。
4. 執行真實 backup restore drill，記錄 RTO、checksum、token key version 與 reconciliation。
5. 定稿 retention、申訴調閱、預警通知責任與 incident response 政策。

因此可將目前版本交付為完整的本機／staging Web Application；在上述 gate 完成前，不標示為校方 production-ready。
