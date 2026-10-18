# PaperGrade 改善行動計劃

狀態：Active v1.0
日期：2026-07-06
依據：`docs/system-design-review-2026-07-05.md`（全方位設計審查：文件交叉比對＋程式碼驗證＋紅隊對抗分析）

本文件是審查結論的**執行索引**：Phase A 規格修訂（已隨本文件一併完成）、Phase B 對抗測試套件、Phase C 安全實作項目，均對映到 `rebuild-roadmap.md` 的 8 週計畫。

---

## 0. 決策紀錄（Decision Log）

### 使用者決策

| # | 決策 | 內容 |
|---|------|------|
| D1 | `/p/[token]` 嚴格認證 | 學生未登入看不到**任何**資訊。所有 token 頁面與 API 要求已登入＋該課程 assistant 以上角色；無公開頁、無極簡資訊模式。 |
| D2 | 補考/重考模型（授權代決） | 主考試 partial unique（每課程每 type 至多一筆 primary）；補考/重考為新 assessment 列，`makeup_for_assessment_id` FK + `score_policy`（replace / max / latest）。 |
| D3 | 兩個課程級開關 | `grade_lock_on_save`（成績存檔後鎖定，預設關）；`grade_change_approval_threshold`（TA 改分超過幅度需老師核准，NULL＝關）。 |
| D4 | 學生自助核對（2026-07-16） | D1 的「嚴格認證、無公開頁」不變；新增已登入學生本人 ownership 分支，只能讀自己的已公布成績並回報紙本／系統分數不一致。學生掃到他人 token 一律 404。 |

### 衍生設計決策

| # | 決策 | 理由 |
|---|------|------|
| DD-1 | 補考用 FK 連結，不用 `type='midterm_makeup'` | 獨立 type 會破壞類別權重查找與 with_total 類別對映 |
| DD-2 | 開關做成 `courses` 明確欄位 | 僅兩個設定、登分熱路徑讀取、需強型別與 DB 預設；設定超過 5 個再改 course_settings 表 |
| DD-3 | 類別權重獨立為 `course_category_weights` 表；刪除 `assessments.category_weight` | 鏡像舊 `grade_weights`，遷移直接照搬；消除 weight / category_weight 雙欄語意混淆 |
| DD-4 | 非授權 principal resolve token 一律 404 | 與 token 不存在無法區分，防跨學生／跨課程 token 與課程存在性枚舉；授權 principal = paper owner student、assistant 以上或 assigned grader |
| DD-5 | Check digit 採 Damm 演算法 over Crockford Base32 | 100% 攔截單字元錯誤與相鄰換位 |
| DD-6 | `excused` 為計算時自動導出（attendance JOIN，回溯生效）；人工僅覆寫 | 對齊舊系統 `grade.py:500-544` NOT EXISTS 語意，避免「忘記標記→請假被算 0」的回退 bug |
| DD-7 | missing/absent 存 `score=NULL`、status 帶語意、計算 COALESCE 為 0 | 符合舊系統；CHECK 約束強制 status × score 合法組合 |

---

## 1. Phase A — 規格修訂（已完成 ✅ 2026-07-06）

| 文件 | 章節 | 修訂內容 | 對應審查條目 |
|------|------|----------|--------------|
| data-model.md | §4.2 | courses 加 timezone、T1/T2 開關欄位＋語意 | D3、review §5.1 |
| data-model.md | §6.1 | 補考模型（makeup_for、score_policy、partial unique index）、weight 語意、刪 category_weight | D2、review §2.3、§2.5 |
| data-model.md | §6.3（新） | course_category_weights 表 | review §2.3 |
| data-model.md | §6.4（新） | grader_assignments 表 | review §2.6 |
| data-model.md | §7.4 | qr_tokens 生命週期（superseded_by、revoked_by、reason） | S4 |
| data-model.md | §8.1 | grades 加 version / locked、CHECK、status×score 語意表 | review §2.7、S3 |
| data-model.md | §8.2 | grade_events action 枚舉、append-only、scan_event_id | S6 |
| data-model.md | §8.3（新） | grade_change_requests 表與核准流程 | D3-T2 |
| data-model.md | §10.1 | scan_events action 枚舉、grade_event_id | S6 |
| data-model.md | §12（重寫） | with_total 正式公式、請假 bypass 導出語意、類別平均、補考有效成績、寫入閘門 | review §2.2、§2.3、DD-6 |
| data-model.md | §13（新） | 五學生 worked example（分母 120/100 斷言） | review §2.3 |
| system-architecture.md | §4.2.1（新） | API 認證細則、錯誤 envelope、rate limit、session timeout | D1、S1、S2、S5 |
| system-architecture.md | §5.6 / §5.7 | GradeService 補考／閘門／紅字；AttendanceService isExcused | review §2.2、§2.4 |
| system-architecture.md | §6.2 | 權限表補列（補考、解鎖、核准、開關、token 作廢）＋ grader limited 定義 | review §2.6 |
| system-architecture.md | §7（新章） | 錯誤處理與併發（衝突契約、掃描防護、presenter mode） | S3、S7 |
| product-requirements.md | §5.4 | 學生角色重寫（無帳號、永不公開） | D1 |
| product-requirements.md | §7.5 | 紅字規則、T1/T2 UX、補考登分 | review §2.4、D3 |
| product-requirements.md | §7.6 | bypass 自動導出措辭 | DD-6 |
| product-requirements.md | §8.1 / §8.5（新） | 防枚舉、presenter mode；保存期限 placeholder | S7、P2 |
| qr-paper-workflow.md | §7.5 | 登分前置認證條件 | D1 |
| qr-paper-workflow.md | §8.1–8.3 | 鎖定成績分支、token 錯誤三分類 | D3-T1、S4 |
| qr-paper-workflow.md | §8.5 / §8.6（新） | 併發與去重六規則；補印與 token 生命週期 | S3、S4 |
| migration-from-grade-tui.md | §4.7–4.13 | grade_weights 遷移（新 §4.9）、makeup NULL、version/locked、唯一性說明 | review §2.3、§2.5 |
| migration-from-grade-tui.md | §5.1 / §5.4 | 權重 count 檢查；bypass 回溯驗證案例 | review §2.2 |
| claude-code-action-plan.md | §6.3 | 正式版 token 規格（CSPRNG＋Damm＋rate limit＋擋存） | S5 |

---

## 2. Phase B — 對抗測試套件

來源：review §4 的 20 條測試。對映 `rebuild-roadmap.md` 週次；#2 因 D2 定案改寫為 score_policy 三種各一測。

### 計算層單元測試（Week 3–4：migration + GradeService 完成後）

| # | 測試 | 斷言重點 |
|---|------|----------|
| 1 | with_total 權重總和 ≠ 100（70、120）、缺類別、全 None、weight=0 | data-model §13 五組數字逐一命中 |
| 2 | 補考 score_policy：replace（含補考較低、補考缺考計 0）、max、latest（平手比 created_at） | data-model §12.4 |
| 3 | exam.max_score 與 grades.max_score 快照不一致 | 換算以 assessments.max_score 為準＋UI 警告 |
| 4 | 紅字：59/100 紅、61/80 不紅（76.25%）、59/80 紅、56/80 紅（70%） | 比對 raw，與百分比無關 |
| 5 | 請假 bypass：先登分後補請假（回溯）、先請假後補分、absent/late 不觸發、lesson_date NULL 不觸發 | migration §5.4 案例 4–7 |
| 6 | semester lock 擋所有寫入路徑（登分、改分、權重、attendance、建 makeup），含 API 直呼 | 423 COURSE_LOCKED |

### 掃描與 token 測試（Week 5；#7 可先修 demo）

| # | 測試 | 斷言重點 |
|---|------|----------|
| 7 | Damm check digit：單字元錯誤 100% 攔截、相鄰換位攔截；失敗**擋存** | demo app.js:437-443 現為警告放行，需先修 |
| 8 | revoked / superseded token → 專屬錯誤訊息與 scan_event | workflow §8.3 三分類 |
| 9 | 非本評量 token、非 PGD payload → 拒絕 | demo locked-assessment gate 保留 |
| 10 | 同 payload 1.5s debounce；跨 session 重掃 → 強制確認才可覆寫 | workflow §8.5 (1)(2) |
| 11 | 兩 QR 同框 → 偵測並警告 | workflow §8.5 (6) |
| 12 | 冪等：同 (token, actor, Idempotency-Key) 重送 → 單一 grade_event | architecture §4.2.1 |

### 併發與韌性（Week 4–5 / 7 / 8）

| # | 測試 | 週次 |
|---|------|------|
| 13 | 兩 TA 併發寫同一 grade → 409 VERSION_CONFLICT 可重現、無靜默覆蓋、details 含對方資訊 | Week 4 schema、Week 5 端點 |
| 14 | 斷網掃描 10 張 → sync queue 全數送達、pending 指示、關頁警告 | Week 7 |
| 15 | 備份還原後 reconciliation：manifest ↔ grades 比對找出缺漏 | Week 8 |

### 現場演練（Week 8 dry run，用假名冊）

| # | 演練 | 驗證 |
|---|------|------|
| 16 | 印壞／污損 QR | 手動輸入 token 流程走通 |
| 17 | 兩份考卷釘在一起 | 頁序警告（掃到非預期 pageNo） |
| 18 | 兩學生互換標籤 | 發放 roster checklist 點名核對＋登分 UI 身分確認攔下 |
| 19 | 開考前 10 分鐘臨時加一名學生 | Emergency Label Mode 現場補印單張 |
| 20 | 學期中改權重後匯出 | export 內嵌權重快照與生效日；重匯出警示權重已變更 |

### 認證與權限測試（D1/D3 新增，Week 2 起）

| # | 測試 | 斷言重點 |
|---|------|----------|
| 21 | 未登入開 /p/[token] → 401；已登入非課程成員 → 404（與不存在 token 回應完全相同） | DD-4 |
| 22 | grader 掃未指派 assessment 的 token → 404 | grader_assignments |
| 23 | T1 開啟：存檔即鎖定；TA 改鎖定成績 → 導向申請；teacher 解鎖留 audit | data-model §8.3 |
| 24 | T2 門檻 =10：TA 改 85→92 直接寫入；改 85→96 → pending request；老師核准時版本已漂移 → superseded | grade_change_requests |
| 25 | 同一成績已有 pending 再送 → 409 PENDING_REQUEST_EXISTS | partial unique index |

---

## 3. Phase C — 安全項目 × 8 週 Roadmap 對映

| 項目 | 內容 | 落地週次 |
|------|------|----------|
| S1 | 所有 resolve / grade endpoint 強制認證（middleware 起步即含） | Week 2（auth stub）、Week 5（/p/[token] 上線即嚴格） |
| S6 | audit：grade_events 枚舉、append-only、scan_event 關聯 | Week 4（audit log 產出物） |
| S3 | optimistic lock（grades.version）＋ 409 衝突對話框 | Week 4（schema＋登分頁）、Week 5（QR 路徑） |
| S4 | token 生命週期：重印自動 superseded、作廢需 reason | Week 5 |
| S5 | CSPRNG token + Damm check digit + rate limit | Week 5 |
| T1/T2 | 課程開關與 grade_change_requests 流程 | Week 4（schema）、Week 5–6（UI） |
| S2 | 掃描頁 session timeout 5 分鐘＋覆寫 PIN | Week 7（mobile scanner UX） |
| S7 | presenter mode（投影遮分數） | Week 7 |
| B7 | 離線 sync queue＋同步狀態指示 | Week 7 |

---

## 4. 遺留與 P2（不阻擋 pilot）

1. scan_events／掃描影像**保存期限**與個資刪除政策（PRD §8.5 placeholder 已立，pilot 後補齊）。
2. 通知系統（due_date 過期、成績公布、改分通知）——PRD 有欄位、無流程設計。
3. attendance_records 同日 absent＋late 語意互斥約束（目前 UNIQUE 允許並存；bypass 規則已明定不受影響）。
4. 備份／還原 reconciliation 工具（Phase B #15 先以測試形式存在，工具化列 P2）。
5. TA 改分 outlier 偵測報表（老師視角的信任機制，review §5.1；T2 上線後評估需求）。
6. demo 待修項：check digit 擋存（app.js:437-443）、undo stack 持久化——若 demo 繼續作為展示用途才修。

---

## 5. 參考

- 審查報告：`docs/system-design-review-2026-07-05.md`
- 時程：`docs/rebuild-roadmap.md`（8 週計畫）
- 舊系統 ground truth：`src/grade_tui/database/models.py:202-231`（with_total）、`src/grade_tui/services/grade.py:500-544`（請假 bypass）、`services/export.py:701-716`（紅字）
