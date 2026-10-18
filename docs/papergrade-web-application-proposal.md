# PaperGrade：以個人化 QR 與雙條碼工作流為核心的紙本成績管理 Web 平台計畫書

版本：v0.1（整合草案）  
日期：2026-07-16  
文件定位：系統建置計畫、研究計畫與驗收依據  

## 摘要

PaperGrade 的目的不是把紙本考試簡單電子化，而是建立一條可驗證、可追溯、可多人協作的「紙本—身分—評量—成績—介入」資料鏈。系統在每位學生的任意作業、學習單或考卷上加入個人化但不含個資的 QR token，使每一份實體紙本成為可被數位系統精確定位的一等資料實體。學生登入後可掃描自己的紙本，核對系統成績與紙本分數；助教可用掃描槍先掃紙本 QR、再掃分數 Code 128，在不搜尋姓名、不操作滑鼠的情況下完成登分；老師可從累積資料掌握成績、缺交與趨勢，取得可解釋、可覆核的風險預警。不同課程則透過不可變版本的 Template 重用評量、權重、紙本版型、條碼表與預警規則。

本計畫採「保留紙本的低摩擦數位轉型」策略。相關大型課程研究顯示，每頁唯一 QR 可支援多人線上批改、逐題統計、重評與歸檔，且曾觀察到約 30% 的單份批改時間下降；Crowdmark、Gradescope、Akindi 等現行產品也證明紙本與數位工作流並非互斥。然而，現行商用產品多著重掃描後的螢幕批改或 OMR，未直接解決本專案所需的本地部署、既有成績規則、掃描槍現場登分、學生紙本分數核對與跨課程 Template。PaperGrade 因此不以複製完整 Gradescope 為目標，而是優先處理教學現場最昂貴且最易錯的「紙本定位、人工登錄、核對、稽核與早期介入」。

安全上，QR 只是一個高熵、不透明、可撤銷的資源識別碼，不能視為登入憑證。所有查詢必須先驗證使用者，再於每個請求執行物件層級授權：學生只能讀自己的已公布成績，助教與老師依課程角色操作，grader 只處理被指派的評量；不具權限者得到與 token 不存在相同的 404，以降低枚舉與 IDOR 風險。成績寫入另使用版本鎖、冪等鍵、二次覆寫確認與 append-only audit event，確保掃描槍重送或多人同時登分不會造成靜默覆蓋。

## 1. 研究背景與問題定義

### 1.1 現況

現有 `grade-management-system` 已有可用的 Python Console 模式，並保存管理學課程的成績計算、請假 bypass、權重、稽核與匯出規則。`papergrade-demo` 已證明瀏覽器可產生個人化 QR、列印標籤、以相機連續掃描並在本機登分，但它沒有後端、登入、真實權限或多人資料庫。因此，MVP 已回答「流程是否可展示」，尚未回答「資料是否可靠、角色是否安全、多人是否可用、不同課程是否能重用」。

### 1.2 核心問題

紙本評量仍有不可替代的情境：手寫推導、繪圖、臨時學習單、考場設備差異、網路中斷，以及避免改變既有作答習慣。真正的摩擦集中在紙本交回系統後：

1. 助教需以學號或姓名搜尋學生，速度慢且有選錯人風險。
2. 多頁紙本可能拆散、錯序或漏頁，補印後也難判斷何者有效。
3. 紙本紅字分數與系統登記分數可能不同，發現時間晚且缺乏處理軌跡。
4. 多位助教同時登分可能覆蓋彼此，重複掃描也可能造成重複事件。
5. 老師看到的是期末彙總而非及時風險訊號，介入可能太晚。
6. 每門課重新設定評量、權重與版面，造成規格漂移與重工。

### 1.3 研究問題

- RQ1：個人化 QR 能否在不改變學生紙本作答方式的前提下，降低定位、登分與核對的時間與錯誤？
- RQ2：「先掃紙本、再掃分數」的雙條碼工作流，是否比姓名搜尋或手動輸入更有效率且不降低正確性？
- RQ3：登入加 ownership/RBAC、opaque token、版本鎖與冪等控制，能否阻止跨學生讀取、枚舉、重送與多人覆蓋？
- RQ4：以成績、完成率、缺交與近期趨勢建立的可解釋預警，是否能提早支持教師介入，而不形成不透明的自動處分？
- RQ5：不可變版本與 course snapshot 的 Template，是否能降低新課程建置時間，同時避免來源範本變更影響既有課程？

## 2. 為何在每份任意紙本加入學生專屬 QR

### 2.1 建立穩定的紙本數位主鍵

姓名與學號是人類可讀識別資訊，但不適合直接作為機器工作流主鍵：姓名可能同名、學號輸入容易錯誤，且把這些資料寫入 QR 會增加個資外洩。PaperGrade 的 QR 只編碼 `PGD:<opaque-token>`，伺服器再解析到 paper instance、student enrollment、assessment 與版本。這使同一份 PDF、補印紙本、每一頁與成績事件都能被精確關聯。

### 2.2 降低搜尋與轉錄錯誤

傳統流程包含「讀學號—搜尋—確認學生—選評量—輸入分數」多次人工轉換。QR 直接定位學生與評量，可移除前四步；再以分數條碼取代鍵盤輸入，將登分轉成受限制的兩次掃描。系統仍在畫面顯示姓名、學號末碼、評量與分數作人眼交叉確認，避免自動化造成盲信。

### 2.3 支援頁面重組、補印與追溯

若每頁均有 QR，掃描後可根據 paper instance、page number 與版本重組；舊 token 被補印取代時可標記 `superseded`，人工作廢則記錄原因。這比只在封面印學號更能處理拆頁與混頁。已有自動紙本批改研究採用候選人 barcode 與每頁 QR 進行辨識、排序與旋轉校正，支持此設計方向。

### 2.4 讓學生參與資料品質檢查

學生拿到批改後紙本時最適合發現紅字與系統分數不一致。登入後掃描自己的 QR，可立即查看已公布的系統分數並建立 discrepancy report。學生不能直接改分；報告綁定當下 grade version，教職員處理仍走正式改分與 audit 流程。因此學生核對是資料品質的第二道控制，而不是把權限下放成自由修改。

### 2.5 保持紙本教學的彈性

QR overlay、標籤或封面條可套用在既有 Word/PDF，不要求老師重建題目，也不限制題型。這是相對 OMR 或全線上測驗的主要優勢：OMR 適合結構化選擇題，但手寫推導、繪圖、開放題與臨時文件仍可保留原樣。

### 2.6 QR 不代表安全

高熵 token 能降低猜中機率，但不能取代授權。PaperGrade 必須將「定位」與「准入」分開：QR 告訴伺服器要找哪個物件，session、paper ownership、course membership 與 grader assignment 才決定能否讀寫。此原則符合 OWASP 對 deny-by-default、逐請求授權與 object-level authorization 的建議。

## 3. 替代方案與現行產品比較

| 方案 | 適合情境 | 優點 | 主要限制 | PaperGrade 決策 |
|---|---|---|---|---|
| 個人化 QR + Web | 任意紙本、開放題、臨時文件 | 手機可掃、可含較長 token、有錯誤更正、能定位份/頁 | 需印刷品質、登入與後端授權 | 核心識別方案 |
| Code 128 一維條碼 | 固定分數表、掃描槍 | 雷射掃描槍快速、鍵盤 wedge 成熟 | 資料量較小、需要水平寬度 | 作為分數碼，不作學生主碼 |
| 純學號／姓名 | 小班臨時處理 | 無列印前置 | 搜尋慢、同名與轉錄錯誤、曝露個資 | 僅保留人眼 fallback |
| OMR／Scantron | 大量選擇題 | 可自動判讀、速度高 | 題型與版面受限，塗改/掃描品質敏感 | 後續可插拔模組 |
| OCR／手寫辨識／多模態 AI | 掃描歸檔、輔助批改 | 可抽取內容或建議分數 | 開放手寫準確率、偏差、可解釋性與成本仍有風險 | 不進第一階段成績真實來源 |
| RFID/NFC | 實體物流、重複使用載具 | 不需光學對準 | 每份紙本成本、讀取器、回收與隱私較複雜 | 不適合一次性作業 |
| 全線上 LMS 測驗 | 題型可數位化、設備穩定 | 即時收件、自動批改 | 改變教學與作答方式、設備與網路依賴 | 與 LMS 整合但不取代紙本 |
| Gradescope/Crowdmark | 掃描後線上逐題批改 | 成熟、協作、rubric、歸檔 | SaaS 成本、資料治理、在地規則與掃描槍流程客製有限 | 作 benchmark，不直接複製 |
| Akindi/Offline Quiz | 選擇題與 bubble sheet | 紙本自動評分成熟 | 開放題與任意版面不足 | OMR 階段參考 |

### 3.1 是否有「更好的」解法

不存在對所有課程都更好的單一方案。若課程幾乎全為選擇題，Akindi、Gradescope Bubble Sheet、Moodle Offline Quiz 或 AMC 的 OMR 成本效益較高；若希望完整掃描、逐題分派與線上 rubric，Crowdmark/Gradescope 已是成熟方案；若只需要小班期末成績，甚至 CSV 匯入就足夠。PaperGrade 最有價值的場景是：必須保留任意紙本、助教需在現場快速登分、學校希望自行掌握資料、既有成績公式複雜，且希望學生以原紙本做核對。

因此建議採混合架構：以 QR 身分鏈、成績服務、權限與 audit 為核心；OMR、掃描歸檔、LMS 同步與 AI 輔助是可替換的後續 adapter。這比一開始投入全面 OCR/AI 更容易驗證價值，也避免把模型不確定性直接寫入正式成績。

## 4. 產品範圍與角色

### 4.1 學生端

主要頁面：個人課程總覽、我的評量、`/p/[token]` 自助核對、discrepancy report。

驗收行為：

1. 未登入掃 QR，導向登入，不顯示 token 所屬資訊。
2. 學生本人掃自己的 active token，可見已公布的 assessment、max score、system score 與更新時間。
3. 成績未公布時只顯示「尚未公布」，不可由 API body 推知分數。
4. 掃他人的 token、被撤銷 token或猜測 token，不洩漏他人姓名、課程或分數。
5. 可輸入紙本所見分數與原因建立報告；不能直接修改 grade。
6. 報告處理結果與成績變更有可追溯事件。

### 4.2 助教端

快速登分頁以掃描槍鍵盤輸入、相機掃描與手動 token 三種輸入共用同一狀態機：

```text
WAITING_PAPER
  -> scan PGD paper token
  -> server resolves auth, role, token status, assessment and current grade version
WAITING_SCORE
  -> scan PGS score Code 128
  -> validate set/version/score/checksum/max score
  -> submit expected_version + Idempotency-Key
COMMITTING
  -> success: sound/visual feedback, audit, return WAITING_PAPER
  -> conflict/overwrite/locked: explicit dialog; never silently overwrite
```

例如滿分 10 分時，A4 分數表列印 0–10 分（需求若只要 1–10，可由 template 關閉 0 分），每個分數有大字與 Code 128。score payload 不含學生資料，只有在已鎖定 paper context 且 set 適用於該 assessment 時才能提交。誤先掃分數、掃商品條碼、掃別課程 barcode 或 session 逾時都不得寫入。

### 4.3 老師端

Dashboard 同時呈現：課程總成績分布、評量完成率、未登分數、缺交/缺考、近期趨勢、預警學生、待核准改分與 discrepancy reports。每個預警需顯示觸發規則與證據，例如：

- projected total < 60；
- 最近三項中有兩項 missing/absent；
- 應完成評量的完成率 < 70%；
- 最近三項標準化成績較前期下降 20 percentage points；
- 14 天無任何可觀測評量活動（僅在資料存在時啟用）。

預警不得直接等同「會被當」。老師可調整門檻、確認、暫緩、指派跟進或結案；畫面必須顯示資料截至時間與缺失資料。第一版不使用人口屬性或其他不可變敏感特徵作風險輸入。

## 5. 模組化與 Template

Template 定義不是一份可變的課程設定 JSON，而是具有生命週期的領域物件：

```text
draft -> validate -> publish immutable version -> preview diff -> apply snapshot -> course overrides
```

一個版本至少可包含：

- 課程類別與權重；
- assessment blueprints（名稱、類型、滿分、item weight、日期規則）；
- paper/QR layout、label size、stacking 規則；
- score barcode set（最小值、最大值、step）；
- warning rules 與門檻；
- grade lock、change approval threshold 等政策預設；
- 匯出欄位與排序。

發布後內容 immutable；課程套用時保存 definition snapshot 與 hash。來源 Template 發布 v2 不會自動改動已套用 v1 的課程，老師需查看差異並明確升級。這個設計避免共享參照造成學期中權重或滿分被遠端改變。

## 6. 安全、隱私與可信度設計

### 6.1 威脅模型

| 威脅 | 可能後果 | 控制 |
|---|---|---|
| 拍到／轉傳他人 QR | 跨學生讀取成績 | 強制登入、ownership/RBAC、非授權 404 |
| Token 枚舉 | 批量發現課程與紙本 | CSPRNG 高熵 token、rate limit、相同錯誤 envelope |
| 修改 student_id/assessment_id | IDOR | 不信任 client 關聯欄位，由 token + session 在 server 導出 |
| 掃描槍重送 | 重複 grade event | debounce + Idempotency-Key + request fingerprint |
| 兩位 TA 同時寫入 | 靜默覆蓋 | `grades.version` optimistic lock，409 顯示現值與寫入者 |
| 已登分被直接覆寫 | 無法追責 | 明確二次確認、note、T1 lock、T2 change request |
| 補印舊卷仍可用 | 登到錯誤版本 | revoked/superseded token lifecycle |
| 分數條碼誤掃 | 寫入不合理成績 | 固定前綴、set/version/checksum、assessment max 驗證 |
| 投影洩漏成績 | 現場個資外洩 | presenter mode、最小必要資訊、短 session timeout |
| 預警標籤造成偏差 | 不當污名或處分 | 可解釋規則、人工覆核、禁用敏感屬性、介入 audit |

### 6.2 認證與授權

- 正式環境採學校 SSO/OIDC；session cookie 設 `HttpOnly`、`Secure`、`SameSite=Lax/Strict`，敏感變更防 CSRF。
- 每個 resource request 以 policy function 檢查 principal、course membership、paper ownership、assignment 與 action。
- 預設拒絕。404 用於不應洩漏物件存在性的跨 owner/跨 course 情境；已知課程內但操作角色不足才用 403。
- 登分、匯出、Template、預警處理與改分 API 皆做 server-side schema validation，不接受 client 宣稱的 role。

### 6.3 Token 與條碼

- 紙本 token：CSPRNG 產生、Crockford Base32 人眼友善格式、Damm check digit；資料庫可保存 lookup hash 與短 hint，原始值僅在生成/列印流程短暫出現。
- QR 遵循 ISO/IEC 18004 的格式、quiet zone、error correction 與印刷測試要求；實際尺寸以印表機與掃描距離實驗決定。
- score barcode 使用 Code 128，payload versioned；barcode 不包含姓名、學號或最終授權資訊。

### 6.4 個資與資料治理

- 遵守目的限制、資料最小化、準確性與保存期限原則；成績、學號、Email、scan device info 與 audit 分別定義用途及保留期限。
- QR payload 不含個資；學生端只回必要欄位；分析資料採 course scope，不任意跨課合併。
- scan image、scan event、audit event、grade event 與備份要有不同 retention policy。
- 提供帳號停用、權限回收、資料匯出、錯誤更正與 incident response 流程。
- 上線前由校方依台灣個人資料保護法、校內資訊安全與成績保存規範進行法遵審查；本計畫不以一般工程文件取代法律意見。

## 7. 系統架構

### 7.1 技術方案

| 層 | Pilot | 正式環境 |
|---|---|---|
| Web | Next.js App Router + TypeScript | 同左，stateless deployment |
| API | Route Handlers + domain services | 同左或獨立 Hono service |
| DB | SQLite/dev repository | PostgreSQL + migrations |
| ORM | Drizzle 或 Prisma | 同一套 schema/migration |
| Auth | demo session switcher | 校方 OIDC/Google Workspace |
| Queue | synchronous/dev | background worker for PDF/export/import |
| File | local dev | S3/R2-compatible encrypted object storage |
| Observability | structured log | metrics, traces, audit export, alerts |

### 7.2 模組邊界

- Identity & Authorization
- Course & Enrollment
- Assessment & Grade Policy
- Paper, QR & Print Manifest
- Scanner Session & Barcode
- Grade Command & Audit
- Student Verification & Discrepancy
- Dashboard & Risk Rules
- Template Registry & Application
- Export, Migration & Reconciliation

API controller 只負責 session、輸入驗證、呼叫 domain service 與統一錯誤；成績公式、請假 bypass、補考 policy、token lifecycle、預警與 Template 規則不能散落在 UI。

### 7.3 關鍵資料不變量

1. 每個 grade 在同一 assessment/enrollment 唯一，寫入必須帶 expected version。
2. 每個 published Template version immutable，course application 保存 snapshot/hash。
3. paper token active/revoked/superseded 狀態互斥，舊 token 不可恢復。
4. 學生只能讀 `paper.student == session.student` 且已公布的 grade。
5. 一次 scanner session 最多鎖定一份 paper；只有 WAITING_SCORE 接受分數碼。
6. audit/grade events append-only；任何改分都有 actor、old/new value、reason、time。
7. warning 保存 rule version、evidence 與 data freshness，不直接修改 grade。

## 8. 研究與評估方法

### 8.1 研究設計

採設計科學研究（Design Science Research）與混合方法評估：先以現有 53 人管理學課程建立 artifact，再以受控任務比較舊流程與 PaperGrade，最後進行課程 pilot。研究單位包含助教登分任務、單筆成績、學生核對事件、教師預警與課程 Template 套用。

### 8.2 實驗與量測

| 假設 | 指標 | 方法 |
|---|---|---|
| H1 雙掃描較快 | 每份登分秒數、10/50 份總時間、操作步數 | 同批假名冊交叉實驗，平衡順序 |
| H2 錯誤不增加 | 錯學生、錯評量、錯分數、重複事件率 | 以 ground-truth manifest 比對 |
| H3 ownership 有效 | 跨學生/跨課程讀取成功率 | 自動 authorization adversarial tests，目標 0 |
| H4 學生核對改善品質 | discrepancy 發現率、處理時間、有效更正率 | pilot 前後事件資料 |
| H5 預警可用 | precision/recall、教師採納率、介入 lead time | 只以後續結果評估，不把相關當因果 |
| H6 Template 降低建課成本 | 建課時間、手動設定數、設定錯誤 | 新課程 A/B 任務測試 |

效率結果同時報 median、IQR 與 learning curve，不只報平均。正確性需提供信賴區間；使用者體驗採 SUS 或 UMUX-LITE 加半結構訪談。預警評估需分開衡量「模型找到誰」與「介入是否有幫助」，避免用高準確率宣稱介入有因果效果。

### 8.3 Pilot 成功門檻

- 50 份連續雙掃描登分的 median ≤ 4 秒/份。
- 錯學生、錯評量、靜默覆蓋與重複 grade event 均為 0。
- 斷線/重送後 reconciliation 可找出全部 pending 或不一致項。
- 100% ownership/RBAC 負向測試通過。
- Template 建立第二門相似課程的設定時間至少下降 50%。
- 所有預警顯示 evidence、rule version 與 freshness，且無自動處分。
- 受試助教在可用性問卷與訪談中沒有出現阻擋實際採用的 P0 問題。

## 9. 分期實作計畫

### Phase 0：規格凍結與基線（第 1–2 週）

- 完成 PRD、資料模型、角色矩陣、威脅模型、API contract 與 migration mapping。
- 建立現有 TUI 成績公式 golden tests；確認管理學 53 人資料 count 與抽樣結果。
- 驗收：所有安全與成績不變量可轉成測試，未解決決策有 owner/deadline。

### Phase 1：平台骨架與認證（第 3–4 週）

- Next.js、PostgreSQL、ORM migrations、OIDC、course membership、student linkage。
- 建立 centralized policy、統一錯誤 envelope、rate limit、audit middleware。
- 驗收：學生 A/B、TA、teacher、grader 的正負權限整合測試全數通過。

### Phase 2：紙本與學生端（第 5–7 週）

- paper sets/instances/pages、CSPRNG token、revoke/supersede、label/overlay/manifest。
- 學生自助核對與 discrepancy reports；成績發布狀態。
- 驗收：QR 不含個資，跨學生 404，實際列印與手機掃描，補印舊碼不可用。

### Phase 3：助教雙條碼登分（第 8–10 週）

- A4 Code 128 score sheets、scanner state machine、keyboard wedge、camera fallback。
- optimistic lock、idempotency、overwrite confirmation、T1/T2、offline queue/reconciliation。
- 驗收：10/50 份連掃、兩 TA 併發、重送、錯序、商品條碼、session timeout 與鎖定課程測試。

### Phase 4：老師 Dashboard、預警與 Template（第 11–13 週）

- 統計、待辦、風險規則、intervention workflow、Template registry/version/diff/apply。
- 驗收：每個預警可解釋；Template v2 不影響已套用 v1 的課程；權重與補考公式一致。

### Phase 5：遷移、營運與 Pilot（第 14–16 週）

- 可重跑 migration、validation report、CSV/XLSX、備份還原、observability、操作手冊。
- 以假名冊 dry run 後進行管理學小規模 pilot；蒐集效率、錯誤與可用性資料。
- 驗收：完整走通建課、名冊、評量、列印、掃描、登分、學生核對、預警、匯出與還原。

### Phase 6：後續擴充

- OMR adapter、掃描 PDF 每頁重組、LMS sync、rubric/匿名批改。
- AI/OCR 只做建議或 triage，需另行完成準確性、偏差、可解釋性與人工覆核研究後才可能影響正式分數。

## 10. 測試與完成度稽核

### 10.1 自動化測試

- Unit：token/check digit、成績公式、補考 policy、risk rules、template validation。
- Property-based：token 單字元與相鄰換位錯誤、score 範圍、狀態機非法轉移。
- Integration：auth/ownership/RBAC、404 防枚舉、idempotency、version conflict、audit linkage。
- E2E：學生掃碼核對、TA 雙掃描 10 份、teacher 預警處理、Template 套用。
- Security：IDOR、CSRF、session fixation、rate limit、CSV injection、檔案上傳與依賴掃描。
- Migration：count、sum、抽樣、請假 bypass、權重與匯出 golden file。

### 10.2 現場測試

- 不同印表機、影印縮放、低墨量、皺折、斜角、室內光與手機型號。
- USB/Bluetooth 掃描槍的 suffix（Enter/Tab）、鍵盤配置、連續掃描與誤掃。
- 斷網、重整頁面、兩人同時操作、補印、作廢、拿錯卷、兩份紙釘在一起。
- Presenter mode、無障礙鍵盤操作、色盲與黑白列印。

### 10.3 Definition of Done

功能只有在程式存在、測試覆蓋、權限負向案例通過、文件/操作流程更新、實際列印或掃描驗證、監控與復原方式明確後才算完成。靜態 demo 或只有 happy path 不構成三端功能完成。

## 11. 風險、倫理與緩解

1. **範圍過大**：以垂直切片和 phase gate 控制，先把紙本定位與登分做成可靠核心。
2. **掃描現場失敗**：保留短碼手動輸入、人眼標示、離線 queue 與 reconciliation。
3. **QR 被視為密碼**：文件、程式與測試都強制「token 只定位、授權逐請求驗證」。
4. **學生預警污名化**：不用敏感人口屬性、不自動處分、顯示原因、提供人工覆核與申訴路徑。
5. **成績公式回退**：以舊 TUI 為 ground truth 建 golden tests，再做可重跑遷移。
6. **Template 連鎖變更**：published version immutable，套用為 snapshot，升級需 diff + explicit apply。
7. **供應商或 AI 鎖定**：domain service 與 adapter 分離；正式成績真實來源不依賴單一 SaaS/模型。
8. **研究偏差**：使用交叉實驗、記錄失敗案例、報告不確定性，不把相關性包裝為因果效果。

## 12. 預期成果

- 一套可部署的三角色 Web Application。
- 紙本/QR/Barcode 生成與實際列印工作流。
- 安全的學生自助成績核對與差異回報。
- 助教掃描槍雙掃描快速登分與完整 audit。
- 老師 Dashboard、可解釋預警與介入紀錄。
- 可版本化、可差異預覽、可安全套用的課程 Template。
- 可重跑的舊資料 migration、reconciliation、CSV/XLSX export。
- 研究資料：任務時間、錯誤率、可用性、預警品質與 Template 節省時間。
- 開發、部署、操作、資安、備份還原與資料治理文件。

## 13. 初步參考文獻與標準

1. Ostafichuk, P. M., & Jaeger, C. P. (2017). Using an Online Marking System for a Large Class Environment. *Proceedings of the Canadian Engineering Education Association*. https://doi.org/10.24908/pceea.v0i0.6522
2. Software System for Automatic Grading of Paper Tests. (2023). *Electronics, 12*(19), 4080. https://doi.org/10.3390/electronics12194080
3. Web-based Programming Grading Assistant：紙本 QR 識別、多人批改與學生反思介面。https://ceur-ws.org/Vol-1828/paper-04.pdf
4. Foster, E., & Siddle, R. (2020). The Effectiveness of Learning Analytics for Identifying At-Risk Students in Higher Education. *Assessment & Evaluation in Higher Education, 45*(6), 842–854. https://eric.ed.gov/?id=EJ1264869
5. Berens, J., Schneider, K., Görtz, S., Oster, S., & Burghoff, J. (2019). Early Detection of Students at Risk. *Journal of Educational Data Mining, 11*(3), 1–41. https://eric.ed.gov/?id=EJ1241620
6. Kay, E., & Bostock, P. (2023). The Power of the Nudge: Technology Driving Persistence. *Student Success, 14*(2). https://doi.org/10.5204/ssj.2848
7. ISO/IEC 18004:2024. QR code bar code symbology specification. https://www.iso.org/standard/83389.html
8. OWASP Authorization Cheat Sheet. https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
9. OWASP IDOR Prevention Cheat Sheet. https://cheatsheetseries.owasp.org/cheatsheets/Insecure_Direct_Object_Reference_Prevention_Cheat_Sheet.html
10. Crowdmark, Creating a QR Coded Administered Assessment. https://www.crowdmark.com/help/creating-an-administered-assessment/
11. Gradescope Help Center, paper and exam workflows. https://www.gradescope.com/help
12. Akindi, Creating Paper Assessments. https://help.akindi.com/en/articles/927879-creating-paper-assessments-with-akindi-classic
13. Regulation (EU) 2016/679, Article 5 (purpose limitation, data minimisation, accuracy and storage limitation). https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32016R0679
14. 中華民國法務部，個人資料保護法規及參考資料。https://www.moj.gov.tw/2204/2528/2529/2545/Lpsimplelist

完整文獻檢索方法、來源品質評估與替代方案證據另見 `research-and-literature-review.md`；具體 API、資料表、威脅與驗收契約另見 `web-application-implementation-spec.md`。
