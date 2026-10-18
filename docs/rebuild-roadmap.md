# PaperGrade 暑假重做 Roadmap

狀態：Draft v0.1  
日期：2026-06-29

## 1. 目標

在暑假期間將現有 `grade-management-system` 重做為 PaperGrade。第一階段以管理學課程為真實資料與測試場景，完成 Web-first 成績管理與 QR 紙本登分流程。

## 2. 開發原則

1. 先規格，後實作。
2. 先替代舊系統，再擴充 QR。
3. 先 QR 定位與手動登分，不先做 OMR。
4. 所有資料遷移要可重跑。
5. 每個階段都要有可 demo 的成果。
6. 紙本 workflow 要用實際列印測試驗證。

## 3. 8 週計畫

### Week 1：需求、資料模型、技術決策

產出：

- `docs/product-requirements.md`
- `docs/system-architecture.md`
- `docs/data-model.md`
- `docs/qr-paper-workflow.md`
- `docs/migration-from-grade-tui.md`
- 技術棧 final decision
- ERD draft

驗收：

- 能解釋新系統與舊系統的資料 mapping。
- 能畫出 QR 紙本流程。
- 能定義第一版不做哪些事。

### Week 2：專案骨架與資料庫

產出：

- 新 PaperGrade repo 或 monorepo 子目錄。
- Web app skeleton。
- DB schema。
- ORM setup。
- Auth stub。
- Seed script。

驗收：

- 本機可以啟動 Web UI。
- 可以建立 course / student / assessment。
- 可以用 seed data 建立管理學基本資料。

### Week 3：舊資料 migration

產出：

- Migration script。
- 管理學 53 人匯入。
- assignments / exams 匯入。
- scores 匯入。
- validation report。

驗收：

- count validation 通過。
- 抽樣學生成績與舊系統一致。
- 請假 bypass 測試通過。

### Week 4：Web 成績管理 MVP

產出：

- 課程 dashboard。
- 學生列表。
- 評量列表。
- 成績輸入頁。
- 權重設定。
- 總成績計算。
- Audit log。

驗收：

- 可以不用 CLI 完成基本登分。
- 可以查學生完整成績。
- 可以修改成績並留下 audit event。

### Week 5：QR token 與 paper instance

產出：

- Paper set。
- Paper instance。
- Paper page。
- QR token service。
- `/p/[token]` resolve page。
- 掃 token 進入登分頁。

驗收：

- 可為管理學某 assessment 產生 53 個 QR token。
- 掃 QR 可正確定位學生與評量。
- 重複掃描會警告。

### Week 6：PDF 產生與紙本版面

產出：

- Label sheet PDF。
- Cover sheet PDF。
- Per-page QR PDF template。
- Roster checklist。
- 測試頁。

- Emergency Label Mode。
- Cover Sheet / Cover Strip Mode。
- PDF first-page overlay preview。
- source file hash 與 manifest CSV。

驗收：

- 可實際列印。
- 原生手機相機可掃。
- 系統 scanner 可掃。
- QR 不被裁切。
- 分組符號黑白列印可辨識。

### Week 7：手機掃描 UX 與收卷狀態

產出：

- Mobile scanner page。
- Continuous scan mode。
- Collected / missing / graded 狀態。
- 缺漏名單。
- 補印與作廢流程。

驗收：

- 助教可用手機連續掃描 10 份紙本。
- 可以產生未收卷名單。
- 已作廢紙本不能登分。

### Week 8：匯出、文件、Dry Run

產出：

- XLSX / CSV export。
- 操作手冊。
- 管理學 dry run。
- 問題清單。
- 下一階段 OMR / scan archive plan。

驗收：

- 用管理學資料完整跑一次：建立 assessment、產生紙本、掃 QR、登分、匯出。
- 老師/助教流程比舊 CLI 更順。

## 4. Optional Week 9-10

### 掃描歸檔 PoC

- 上傳掃描 PDF。
- 切頁。
- 解 QR。
- 歸檔到 paper_page。

### OMR PoC

- OMRChecker 測試。
- SDAPS / AMC 研究。
- 選擇題答案卡 prototype。

## 5. 里程碑

| Milestone | 內容 | 狀態 |
|---|---|---|
| M1 | 規格完成 | Draft |
| M2 | Web skeleton | Pending |
| M3 | 管理學 migration | Pending |
| M4 | Web 登分可用 | Pending |
| M5 | QR 掃描登分可用 | Pending |
| M6 | PDF 列印可用 | Pending |
| M7 | 手機連續掃描可用 | Pending |
| M8 | 管理學 dry run 完成 | Pending |

## 6. 風險與緩解

### 6.1 QR 印刷失敗

緩解：Week 6 做測試頁，測不同尺寸與印表機。

### 6.2 Scope creep

緩解：第一版不做 OMR、匿名評分、完整 LMS sync。

### 6.3 Migration 不一致

緩解：建立 validation report 與抽樣比對。

### 6.4 手機相機權限與 HTTPS

緩解：實際部署需 HTTPS，本機可用 localhost 或 tunnel。

### 6.5 舊成績公式被改壞

緩解：把舊系統公式寫成測試案例，migration 後比對。

## 7. 第一個 Sprint 建議任務

1. 決定 repo 位置。
2. 決定 Next.js + DB stack。
3. 建立 ERD。
4. 建立 schema migration。
5. 寫管理學 seed/migration dry run。
6. 做第一版 `/p/[token]` mock。

## 8. 參考資料

- Product requirements: `docs/product-requirements.md`
- System architecture: `docs/system-architecture.md`
- Data model: `docs/data-model.md`
- QR paper workflow: `docs/qr-paper-workflow.md`
- Migration spec: `docs/migration-from-grade-tui.md`
