# PaperGrade 產品需求規格書

狀態：Active v0.2  
日期：2026-07-16  
來源專案：`/Users/bs10081/Developer/grade-management-system`

## 1. 產品定位

PaperGrade 是一套以紙本課程評量為核心的成績管理系統。它不是單純的 gradebook，而是處理「課程名單、紙本作業/考卷、QR Code 定位、成績輸入、掃描歸檔與匯出」的完整 workflow。

第一版聚焦單一課程「管理學」，之後抽象化為多課程、多教師、多助教平台。

## 2. 背景與問題

目前現有系統為 Python Console CLI，已能支援管理學課程的日常登分，但不支援 QR Code、Barcode、PDF 列印、手機掃描、Web UI 與多人協作。

現有管理學課程資料顯示：

- 課程：管理學，2026 第 2 學期。
- 學生數：53 人。
- 分組：10 組，每組 5 到 6 人。
- 評量項目：9 個 assignment/worksheet、3 個 exam/workshop。
- 已有成績資料：450 筆 assignment_scores、149 筆 exam_scores。
- 現有規則：互動加分、作業、學習單、期中、期末、Workshop、請假 bypass、學期鎖定、稽核紀錄、Excel 匯出。

管理紙本作業與考卷的主要痛點：

1. 登分時需要人工搜尋學號或姓名，容易慢且易錯。
2. 紙本考卷發放、收回、堆疊與分組不夠系統化。
3. 多頁考卷若拆開掃描，容易混頁或遺失。
4. 無法快速知道某份紙本屬於哪位學生、哪份作業、哪門課。
5. 老師與助教需要更直覺的 Web / mobile workflow。
6. 長期希望支援掃描歸檔、OMR、自動批改或匿名評分。

## 3. 產品目標

### 3.1 短期目標

第一版要完成：

1. 將現有管理學資料匯入新系統。
2. 提供 Web UI 管理課程、學生、分組、評量項目與成績。
3. 為每份紙本作業或考卷產生 QR Code。
4. 產生可列印 PDF，包括封面、標籤、分組排序版本。
5. 手機掃描 QR Code 後直接進入該學生該評量的登分頁。
6. 保留請假 bypass、缺交、缺考、遲交、稽核紀錄與匯出能力。
7. 提供具 ownership authorization 的學生查分頁，讓學生核對系統成績與紙本分數。
8. 提供掃描槍可操作的「紙本 QR -> 分數條碼」兩階段快速登分模式。
9. 提供教師成績儀表板、可解釋的風險預警，以及可版本化的課程 Template。

### 3.2 中期目標

1. 批次列印與補印。
2. 收卷掃描與缺漏名單。
3. 多頁考卷每頁 QR，支援頁面重組。
4. 掃描 PDF 上傳與自動歸檔。
5. 成績通知與匯出格式擴充。

### 3.3 長期目標

1. 整合 OMR 或選擇題自動批改。
2. 支援 rubric grading。
3. 支援匿名評分。
4. 支援 Moodle / Google Sheets / LMS 同步。
5. 支援多教師、多助教、多課程與權限管理。

## 4. 非目標

第一版不做：

1. 完整 Gradescope clone。
2. 自動 OMR 批改。
3. LMS API 雙向同步。
4. 複雜題庫系統。
5. 線上考試監考。
6. 以不透明 AI 模型自動判定學生是否會被當；第一版採可解釋規則並保留人工覆核。

第一版要先把「QR 定位 + 紙本產生 + 快速登分」做好。

## 5. 使用者角色

### 5.1 Teacher

老師可以：

- 建立課程。
- 匯入學生。
- 建立評量項目。
- 設定權重。
- 產生紙本 PDF。
- 檢視成績統計。
- 檢視可解釋的學習風險預警並記錄介入狀態。
- 建立、版本化、套用與封存課程 Template。
- 鎖定學期成績。
- 匯出成績。

### 5.2 Teaching Assistant

助教可以：

- 掃描 QR Code 登分。
- 使用掃描槍先掃紙本 QR、再掃分數條碼，無滑鼠連續登分。
- 管理收卷狀態。
- 記錄缺交、請假、遲交。
- 檢查缺漏名單。
- 匯出或預覽報表。

### 5.3 Grader

批改者可以：

- 只看到被指派的評量或題目。
- 輸入分數與備註。
- 查看自己負責的進度。

### 5.4 Student

學生具有帳號，但權限只來自本人 `user -> student -> enrollment` 關係。學生登入後掃描自己的紙本 QR，可查看該紙本對應的課程、評量、滿分、系統登記分數、公布狀態與最後更新時間，並回報「紙本分數與系統分數不一致」。

QR 只是查找用的不透明能力識別碼，不是授權憑證；每個請求都必須在伺服器端重新驗證登入狀態與紙本 ownership。學生掃到他人的 token、已作廢 token，或修改 URL 猜測 token 時，一律取得與不存在 token 相同的 404，且不得洩漏姓名、課程或分數。

紙本可顯示必要的人眼確認資訊，但 QR payload 不含姓名、學號、課程或分數；未登入者永遠看不到 token 對應資料。

## 6. 核心使用流程

### 6.1 考前或作業前

1. 老師建立 assessment。
2. 選擇要產生紙本的學生範圍。
3. 系統產生 paper set。
4. 每位學生取得一個 paper instance。
5. 每頁或每份紙本取得 QR token。
6. 系統產生 PDF。
7. 老師或助教印前抽樣掃描測試。
8. 依紙本分堆組排序列印。

### 6.2 考中或課堂中

1. 助教依組別、形狀、文字代號發卷。
2. 學生確認姓名與學號。
3. 若錯發，助教可掃 QR 確認對應學生。
4. 收卷時可掃 QR 標記 collected。

### 6.3 考後或批改後

1. 助教掃 QR。
2. 系統開啟成績輸入頁。
3. 輸入分數、狀態、備註。
4. 系統寫入 grade 與 grade event。
5. 可快速進入下一份紙本。
6. 匯出 Excel / CSV。


## 6.4 臨時 Word / PDF 學習單流程

真實教學現場中，老師可能在課前 5 到 30 分鐘才提供學習單，且格式可能是 Word、PDF、Google Docs 連結或掃描 PDF。PaperGrade 第一版不能假設老師會提前讓系統完整產生紙本，也不能要求助教臨場重排版。

因此新增一個核心使用情境：

```text
老師課前臨時提供 Word/PDF 學習單
  -> 助教需要快速加上 PaperGrade 識別系統
  -> 不破壞老師原始文件
  -> 可掃 QR 登分
  -> 掃不到時可用短碼補救
```

### 6.4.1 決策原則

臨時文件模式以「省時間、低風險、可補救」優先，不追求完美 overlay。

依課前剩餘時間決定：

| 剩餘時間 | 預設模式 | 說明 |
|---|---|---|
| 小於 15 分鐘 | Emergency Label Mode | 不處理原檔，只產 QR label sheet + roster checklist |
| 15 到 30 分鐘 | Cover Sheet / Cover Strip Mode | 不破壞原檔，產封面或封條 |
| 大於 30 分鐘 | PDF Overlay Mode | 可嘗試 first-page 或 per-page overlay，但必須 preview |

### 6.4.2 支援模式

#### Emergency Label Mode

輸入課程、assessment、學生範圍或分組後，直接產生：

- QR label sheet。
- roster checklist。
- manifest CSV。

不需要讀取或修改老師的 Word/PDF。這是臨時學習單的第一優先模式。

#### Cover Sheet / Cover Strip Mode

產生每位學生一張封面，或 1/3 頁、半頁封條，與老師原學習單一起發放或裝訂。適合沒有標籤紙、但不想 overlay 原 PDF 的情境。

#### PDF First-page Overlay

若老師給的是 PDF，且第一頁有安全空白區，可只在第一頁疊 QR。此模式只支援登分定位，不保證多頁掃描歸檔。

#### PDF Per-page Overlay

若是正式考試或未來要掃描歸檔，才使用每頁 QR。此模式需要較多時間做 preview、test print 與 test scan。

### 6.4.3 Word / DOCX 處理原則

Word 不作為 PaperGrade 的直接排版主路線。若老師提供 Word 或 DOCX：

1. 優先請老師提供已確認的 PDF。
2. 若無 PDF，系統可使用文件轉換服務轉 PDF。
3. 轉出 PDF 後必須 preview。
4. 若時間不足或 preview 未確認，直接 fallback 到 label / cover。

Word 轉 PDF 可能因字體、分頁、文字框、圖片或表格導致跑版，因此臨場不能把 Word overlay 當成預設成功路徑。

### 6.4.4 驗收標準

1. 老師給 PDF 時，5 分鐘內可產生 QR label sheet。
2. 老師給 DOCX 時，系統可轉 PDF preview，或直接 fallback label / cover。
3. 可以不修改原始 Word/PDF 完成 QR 登分流程。
4. 每次輸出都產生 manifest CSV，記錄 source file、hash、assessment、學生、token、print order。
5. overlay 模式沒有 preview approval 不允許標記為 approved_for_print。

## 7. 功能需求

### 7.1 Course Management

- 建立、編輯、封存課程。
- 設定學年、學期、週數、學期開始日期。
- 設定老師與助教。
- 支援從舊 SQLite 匯入。

### 7.2 Student and Enrollment Management

- 匯入學生名單。
- 支援學號、姓名、系級、Email。
- 支援修課狀態：active、dropped、auditing。
- 支援課程分組與紙本分堆組。

### 7.3 Assessment Management

評量類型：

- interaction
- worksheet
- assignment
- midterm
- final
- workshop
- custom

每個 assessment 需支援：

- 滿分。
- 權重。
- 日期。
- due date。
- lesson date。
- grading mode。
- 是否需要紙本。

### 7.4 Paper and QR Management

- 建立 paper set。
- 每位學生產生 paper instance。
- 每頁產生 paper page。
- QR payload 必須使用短 token，不直接含個資。
- 支援補印、作廢、重新產生。
- 支援封面式、標籤式、每頁式 PDF。

### 7.5 Grade Entry

- 掃 QR 後定位到 grade form（須已登入，見 §5.4）。
- 顯示課程、評量、學生、分組、滿分。
- 可輸入分數、狀態、備註。
- 快速模式採兩階段狀態機：`WAITING_PAPER` 先解析紙本 QR，`WAITING_SCORE` 再接受該 assessment 允許的分數 Code 128；成功後自動回到等待下一份紙本。
- 分數條碼只編碼分數語意與 checksum，不含學生或課程資料；伺服器依目前已鎖定的 paper instance 與 assessment 驗證範圍後寫入。
- 每次寫入攜帶 `Idempotency-Key` 與 `expected_version`，防掃描槍重送與兩位助教靜默覆蓋。
- 支援 duplicate warning。
- 支援鍵盤快捷鍵。
- 支援 mobile UI。

紅字規則（老師既定政策，沿用舊系統 `export.py` 行為）：

- 單科考試（midterm / final / workshop）**原始分 < 60 標紅**，與滿分無關：56/80 標紅（雖為 70%）、61/80 不標紅。
- 學期總成績仍為百分制加權，不因單科紅字而改變——兩者**刻意分歧**。

課程級開關（見 data-model §4.2）：

- **T1 成績存檔鎖定**（`grade_lock_on_save`，預設關）：開啟時成績存檔即鎖定；修改需 teacher 以上解鎖或送改分申請。
- **T2 改分幅度核准**（`grade_change_approval_threshold`，預設關）：設定門檻後，TA 對既有成績的修改超過門檻時改為送出申請；TA 介面顯示「已送出，待核准」，老師介面收到待辦並可核准／駁回。

補考登分：掃補考卷 QR 進入補考 assessment 的表單，顯示「補考」徽章、原考目前成績與 score_policy（replace / max / latest），採計規則見 data-model §12.4。

### 7.6 Attendance and Bypass

沿用舊系統邏輯：

- absent：缺席，該項仍計 0。
- late：遲到，可記錄狀態。
- leave：請假，若 assessment.lesson_date 同日有 leave 紀錄，該項**於計算時自動 bypass**（分子分母皆剔除）。

bypass 是計算時自動導出的狀態，不依賴人工標記，且具回溯性（請假紀錄後補登也生效）；人工僅能覆寫（override），詳見 data-model §12.2。

### 7.7 Audit Log

所有成績寫入與修改都要記錄：

- actor。
- action。
- old value。
- new value。
- timestamp。
- note。

### 7.8 Export

第一版支援：

- CSV。
- XLSX。
- 舊管理學格式。
- 多工作表格式：總覽、互動、作業、學習單、考試、分組。

### 7.9 Student Self-verification

- 學生登入後可從 QR 或個人 portal 開啟自己的 paper instance。
- 只顯示已公布的成績；草稿、他人資料與內部 audit note 不可見。
- 顯示評量、滿分、系統分數與更新時間，讓學生與紙本紅筆分數核對。
- 學生可送出 discrepancy report，但不能直接修改成績；老師或助教處理結果必須留下 audit event。

### 7.10 Teacher Dashboard and Early Warning

- 顯示每位學生目前加權成績、已完成率、缺交／缺考數、成績趨勢與資料新鮮度。
- 第一版使用可解釋規則：預估總成績低於課程門檻、連續缺交、評量完成率過低、近期成績顯著下降；門檻可由老師調整。
- 每個預警要顯示觸發原因、使用資料、嚴重度與建議行動，不得只給黑箱標籤。
- 預警是介入提示而非自動處分；老師可確認、暫緩、指派跟進或標記已處理。

### 7.11 Course Templates

- Template 可封裝評量類型、滿分、類別權重、預警門檻、紙本/QR 版面與分數條碼集合。
- Template 版本發布後不可原地修改；新課程套用的是不可變快照，避免來源 Template 日後變更而改壞既有成績。
- 套用前提供差異預覽與驗證；套用後可在課程內覆寫被允許的欄位並保留來源版本。
- 支援建立、複製、發布、封存、套用與從既有課程另存 Template。

### 7.12 Score Barcode Sheet

- 每個 assessment 可產生 A4 分數條碼表；例如滿分 10 分時輸出 0–10 分的 Code 128，並以大字重複顯示人眼分數。
- 條碼 payload 必須有固定前綴、assessment/scale 版本與 checksum，避免把商品條碼或其他課程的分數表誤當成成績。
- 列印前需以實際掃描槍驗證最小條寬、quiet zone、縮放與低墨量情境；畫面保留鍵盤輸入 fallback。

## 8. 非功能需求

### 8.1 隱私

- QR Code 不直接包含姓名、學號、課程名稱。
- QR token 需可作廢。
- 紙本可顯示姓名與學號，但 QR payload 不含個資。
- token 頁面不可公開存取、不可枚舉：未登入 401；已登入但非課程成員一律回 404（與 token 不存在無法區分，DD-4）。
- 已登入學生只有在 token 所屬 paper instance 的 `student_id` 與本人身分一致時才可讀取；ownership 不符同樣回 404。
- 掃描登分 UI 提供 presenter mode：投影或共享螢幕時遮蔽分數與他人資訊。

### 8.2 可用性

- 手機掃描後 2 秒內開啟登分頁。
- 連續登分不需反覆搜尋學生。
- 紙本分堆資訊需黑白列印仍可辨識。

### 8.3 可靠性

- QR 需保留 quiet zone。
- PDF 需固定 A4 版面。
- 每頁 QR 不可被裁切。
- 重複掃描需顯示警告。
- 掃描槍誤掃、連續重送或順序錯誤不得產生部分寫入；每筆成功登分都能由 audit log 追溯 paper token、score code 與 actor。

### 8.4 可移植性

- 開發期可本機執行。
- DB 可從 SQLite 起步，但 schema 應能遷移至 PostgreSQL。
- 檔案儲存可從本機 filesystem 起步。

### 8.5 資料保存與隱私（P2 placeholder）

正式營運前需明定（本節先立框架，細節於 pilot 後補齊）：

- scan_events（含 device_info）與掃描影像的保存期限。
- audit / grade_events 的保存與封存政策（append-only，不可刪改）。
- 學生個資的刪除申請流程（台灣個資法）。
- 備份與還原後的資料一致性核對程序（manifest ↔ grades reconciliation）。

## 9. 驗收標準

第一版完成的最低標準：

1. 能匯入管理學 53 位學生。
2. 能匯入現有 9 個作業/學習單與 3 個考試。
3. 能建立一份新的 assessment。
4. 能為 53 位學生產生 QR paper instances。
5. 能產生可列印 PDF。
6. 手機掃描 QR 後能進入正確登分頁。
7. 輸入成績後能在總覽中看到結果。
8. 能匯出 XLSX / CSV。
9. 能保留 audit log。
10. 能處理請假 bypass。
11. 學生 A 能查看自己已公布的成績並回報不一致，但以 A 身分存取學生 B token 時只得到 404。
12. 助教能在不碰滑鼠的情況下連續完成 10 份「紙本 QR -> 分數條碼」登分，重送不產生重複事件。
13. 老師能看到預警原因、調整門檻並記錄介入狀態。
14. 老師能建立一個 Template、發布版本並套用到新課程；來源版本後續變更不影響已套用課程。

## 10. 參考資料

- 現有專案：`/Users/bs10081/Developer/grade-management-system`
- 現有 DB：`data/grades.db`
- 現有 schema：`src/grade_tui/database/schema.sql`
- 現有 console：`src/grade_tui/console.py`
- Gradescope labeled printouts: https://guides.gradescope.com/hc/en-us/articles/23589009565709-Managing-Scans-for-Exam-Quiz-Assignments
- Crowdmark administered assessment: https://www.crowdmark.com/help/creating-an-administered-assessment/
- Moodle Offline Quiz: https://github.com/academic-moodle-cooperation/moodle-mod_offlinequiz
- Auto Multiple Choice: https://www.auto-multiple-choice.net/
- SDAPS: https://sdaps.org/
- OMRChecker: https://github.com/Udayraj123/OMRChecker
- QR Code quiet zone: https://www.qrcode.com/en/howto/code.html
