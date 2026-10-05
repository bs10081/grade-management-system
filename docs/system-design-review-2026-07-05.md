# PaperGrade 系統設計全面審查（2026-07-05）

> 方法：三路並行分析——(1) 七份設計文件交叉比對、(2) 現有程式碼（grade_tui + papergrade-demo）實際行為驗證、(3) 紅隊對抗分析（惡意學生／粗心或惡意助教／環境故障三種對手）。
> 本文件是可執行的改善計劃：P0 = 實作前必須解決的規格矛盾與安全缺口；P1 = pilot 前；P2 = 正式營運前。

---

## 1. 總體評價

設計文件的**流程設計成熟度高**（紙本三模式的反失敗規則、quiet zone、manifest CSV、check digit 都已考慮），但有三類系統性弱點：

1. **規格間矛盾**：`/p/[token]` 認證模式三份文件說法不一致；grader「limited」權限沒有資料模型支撐。
2. **舊系統語意流失**：請假 bypass、紅字規則、with_total 權重正規化、exam 唯一性——四個舊系統已驗證的行為在新規格中缺失或被改變語意，照新規格實作會產生「規格看似完整、行為卻回退」的 bug。
3. **對抗場景未覆蓋**：併發登分、手機遺失、離線遺失寫入、token 重印生命週期。

---

## 2. P0 — 規格矛盾與語意回退（實作前必須解決）

### 2.1 `/p/[token]` 認證模式矛盾 【三文件互相衝突】

- system-architecture §4.1 把 `/p/[token]` 與受保護頁面並列；§4.2 說所有 API 做 auth check
- product-requirements §5.4 說「學生第一版不需要登入」
- qr-paper-workflow §7.5 的登分流程隱含 TA 已登入

**決議建議**：明確採「雙層模式」寫入 architecture §4.2.1：
- `GET /p/[token]`：僅在**已登入且具 course 內 assistant 以上角色**時顯示登分表單；未登入顯示極簡資訊或直接 401（學生免登入是指「學生不需要帳號」，不是「登分頁公開」）
- `POST /api/grades`：一律要求 assistant+ 角色 + course membership 檢查
- 補上錯誤回應格式（401 vs 403、JSON schema）

### 2.2 請假 bypass 語意回退風險 【最容易寫出隱性 bug 的一條】

舊系統：**計算層自動**排除——`get_*_average` 用 `NOT EXISTS (SELECT 1 FROM attendance_records WHERE record_type='leave' AND date=lesson_date)` 子查詢（grade.py:500-544），不依賴任何人工標記，且只認 `leave`（不含 absent/late），有完整測試（test_leave_bypass.py）。

新規格：data-model §12 寫「學習單若 lesson_date 當日有 leave，**可標記 excused**」——變成人工標記。若照字面實作：
- TA 忘記標記 → 請假學生被計 0
- 請假紀錄在登分後才補登 → 不會回溯生效
- excused 狀態與 attendance 資料可能不一致（雙真相來源）

**決議建議**：明定「excused 是計算時由 attendance JOIN 自動導出的檢視狀態，不是人工欄位」；grades.status 的 excused 僅允許作為人工覆寫（override），且計算規則 = 自動導出 OR 人工覆寫。補測試：請假→事後補分仍 bypass、attendance 後補登→回溯生效。

### 2.3 with_total 權重語意未形式化

舊系統實際行為（models.py:202-231）：**無靜默正規化到 100**，而是「分母 = 出現類別的權重總和」：
```
final_total = Σ(score_i × weight_i) / Σ(weight_i)   # 僅計 score 非 None 的類別
```
- 類別無項目（None）→ 權重從分子分母同時剔除
- 權重總和不必為 100（除以實際總和）
- 全部 None → 回傳 None

新規格 data-model §12 只有五條文字規則、無演算法、無 worked example。**必須把上式與一個 5 名學生的完整算例寫入 data-model §13**，否則實作者極可能寫成「除以 100」或「強制權重總和 = 100」。

另：`assessments.weight` 與 `category_weight` 兩欄語意未定義（per-item vs per-category），且 migration-from-grade-tui §4.7-4.8 只映射 `weight`，**grade_weights（類別權重）的遷移完全沒寫**。舊系統權重在 `grade_weights(class_id, category)`，新系統若是 per-assessment weight，需要明確的展開規則。

### 2.4 紅字規則缺失

刻意政策（老師已確認）：**單科考試紅字 = 原始分 < 60（非百分比）**；總成績仍為百分制加權，兩者刻意分歧（export.py:703-711，EXAM_PASS_SCORE=60 比對 raw score）。新規格七份文件完全沒寫。→ 寫入 product-requirements §7.5。

### 2.5 exam (course_id, type) 唯一性決策

舊系統 app 層強制唯一（grade.py:626-638 raise ValueError；schema 無約束）。新 data-model 無任何約束。這可能是為補考/重考留彈性，但必須**明文決定**：
- 若允許多筆同 type：定義「計入總成績的是哪一筆」（最新？標記 is_active？）
- 若不允許：加 partial unique index，並設計補考的表達方式（如 `type='midterm_makeup'` 或 version 欄位）

### 2.6 grader「limited」權限無資料模型

PRD §5.3：批改者「只看到被指派的評量或題目」；architecture §6.2 給 grader「掃 QR 登分 = limited」。但 data-model **沒有 grader_assignments 表**，API 無從檢查。→ 補 `grader_assignments(course_id, user_id, assessment_id)` 表 + resolve/grade API 的授權檢查。

### 2.7 grades.status 語意表

status（normal|missing|absent|excused|late|void）與 score 的組合語意未定義：late 可否同時有分數？missing 是 NULL 還是 0？excused 進不進分母？→ 做一張「status × score × 是否計入分母」對照表寫入 data-model §8.1。

---

## 3. P0 — 安全缺口（正式版上線前）

| # | 缺口 | 情境 | 對策 |
|---|------|------|------|
| S1 | 登分無認證（demo 現況；正式版規格有意圖但未落地到 endpoint 層） | 學生拍下同學 QR 自行開登分頁；任何拿到網址的人可改分 | 所有 resolve/grade endpoint 強制 assistant+；`/p/[token]` 依 §2.1 決議 |
| S2 | 手機遺失／放桌上被動手 | 學生拿起 TA 未鎖定的手機掃自己考卷打 100 | session timeout（5 分鐘）＋登分頁鎖屏／PIN 再確認 |
| S3 | 併發登分無鎖 | 兩位 TA 同時掃同一學生，後存者靜默覆蓋 | grades 加 version 欄做 optimistic lock；衝突時要求重載並顯示對方紀錄 |
| S4 | token 生命週期不完整 | 重印後舊紙本 token 仍有效；作廢無理由與權限定義 | qr_tokens 加 `superseded_by`；重印自動作廢舊 set；revoke 需 teacher+ 並記 reason |
| S5 | token 可預測（demo 為刻意設計；action-plan §6.3 已要求正式版 crypto random） | 已知 assessment id + 名冊可推算所有 token | 正式版：`crypto.randomBytes` + Base32 + check digit + DB unique 碰撞重試；resolve endpoint 加 rate limit（如 10 次/分/IP） |
| S6 | audit 不完整 | 改分無法回答「誰、何時、從多少改到多少、為什麼」 | grade_events 定 action 枚舉、append-only；修改已存在成績需填 reason；scan_events 與 grade_events 關聯 |
| S7 | 共用螢幕隱私 | 投影時登分畫面顯示他人分數 | 登分 UI 提供 presenter mode（遮分數）；成績列表頁與掃描頁分離 |

---

## 4. P1 — 對抗測試計劃（可直接轉成 test case / 現場演練）

### 4.1 計算層單元測試（新系統必備，對照舊系統行為）

1. `with_total`：權重總和 ≠ 100（70、120）；缺類別；全 None → None；weight=0 類別不貢獻
2. 同 type 多筆 exam 存在時的總成績行為（依 §2.5 決議）
3. exam.max_score 與 course 預設 max_score 不一致時的百分比換算
4. 紅字判定：原始分 59/100 紅、61/80 不紅（76.25%）、59/80 紅——確認比對的是 raw
5. 請假 bypass：請假→補分仍 bypass；attendance 後補登→回溯；absent/late 不觸發；lesson_date 為 NULL 不觸發
6. semester lock：鎖定後所有寫入路徑（登分、改分、權重、attendance）都被擋，含 API 直呼

### 4.2 掃描與 token 測試

7. check digit：單字元錯誤 100% 攔截、相鄰換位攔截率驗證；check 失敗時**擋存**（demo 目前僅警告仍放行，app.js:437-443——需改）
8. revoked / superseded token → 明確錯誤訊息（「此紙本已作廢，請聯繫老師」）
9. 非本評量 token、非 PGD payload → 拒絕（demo 已有 locked-assessment gate，保留）
10. 同 payload 1.5s 內重複 → debounce；不同 session 重掃 → 顯示已登分 + 強制確認才可覆寫（目前為 advisory）
11. 兩個 QR 同框 → 偵測多碼並警告（jsQR 只取第一個）
12. server-side 冪等：同一 (token, actor) 重送 POST 不產生兩筆 grade_events？（idempotency key）

### 4.3 併發與韌性測試

13. 兩 TA 併發寫同一 grade → optimistic lock 衝突可重現、無靜默覆蓋
14. 斷網掃描 10 張 → 恢復後 sync queue 全數送達、UI 有 pending 指示、關頁警告
15. DB 從 2 小時前備份還原 → reconciliation 工具能比對 manifest vs grades 找出缺漏

### 4.4 現場演練（開學前用假名冊跑一次）

16. 印壞/污損 QR → 手動輸入 token 流程走通
17. 兩份考卷釘在一起 → 頁序警告（掃到非預期 pageNo）
18. 兩學生互換標籤 → 發放時 roster checklist 點名核對 + 登分 UI「確認學生身分」步驟能攔下
19. 開考前 10 分鐘臨時加一名學生 → Emergency Label Mode 現場補印單張
20. 學期中改權重 → export 內嵌權重快照與生效日；重匯出時警示權重已變更

---

## 5. 三方視角設想

### 5.1 老師視角

- **信任與問責**：需要「每位 TA 的登分/改分報表」與 outlier 偵測（某 TA 平均給分顯著偏高、大幅改分次數）；大幅改分（如 >10 分）可設須老師覆核
- **政策可見性**：紅字規則、請假 bypass、權重正規化是老師的教學政策，UI 與匯出必須忠實呈現且不可被實作細節悄悄改變（§2.2-2.4 全部源自這裡）
- **權重治理**：權重歷史（誰、何時改的）＋匯出快照；學期鎖定後解鎖需留紀錄
- **匯出**：Excel 活公式版本沿用時注意現有公式脆弱點——絕對儲存格引用（'設定'!$B$2:$B$7）與 exam_max_row 依學生數推算，插刪列會靜默指錯（export.py:683-699）；建議新系統匯出改為值＋另附公式版

### 5.2 學生視角

- **隱私**：/p/[token] 不可枚舉出他人資訊；投影登分時不露他人分數；QR payload 不含個資（已設計 ✓）
- **申訴權**：成績爭議需要完整版本歷史支撐（「6/29 15:20 由 RegChien 從 85 改為 88，原因：加分題重閱」）；現有 email versioning 是好基礎，新系統把它變成一等公民（grade_events 對學生申訴可出示）
- **不被冤枉**：請假不會被算 0（§2.2）；缺考「缺考」與 0 分在 UI 與匯出上可區分
- **公平**：換貼標籤、代掃等作弊路徑被發放核對＋登分確認擋住；補印新生與晚加選學生同樣有正式 QR，不會變成系統外手工帳

### 5.3 助教視角

- **現場效率與防呆**：存檔前確認對話框（姓名＋學號＋分數）；目前堆疊（stack）追蹤，跨堆疊時警告；已登分覆寫需明確確認；undo 需持久化（demo 的 undo stack 在記憶體，重整即失）
- **弱網環境**：教室 WiFi 不穩是常態——offline queue + 同步狀態指示是 TA 的核心需求，不是 nice-to-have
- **自我保護**：完整 audit 也保護 TA——能證明「那筆改分不是我做的」；手機遺失有鎖屏就不會揹鍋
- **批改分工**：grader_assignments（§2.6）讓 TA 只看到自己負責的堆，減少誤掃他堆

---

## 6. P2 — 營運強化（正式多課程版前）

- 備份/還原策略與 reconciliation 工具（manifest ↔ grades 比對）
- 時間戳一律 UTC 存、course 帶 timezone 欄、UI 顯示當地時間；deadline 比較規則文件化
- scan_events/audit/掃描影像的保存期限與個資刪除政策（台灣個資法）
- 通知系統設計（due_date 過期、成績公布、改分通知）——PRD 有欄位無流程
- attendance UNIQUE 約束允許同日同時 absent+late，語意上應互斥（除 leave 外）

## 7. 建議的文件修訂清單

| 文件 | 修訂 |
|------|------|
| system-architecture.md | 新增 §4.2.1 API auth 細則（/p/[token] 雙層模式、錯誤格式）；§5.7 AttendanceService 補 isExcused 自動判定；§7 錯誤處理章 |
| data-model.md | §6.1 註明 weight/category_weight 語意與 (course_id,type) 唯一性決策；§8.1 status×score 語意表；§10.1 scan_events.action 枚舉；§12 補 with_total 公式；新增 §13 worked example |
| product-requirements.md | §7.5 補紅字規則（raw<60）；§8.5 隱私與保存期限 |
| migration-from-grade-tui.md | §4.9 grade_weights 類別權重遷移規則；§5.4 bypass 驗證擴充回溯案例 |
| qr-paper-workflow.md | §8.5 併發與去重窗口；重印時舊 token 作廢規則 |
| claude-code-action-plan.md | §6.3 補正式版 token 演算法（CSPRNG、check digit 演算法選型、碰撞重試）與 rate limit |
