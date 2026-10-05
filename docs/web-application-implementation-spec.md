# PaperGrade Web Application 實作規格

狀態：Implementation Baseline v1.0

日期：2026-07-16

適用範圍：`grade-management-system` 由既有 Console／browser demo 擴建為正式多角色 Web Application

規範語氣：本文的「必須／不得」為上線必要條件；「應」為預設實作，偏離時必須留下 ADR 與風險接受紀錄。

---

## 0. 結論與決策優先序

### 0.0.1 目前實作狀態（2026-07-16）

`papergrade-web/` 已超過純 UI demo：目前具備 PostgreSQL migration、SERIALIZABLE transaction adapter、AES-GCM/HMAC token protection、OIDC Authorization Code + PKCE 與 server-side session、逐請求 ownership/RBAC、rate limit、成績冪等與版本鎖、course lock、grade lock-on-save、超門檻／鎖定成績改分申請、教師核准／駁回／解鎖、assessment 公布 checksum、未公布防洩漏、請假回溯 bypass、補考 `replace|max|latest`、學生 discrepancy report、老師預警、Template 套用，以及紙本 revoke/reissue/supersede lifecycle。上述能力有 MemoryRepository golden tests、PGlite PostgreSQL integration tests、production build 與瀏覽器三角色端到端流程作為證據。

目前已補齊舊 TUI category-weight／`with_total`／leave bypass 語意、教師 CSV 稽核快照、真實 SQLite read-only migration runner、53 人逐生核對，以及受 course lock／optimistic version／idempotency 保護的 weight mutation。仍不得宣稱校方 production acceptance 已完成：真實 IdP 尚未整合驗收；相機雖已有 `BarcodeDetector` progressive enhancement，但目標裝置與實體掃描槍矩陣、列印品質及 ZXing fallback 尚未驗收；備份／還原腳本已具 checksum 與安全閘門，但真實 restore drill、離線 queue、資料保存排程，以及把全域 snapshot/advisory lock 拆成 aggregate-specific SQL repository 亦尚未完成。這些是正式採用前外部／營運 gate，不得因 Web Application 功能與自動測試完成而降級。

目前工作樹可證明兩件事：舊 Console 已驗證部分成績領域規則，`papergrade-demo` 已驗證紙本 QR、相機連續掃描、標籤與 PDF overlay 的互動可行性；但兩者都不是可直接上線的 Web 系統。正式版必須新建具伺服器端認證、授權、交易、稽核與併發控制的應用層，舊 SQLite 與 demo 只作為 migration ground truth 與 UX prototype。

本文依下列優先序裁決文件衝突：

1. 本次最新需求：學生登入後可掃描自己的紙本 QR，且只可讀取自己的紙本與已公布成績。
2. 已定案且不得回退的政策：嚴格認證、404 防枚舉、補考獨立 assessment、成績鎖定與超門檻改分核准。
3. `docs/improvement-action-plan.md`、`docs/data-model.md`、`docs/system-architecture.md` 中未被本次需求取代的領域規則。
4. 舊 TUI 的計算結果與 migration 驗證案例。
5. `papergrade-demo` 僅作互動參考，不作安全或資料一致性基線。

因此，舊 PRD「學生沒有帳號、永不使用本系統」與「`/p/[token]` 僅 assistant 以上可開啟」已被本次需求局部取代。新的規則是：`/p/[token]` 一律先登入；學生成功登入後只有在 token 所屬 `paper_instance.enrollment.student` 確實綁定目前帳號時，才能看到自己的唯讀資料；掃到他人 token、跨課程 token 或不存在 token，均回完全相同的 404。

### 0.1 不變的正式政策

- QR／條碼只是定位資料的 opaque identifier，不是登入憑證，也不是 bearer capability。
- 未登入不得取得任何課程、學生、評量、token 狀態或成績資訊。
- 學生 ownership 與 staff RBAC 必須在伺服器每一個 endpoint 重新驗證，不得信任前端傳入的 student、course 或 role。
- 補考／重考建立新的 `assessment`，以 `makeup_for_assessment_id` 指向主考，並採 `replace | max | latest`。
- `course.is_locked`、`grade_lock_on_save`、`grade_change_approval_threshold`、`grades.version` 與 `grade_change_requests` 必須完整落地。
- 請假 bypass 於計算時由 attendance JOIN 自動導出且可回溯；權重分母與單科 raw score `< 60` 紅字規則不得改變。

---

## 1. 現況稽核與缺口

### 1.1 已有且可重用的能力

| 現況資產 | 可重用內容 | 正式版使用方式 |
|---|---|---|
| `StudentGradeSummary.with_total()` | 只納入非 `None` 類別、以實際出現權重和為分母 | 移植為 pure domain function，建立 golden tests |
| `GradeService.get_student_assignment_average()` | 缺交為 0、leave 與 lesson date JOIN 後 bypass | 移植查詢語意，不沿用 SQLite SQL 寫法 |
| semester lock | 已有鎖定概念與部分寫入檢查 | 擴成所有 policy mutation 的 server-side gate |
| TUI 匯出 | 現有老師慣用格式與 raw `<60` 標示 | 建立固定 fixture 比對新匯出 |
| browser stream scanner | `getUserMedia`、`jsQR`、後鏡頭 fallback、1.5 秒 debounce | 移植到 PWA client；解析結果仍送 server 驗證 |
| QR label／manifest／overlay | QR quiet zone、列印排序、source hash、manifest 概念 | 改由受控 job 與 object storage 產出 |

### 1.2 不可直接上線的缺口

| 面向 | 工作樹現況 | 必須補齊 |
|---|---|---|
| 認證 | Console 固定 `current_user_id = 1`；demo 無登入 | OIDC、server session、學生身分綁定、CSRF、重新驗證 |
| 授權 | 無 endpoint；global `users.role` 不足以表達跨課程角色 | student ownership query + course-scoped RBAC + grader assignment |
| 資料庫 | 單機 SQLite、單連線、無 tenant boundary | PostgreSQL、tenant/course 邊界、唯一約束、RLS defense-in-depth |
| 成績寫入 | upsert 靜默覆寫，無 version | optimistic lock、idempotency、鎖分／核准、原子 audit |
| Audit | 多數由 Console 成功後手動呼叫；可能把 UPDATE 記成 INSERT，record id 亦可能不是 score id | domain transaction 內 append-only event；直接寫表也不能繞過 |
| Token | demo deterministic；檢查碼錯誤仍放行 | CSPRNG、Damm、hash-at-rest、生命週期、錯誤即阻擋 |
| 重複掃描 | demo 只提示，可直接覆蓋 | server-side state、明確確認、version conflict、冪等重送 |
| Undo | 記憶體 stack，重整消失 | 以反向 grade event 建立可稽核的更正，不做資料刪除 |
| Overlay | 上傳後即啟用大量產生；未證明真的先 preview；加密 PDF 仍嘗試忽略加密 | preview approval server gate、sandbox worker、禁止未授權加密檔 |
| 隱私 | demo 把真實名冊放在靜態 JS 與 localStorage | 名冊不得進 public bundle；PII 只能由授權 API 回傳且 `no-store` |
| 學生端 | 既有文件明文排除學生登入 | 新增 identity binding、own-paper resolve、成績公布與比對回報 |
| 教師預警 | 只有班級平均、排名與及格率 | 可解釋、版本化、可人工覆核的風險與資料品質警示 |
| Template | 無模型、無版本與套用規則 | immutable template version、dry-run diff、course pinning |

### 1.3 舊系統特別風險

1. `create_assignment`、`create_exam`、`set_grade_weight` 與 `delete_attendance_record` 等路徑未一致套用 semester lock；正式版不得以「有一個 lock helper」推定所有寫入已受保護。
2. 舊 audit 是呼叫端自律，不與被稽核寫入共用交易；正式版必須由 domain service／DB trigger 強制。
3. `users.role` 是全域角色，無法表達同一帳號在 A 課為老師、B 課為學生；正式版角色必須 course-scoped。
4. `qr_tokens.target_type + target_id` 為 polymorphic FK，DB 無法保證 target 存在；正式版改用明確 FK。
5. `paper_instances.instance_token`、`paper_pages.page_token` 與 `qr_tokens.token` 重複保存相同概念；正式版以 `qr_tokens` 為唯一 token source of truth。
6. `grade_events` 與 `scan_events` 的雙向 FK 會增加建立順序與循環依賴；正式版採單向 `grade_events.source_scan_event_id`。

---

## 2. 目標架構

### 2.1 邏輯架構

```text
Student Web / TA Scanner PWA / Teacher Web
                  |
             HTTPS + CSP
                  |
        Next.js Web + BFF/API v1
                  |
   AuthZ policy / Domain application services
      |          |          |          |
 PostgreSQL   Object     Job queue   Outbox
  + RLS       storage    + worker    dispatcher
      |          |          |
 grades      PDF/XLSX    paper jobs / warning snapshots
 audit       manifests   notifications
```

### 2.2 建議 monorepo 邊界

```text
apps/web                 Next.js App Router，三角色 UI、Route Handlers
apps/worker              PDF、export、warning snapshot、notification jobs
packages/domain          純 TypeScript 領域規則與 policy gates
packages/authz           ownership／RBAC policy 與測試矩陣
packages/db              PostgreSQL migrations、Drizzle/Prisma repositories
packages/contracts       Zod schema、OpenAPI、error codes、event schema
packages/scanner         camera、keyboard-wedge、offline queue adapter
packages/templates       template JSON Schema、diff／apply engine
```

API controller 只可做 session、schema validation、policy call、DTO mapping；成績公式、補考解析、鎖定順序、預警算法與 template apply 不得寫在 React component 或 route handler。

### 2.3 實作技術基線

| 層級 | 基線 |
|---|---|
| Web | Next.js App Router + TypeScript；server component 不得預取未授權資料 |
| API contract | REST `/api/v1` + OpenAPI 3.1 + Zod runtime validation |
| DB | PostgreSQL 16+；SQLite 僅作 migration source 與 unit fixture |
| ORM | Drizzle 或 Prisma 擇一；交易與 partial index 需可落地原生 SQL |
| Auth | 校方／Google／Microsoft OIDC，Authorization Code + PKCE，DB-backed session |
| Scanner | camera `jsQR` 或 ZXing；USB/Bluetooth keyboard-wedge Code 128 |
| PDF | sandbox worker；label/cover 可 HTML→PDF，overlay 採 pypdf + ReportLab |
| Storage | S3/R2 compatible private bucket，pre-signed URL 最短可行 TTL |
| Jobs | durable queue；job idempotency + outbox，不以 in-process timer 代替 |
| Observability | OpenTelemetry trace、structured logs、metrics、error reporting（PII/token redaction） |

### 2.4 三個前端入口

- 學生：`/student`、`/p/[token]`。登入後只顯示自己的已公布成績、紙本狀態與比對回報。
- 助教：`/ta/scan`、`/ta/assessments/[assessmentId]/grading`。支援相機與掃描槍，預設 kiosk-like 快速模式。
- 老師：`/teacher/courses/[courseId]`、`/warnings`、`/change-requests`、`/templates`。
- `/p/[token]` 是共同登入 gateway：登入後依伺服器授權結果導向學生唯讀 view 或 staff grading view；在授權完成前不得 SSR 任何 token metadata。

---

## 3. 角色、權限與資料可見性

### 3.1 角色定義

- `student`：不是全域 user role；由 `student_identities.user_id -> students.id -> enrollments.course_id` 動態導出。
- `assistant`：`course_members.role='assistant'`，可執行該課 operational grading；不得改教學政策。
- `teacher`：`course_members.role='teacher'`，可管理課程政策、核准改分、公布成績與預警。
- `grader`：保留既有規格，為受 `grader_assignments` 限制的 assistant 子集合。
- `platform_admin`：維運身分，不因身分自動取得明文成績；break-glass 必須有工單、時效、理由與 audit。

### 3.2 預設權限矩陣

| 功能 | Student | Assistant | Grader | Teacher |
|---|---:|---:|---:|---:|
| 查看自己的已公布 paper／grade | yes | n/a | n/a | n/a |
| 查看他人 grade | no | course scope | assigned assessment only | course scope |
| 回報紙本與系統分數相符／不符 | own only | no | no | view／resolve |
| 掃 paper QR | own read-only | course scope | assigned only | course scope |
| 掃 score barcode 並首次登分 | no | yes | assigned only | yes |
| 修改既有未鎖 grade | no | threshold gate | threshold gate | yes + reason |
| 修改鎖定 grade | no | request only | request only | unlock 或 approve |
| 建立 assessment／makeup | no | no（可由 capability 額外授予一般 assessment） | no | yes |
| 產生 label／paper set | no | yes | no | yes |
| revoke／supersede token | no | request only | no | yes + reason |
| 公布／撤回成績 | no | no | no | yes |
| 查看 warning dashboard | no | operational queue only | no | yes |
| 核准／駁回改分 | no | no | no | yes |
| 建立／發布／升級 template | no | draft suggestion only | no | yes |
| 鎖定課程／變更權重與預警政策 | no | no | no | yes |

所有 capability override 都必須是明確 allowlist，例如 `assistant.can_manage_assessments=true`；不得以角色字串大小比較推導權限。

### 3.3 學生可見 DTO

學生成功解析自己的 token 後，只可收到：

- 課程顯示名稱、assessment 名稱與日期。
- 自己的 paper version／status。
- 成績是否已公布；已公布時顯示 score、max score、status、最後公布時間與 grade version。
- 自己針對該 grade version 的比對回報狀態。
- 不得收到 enrollment id、其他學生資料、TA email、內部 audit note、token lifecycle reason、風險分數或未公布草稿。

---

## 4. User Stories 與驗收條件

### 4.1 學生端

#### US-S1：掃描自己的紙本查成績

身為學生，我掃描紙本 QR，在登入後看到該紙本對應的已公布成績，以便與紙面分數比對。

驗收：

1. 未登入掃描時只導向 OIDC；登入 callback 保留原始 same-origin return path。
2. 登入者與 `paper_instance.enrollment.student` ownership 相符才回 200。
3. 掃到他人、跨 tenant、跨課程、未知、格式正確但不存在的 token，都回同一 `404 RESOURCE_NOT_FOUND` body、相同 cache header，前端顯示同一訊息。
4. assessment 尚未公布時回 `grade.state='not_published'`，不得洩漏 score 是否已登記。
5. 已公布時顯示 paper version、score、max score、status 與發布時間，不顯示內部 note。
6. 所有 student response 使用 `Cache-Control: private, no-store`，瀏覽器返回上一頁不得看到他人曾登入內容。

#### US-S2：回報紙面比對

身為學生，我可以選擇「相符」或「不符」；不符時輸入紙面分數與簡短原因，供老師複核。

驗收：

1. 回報必須綁定 `grade_id + grade_version + paper_instance_id`。
2. 學生不得直接修改 grade；mismatch 只建立 review item。
3. 同一 grade version 重送同一 idempotency key 只建立一筆；不同內容重用 key 回 409。
4. grade version 改變後，舊回報保留但標為 `stale`；學生可針對新版本重新比對。
5. 老師可 resolution 為 `confirmed_system | corrected_grade | insufficient_evidence`，每一步留 audit。

#### US-S3：可存取性與失敗復原

1. QR 掃描不是唯一入口；學生可從自己的 grade list 進入同一頁。
2. 頁面符合 WCAG 2.2 AA，狀態不只用顏色表達。
3. 網路錯誤不得把「查不到」顯示成「沒有成績」；需區分 retryable network error。

### 4.2 助教端

#### US-A1：掃紙本再掃分數條碼

身為助教，我在已選定課程與 assessment 的掃描 session 中，先掃學生紙本 QR，再掃 A4 分數表上的 Code 128 條碼，無需滑鼠即可完成登分。

驗收：

1. 掃描 session 固定 `course_id + assessment_id + grading_scheme_version_id`。
2. state 為 `AWAITING_PAPER` 時掃 score barcode 必須拒絕且發出不同的聲音／震動。
3. paper resolve 成功後清楚顯示姓名、學號末四碼、paper version、現有 grade 與滿分，state 變 `AWAITING_SCORE`。
4. score token 必須屬於相容 grading scheme；例如 10 分表不得用於滿分 100 且未定義轉換的 assessment。
5. 第二掃後以同一 DB transaction 寫 grade、grade_event、scan_input 與 idempotency response。
6. 成功後 state 回 `AWAITING_PAPER`，畫面、成功音與震動一致；正常路徑不跳確認 modal。
7. 從第二掃完成到 server confirmation 的 p95 小於 800 ms；從 camera decode 到 paper 顯示 p95 小於 2 秒。

#### US-A2：防錯、重複與衝突

1. check digit 錯誤必須在 lookup 前阻擋，不得像 demo 一樣警告後放行。
2. 已登分紙本需顯示現值；修改前要求理由與明確確認，並受 T1/T2 gate。
3. 兩位 TA 同時修改同一 grade，後寫者收到 409 及目前值，不得 silent overwrite。
4. paper resolve 後 30 秒未掃 score，target 自動清除；不可讓下一個 score 寫入過期學生。
5. `AWAITING_SCORE` 時若掃另一張 paper，UI 必須明示「已改選下一份，前一份未登分」並留下 scan event；不得把下一個 score 寫到舊 target。
6. revoked／superseded paper 對有權 staff 可顯示可操作訊息；無 course 權限者仍只得 404。

#### US-A3：鎖定與改分申請

1. `course.is_locked` 一律回 423，任何 client 不能繞過。
2. `grade.locked=true` 時 assistant 只能建立 `locked_grade_edit` request。
3. 變更幅度大於課程 threshold 時建立 pending request，不修改 grade。
4. 同一 grade 同時只允許一筆 pending；核准時 version 漂移則 request 自動 superseded。

### 4.3 老師端

#### US-T1：掌握成績與風險

身為老師，我能看到每位學生的目前成績、完成度、缺交／缺考、請假 bypass、學業風險理由與資料品質警示。

驗收：

1. Dashboard 顯示每一風險 band 的可解釋 reason codes，不只顯示單一黑盒分數。
2. 點入學生時可展開「哪些 assessment、權重、missing、attendance 造成此結果」。
3. `best_case_final < pass_mark` 可被測試資料穩定重現並標 critical。
4. 學生 mismatch、pending 改分、TA 高頻大幅修改列為 data-integrity queue，不直接提高學生 academic risk。
5. 發送預警前必須由老師人工確認；系統不得單憑演算法自動寄出「可能被當」通知。

#### US-T2：公布與成績治理

1. 未公布 grade 對學生不可見；公布操作需 preview 人數與 assessment。
2. 核准改分必須顯示 old/new、理由、申請人、grade version；核准、駁回皆留 event。
3. 學期鎖定後，grade、assessment、weight、attendance、makeup、publication 的任何 mutation 都被 server gate 擋下，除明確 teacher unlock 流程。
4. 補考顯示主考、所有 makeup、每筆 policy 與最後有效成績來源。

### 4.4 Template

#### US-M1：建立並套用課程範本

1. 老師可從既有課程或空白建立 draft template，內容不得包含學生、token、grade 或 email。
2. 發布後 version immutable；任何修改建立新 version。
3. 套用前顯示 dry-run diff、衝突、將新增的 assessments／weights／layouts／warning policy。
4. 套用須使用單一 transaction 與 idempotency key；失敗不得留下半套 course。
5. 已有 grade 的 course 升級 template 時，禁止 silent reinterpretation；涉及 max score、weight、score policy 的變更需 teacher 明確 migration approval 與 audit snapshot。

---

## 5. 威脅模型

### 5.1 資產與信任邊界

高價值資產：學生身分、名冊、未公布與已公布成績、紙本對應關係、grade history、OIDC session、PDF/manifest、template policy、warning records。

信任邊界：

1. 學生／TA／老師瀏覽器與 Internet。
2. Web/BFF 與 IdP。
3. API 與 PostgreSQL／object storage／queue。
4. PDF worker 與不可信上傳檔。
5. USB/Bluetooth scanner 輸入與一般鍵盤輸入。

### 5.2 主要威脅與控制

| 威脅 | 情境 | 必要控制 |
|---|---|---|
| IDOR／越權 | 學生改 URL token 查同學；TA 查別課 | ownership/RBAC join；404 normalization；tenant predicate；authz tests |
| Token 枚舉 | 猜短碼、觀察 404/410 差異 | token 非 authority、HMAC-at-rest、rate limit、未授權一律同 404、log redaction |
| 紙本偷拍 | 學生拍同學 QR | 登入後 ownership；任何 QR 本身不授權 |
| TA 裝置遭使用 | 手機未鎖被學生拿去掃 10 分 | scanner 5 分鐘 idle lock、敏感覆寫 re-auth、managed-device 建議、session revoke |
| 條碼注入 | 手動輸入偽造 `score=10` | opaque score token、scheme binding、server state machine；不接受 client raw score barcode |
| stale target | 先掃 A，過久後對 B 的分數掃入 A | 30 秒 target expiry、顯示 target、paper replacement event、server session revision |
| 重送／雙擊 | 網路 retry 建兩筆 event | Idempotency-Key + request hash + atomic response record |
| 併發覆寫 | 兩位 TA 改同一筆 | `expected_version` + row condition + 409；pending unique index |
| CSRF | 已登入教師被第三方觸發公布／核准 | SameSite cookie、CSRF token、Origin check；GET 不做 mutation |
| XSS | 名稱／note 注入 scanner 或 dashboard | contextual escaping、CSP nonce、禁止 unsafe HTML、Zod length limits |
| Session theft | cookie、shared computer | HttpOnly/Secure/SameSite、rotation、idle/absolute timeout、global revoke |
| Insider abuse | TA 大量改分或 teacher 越權 | least privilege、reason、append-only audit、outlier/data-integrity dashboard |
| Template poisoning | template 更新偷偷改權重 | immutable version、checksum、diff approval、course pinning |
| PDF 攻擊 | 畸形／加密 PDF 使 worker RCE/DoS | MIME+magic validation、size/page limits、sandbox/no network、AV scan、timeout |
| PII 洩漏 | access log/Sentry 記 raw token 或姓名 | structured redaction、token fingerprint、PII allowlist、private bucket、no-store |
| Supply chain | scanner/PDF 套件被植入 | lockfile、SCA、SBOM、signature/provenance、定期 patch |
| 離線 queue 洩漏 | 共用裝置 IndexedDB 留分數 | Phase 1 online-only；啟用時加密 opaque payload、reauth 才 sync、登出清除 |

### 5.3 安全負面需求

- 不得以 QR token、學號、email 任一項單獨當作學生驗證。
- 不得把真實 roster 編入 public JS bundle、source map、HTML 或 client seed。
- 不得在 URL query、analytics、trace attribute 記錄 raw token；`/p/[token]` access log 必須由 middleware redaction。
- 不得對外區分「token 存在但非本人」與「token 不存在」。
- 不得讓 student API 接受任意 `student_id`／`enrollment_id` 查詢。
- 不得在 browser localStorage 儲存 session、grade draft 或完整學生 DTO。

---

## 6. 認證、學生 Ownership 與 Staff RBAC

### 6.1 Identity binding

1. OIDC identity 以 `(issuer, subject)` 唯一識別，不以可變 email 當 primary key。
2. `email_verified=true` 仍不足以自動綁學生；綁定來源必須為校務匯入、老師核准邀請或一次性 enrollment claim，並記 `verified_by/method/verified_at`。
3. 一個 organization 內每個 `students.id` 至多綁一個 active user；合併／換帳號需 teacher/admin workflow 與 audit。
4. 同一 user 可在不同 course 擁有不同 staff role，亦可能在另一 course 被導出為 student。

### 6.2 Session baseline

- Session cookie：`HttpOnly; Secure; SameSite=Lax; Path=/`，登入後與權限升級後 rotation。
- 一般 student／teacher absolute 12 小時、idle 60 分鐘；scanner session 5 分鐘無互動自動 `LOCKED`，可在主 login session 尚有效時 re-auth／device unlock。
- 核准改分、unlock、bulk publish、template publish、token revoke 要求近 10 分鐘內 re-auth。
- Mutation 使用 synchronizer CSRF token + `Origin` allowlist；CORS 預設同源。

### 6.3 Ownership policy

學生解析 paper 的授權條件必須在單一 repository query 中完成，概念如下：

```sql
select pi.id
from qr_tokens qt
join paper_instances pi on pi.id = qt.paper_instance_id
join enrollments e on e.id = pi.enrollment_id and e.status = 'active'
join student_identities si on si.student_id = e.student_id
where qt.token_lookup_hash = any(:candidate_hashes)
  and qt.status = 'active'
  and si.user_id = :session_user_id
  and e.organization_id = :session_organization_id;
```

不得先查 token 得到 student，再在 application code 做第二次鬆散比對。已登入 student 對非 own token 一律走 `RESOURCE_NOT_FOUND`；只有已通過 ownership 的 owner 才能看到 own token 的 revoked／superseded 友善說明。

### 6.4 Staff policy

Staff request 必須同時滿足：

1. `course_members(user_id, course_id)` active。
2. action 在 role capability allowlist。
3. grader 另通過 `grader_assignments`。
4. resource 的 course/tenant 必須與 path resource 一致；不得只信 path `courseId`。
5. mutation 進入 domain gate：course lock → grade lock → threshold → expected version → write。

### 6.5 404 防枚舉契約

未知 token、其他學生 token、其他 course token、grader 未指派 token，對未授權 caller 回：

```http
HTTP/1.1 404 Not Found
Cache-Control: private, no-store
Content-Type: application/json

{"error":{"code":"RESOURCE_NOT_FOUND","message":"找不到可存取的紙本。","details":{}}}
```

response schema、body 長度類別、header 與 cache 行為一致；lookup 必須走相同 HMAC/DB code path，並以 rate limit 降低 timing oracle 風險。一般 resolve 限制為 10 次/分鐘/IP、60 次/分鐘/user；staff scan-session input 可為 120 次/分鐘/user，但仍受 session、course 與 device 約束。

---

## 7. QR、Token 與分數條碼

### 7.1 紙本 QR

正式 payload：

```text
https://<canonical-host>/p/v1/<human-token>
```

scanner client 亦接受 `PGP1:<human-token>`，但產出的紙本一律使用 canonical HTTPS URL，讓學生可用原生相機開啟。canonical host 必須 allowlist，client 不得依 QR 內容跳往其他網域。

Token：

1. CSPRNG 產生 Crockford Base32 body，排除 `O/I/L/U` 等易混淆字元。
2. body 建議 10 字元（50-bit locator space）+ 1 個 generalized Damm check digit；顯示為 `ABCDE-FGHIJ-K`。
3. Damm 必須採經 property test 驗證的 radix-32 quasigroup table，不能把 decimal Damm 直接套字元 index。
4. DB unique + 最多 5 次碰撞重試；失敗必須中止整批 transaction/job。
5. token 不是 authority；50-bit 長度是為人眼 fallback 與列印便利，安全性來自登入、ownership/RBAC、rate limit。
6. DB 不存 plaintext token；以 versioned server HMAC-SHA-256 lookup hash 保存。解析時對 active/retiring keys 計算候選 hash。
7. raw token 只存在產生 transaction 的記憶體與加密 manifest；補印建立新 token，不需從 DB 還原舊 token。

生命週期：`active -> superseded | revoked | expired`，terminal 狀態不得恢復。補印須在同一 transaction 建新 instance/token、舊 token `superseded_by`、paper version +1；人工 revoke 僅 teacher，理由必填。

### 7.2 QR 列印

- 黑底白背景、quiet zone 至少 4 modules、error correction Q。
- label QR 至少 20 mm；A4 cover 建議 25 mm；per-page 建議 22 mm。
- QR 旁印 human token、assessment code、paper version、姓名／學號與 stack code；個資不進 payload。
- 每批輸出必須有 manifest checksum、template version、source hash、print order、paper/token ids。
- 上線前以實際印表機、影印件、摺痕、低光、斜角做 physical QA。

### 7.3 A4 分數條碼表

一維條碼採 Code 128；對 10 分制預設印 `0..10`，若老師只需要 `1..10` 可隱藏 0，但另保留「缺交」「缺考」「取消目前目標」三個 operational barcode。

條碼 payload 不直接放 `score=10`，而是：

```text
PGS1:<opaque-score-token>
```

`score_token` 使用至少 96-bit CSPRNG，HMAC-at-rest，指向 immutable `score_sheet_version + score_value/status`。server 必須驗證：

- scan session 的 grading scheme version 與 score sheet 相容。
- score 在 allowed values／step 內，且不超過 assessment max score。
- score sheet 未 revoked、未過期。
- `missing/absent` 產生 `score=NULL + status`，不得暗中寫 0。

紙面以大字印分數、Code 128、人眼短標籤、sheet version 與 max score；條碼間距需避免掃描槍同時讀到鄰碼。score sheet token 不是改分權限，未登入或無 active scan session 時不得產生 grade。

---

## 8. 掃描槍兩階段狀態機

### 8.1 Server-authoritative states

```text
CREATED
  -> AWAITING_PAPER
  -> AWAITING_SCORE
  -> SUBMITTING
  -> AWAITING_PAPER (success / pending approval)

Any active state -> LOCKED (5-minute idle / session revoked)
Any active state -> CLOSED (user close / course lock / assessment switch)
AWAITING_SCORE -> AWAITING_PAPER (target timeout / cancel)
SUBMITTING -> CONFLICT -> AWAITING_SCORE or AWAITING_PAPER
```

前端可 mirror state，但每個 event 必須攜帶 `scan_session_id + expected_session_revision + event_id`，server 驗證後 bump revision。client 不得自行把 `currentPaper` 當最終事實。

### 8.2 Transition table

| Current | Input | Guard | Action | Next |
|---|---|---|---|---|
| AWAITING_PAPER | paper token | active + same assessment + staff auth | resolve target、記 scan input、開始 30s TTL | AWAITING_SCORE |
| AWAITING_PAPER | score token | none | reject `PAPER_REQUIRED`、錯誤音 | AWAITING_PAPER |
| AWAITING_SCORE | score token | scheme compatible + target not expired | grade transaction | AWAITING_PAPER |
| AWAITING_SCORE | paper token | valid new paper | 記 `target_replaced`、清舊 target、載入新 target | AWAITING_SCORE |
| AWAITING_SCORE | cancel barcode | valid | 記 cancel、清 target | AWAITING_PAPER |
| AWAITING_SCORE | timeout | clock | 記 target timeout、清 target | AWAITING_PAPER |
| SUBMITTING | duplicate event id | same request hash | replay cached response | unchanged/result |
| any | stale revision | none | 409 `SCAN_SESSION_CONFLICT` + current state | server state |
| any | idle/session/course locked | none | 清 target、停接收 | LOCKED/CLOSED |

### 8.3 Keyboard-wedge capture

- 只在 scanner page 的專用 capture layer 接收；一般表單輸入不得被劫持。
- 以 Enter suffix 結束；可設定 scanner prefix。inter-character timing 僅作 UX heuristic，不作安全判斷。
- 解析前依 `PGP1/https canonical / PGS1` prefix 分流；無 prefix 的人工輸入只能走明確 manual dialog。
- 每次接受、拒絕、衝突使用可區分的聲音＋文字＋圖示；不得只靠顏色或聲音。
- tab hidden、device sleep、route change 時立即清 target；camera tracks 必須 stop。

### 8.4 Offline policy

Pilot 第一階段為 online-confirm-before-next：未收到 server confirmation 不顯示成功。離線 queue 只在 Phase 2 啟用，且必須：

1. payload 僅含 opaque ids/token、score token、event id、expected version，不含姓名。
2. IndexedDB payload 以 session-derived ephemeral key 加密；登出、idle lock 清除 key。
3. 恢復網路後先 re-auth，再依原 event id sync；409 不得自動覆蓋。
4. UI 永遠區分 `queued` 與 `committed`；關頁前明示未同步數量。

---

## 9. 教師預警與資料品質警示

### 9.1 原則

- 預警必須可解釋、可版本化、可重算，不使用系所、性別、族群等受保護或與教學無直接關係資料。
- academic risk 與 data-integrity/workflow alert 分開；學生回報 mismatch 不得被解讀為「較可能不及格」。
- 預警是老師決策支援，不是自動懲罰、評分或通知引擎。

### 9.2 有效成績輸入

對每位學生、每個 active category：

1. 先依 makeup `replace|max|latest` 決定有效成績。
2. leave bypass 與 `status=excused/void` 從該學生的 category item denominator 排除。
3. `missing/absent` 以 0 計算，`normal/late` 以 `score/max_score*100`。
4. category 內依 `assessment.weight` 正規化；category 間依 `course_category_weights` 正規化。這只用來拆解 planned contribution，不改變正式 `with_total` 語意。

令每個 assessment 的學生專屬最終貢獻權重為 `w_i`，且所有有效 planned item 的 `Σw_i=1`：

```text
progress        = Σ w_i, where assessment is due or published
earned_points   = Σ (w_i × percent_i), over due/published assessments
observed_avg    = earned_points / progress, when progress > 0
projected_final = earned_points + (1 - progress) × observed_avg
best_case_final = earned_points + (1 - progress) × 100
```

證據不足時（預設 `progress < 0.20` 或有效 assessment 少於 3）不產生 high/critical，除非 `best_case_final < pass_mark`；實作上將非 best-case 路徑的 band clamp 在 `watch`，並顯示 `INSUFFICIENT_EVIDENCE`。

### 9.3 預設 academic risk score

policy 可由 template 調整，預設：

| Reason code | 條件 | Points |
|---|---|---:|
| `UNRECOVERABLE_BY_BEST_CASE` | `best_case_final < pass_mark` | 70 |
| `PROJECTED_BELOW_PASS` | `projected_final < pass_mark` | 35 |
| `PROJECTED_NEAR_PASS` | `pass_mark <= projected_final < pass_mark + 5` | 20 |
| `REPEATED_MISSING` | overdue missing/absent >= 2 且占 due items >= 20% | 20 |
| `RECENT_LOW_PERFORMANCE` | 最近 3 個有效 percent 平均 < pass_mark | 15 |
| `ATTENDANCE_RISK` | 至少 3 次課，absent ratio >= 20% | 15 |

同一 grade condition 只取 `UNRECOVERABLE`、`BELOW_PASS`、`NEAR_PASS` 中最高一項；總分 cap 100。band：`normal 0-19`、`watch 20-39`、`high 40-69`、`critical 70-100`。

每個 snapshot 保存 policy version、as-of time、輸入 assessment/grade versions、progress、projected、best case、points 與 reasons。grade、attendance、weight、makeup policy 變更時 enqueue 重算；nightly full reconciliation 防止漏事件。

### 9.4 另外顯示但不加 academic points 的 alerts

- `STUDENT_REPORTED_MISMATCH`
- `PENDING_GRADE_CHANGE`
- `GRADE_VERSION_CONFLICT`
- `UNUSUAL_TA_CHANGE_RATE`（只作人工檢視，不自動推定舞弊）
- `UNPUBLISHED_GRADED_PAPERS`
- `COLLECTED_BUT_UNGRADED`
- `MANIFEST_RECONCILIATION_MISMATCH`

老師發送預警前必須看到 reasons 與最新 snapshot 時間，選擇對象、訊息模板與 channel，並二次確認。通知 event 保存當時 snapshot id，不在重算後改寫歷史。

---

## 10. Course Template Schema 與版本治理

### 10.1 Template 邊界

Template 可以包含：course defaults、category weights、assessment blueprint、grading schemes、paper layouts、score sheets、warning policy、grade governance 開關、export profile。

Template 不得包含：學生、名冊、email、course member、paper/token、grade、attendance、audit event、source document plaintext。

### 10.2 JSON Schema v1 例

```json
{
  "$schema": "https://papergrade.example/schemas/course-template-v1.json",
  "schemaVersion": 1,
  "name": "10 分制作業課程",
  "locale": "zh-Hant-TW",
  "courseDefaults": {
    "timezone": "Asia/Taipei",
    "passMark": 60,
    "gradeLockOnSave": false,
    "gradeChangeApprovalThreshold": 2
  },
  "categories": [
    { "key": "assignment", "weight": 30 },
    { "key": "midterm", "weight": 30 },
    { "key": "final", "weight": 40 }
  ],
  "gradingSchemes": [
    {
      "key": "score-10",
      "maxScore": 10,
      "allowedScores": [0,1,2,3,4,5,6,7,8,9,10],
      "statusCodes": ["missing", "absent"],
      "barcodeSymbology": "code128"
    }
  ],
  "assessmentBlueprints": [
    {
      "key": "weekly-assignment",
      "type": "assignment",
      "titlePattern": "作業 {index}",
      "count": 10,
      "gradingSchemeKey": "score-10",
      "paperRequired": true,
      "itemWeight": 1
    }
  ],
  "paperLayouts": [
    { "key": "a4-label-10", "kind": "label_sheet", "qrMm": 24, "quietZoneModules": 4 }
  ],
  "warningPolicy": {
    "passMark": 60,
    "minimumProgress": 0.2,
    "minimumAssessments": 3,
    "nearPassMargin": 5
  }
}
```

JSON Schema 必須 `additionalProperties:false` 於安全敏感節點，所有 key 使用 stable slug，數字有上下界，weight 可總和不等於 100 但 UI 必須明示正式分母語意。

### 10.3 Versioning

- `course_template_versions` immutable；發布後 DB 阻擋 UPDATE/DELETE。
- `schema_version` 表資料結構相容性；`semantic_version` 表教學 template 版本。
- patch：文案、無語意 layout 修正；minor：新增 blueprint／optional module；major：改 weights、max score、makeup／warning／grade governance 語意。
- 每版保存 canonical JSON SHA-256、parent version、change summary、author、published timestamp。
- course 只 pin 某一 version，不追 `latest`；升級必須 teacher 主動執行。

### 10.4 Apply／upgrade

```text
Select template version
 -> validate JSON Schema + business invariants
 -> build dry-run diff
 -> detect existing-data conflicts
 -> teacher confirms exact version/checksum
 -> one transaction materializes course config
 -> save application mapping + audit + outbox
```

已有 grade 時，變更 assessment max score、category/type、score policy 或 weight 必須產 migration plan；預設只影響 `effective_at` 後資料。若老師選擇回溯重算，系統需先產 impact preview、保存 before snapshot，並要求 recent re-auth。

---

## 11. API Contracts

### 11.1 通用規則

- Base path `/api/v1`；所有 id 為 UUID，時間為 UTC RFC 3339，日期依 course timezone 解釋。
- 成功：`{"data":...,"meta":{"requestId":"..."}}`。
- 錯誤：`{"error":{"code":"...","message":"...","details":{}},"meta":{"requestId":"..."}}`。
- Mutation 必須接受 `Idempotency-Key`；grade／session mutation 另帶 `expectedVersion/revision`。
- 所有 student/grade response `no-store`；list 使用 cursor pagination。
- OpenAPI contract 由 CI 做 backward-compatibility diff。

### 11.2 Auth／me

| Method | Path | 用途 |
|---|---|---|
| GET | `/me` | 回目前 user、course roles 與 student binding 摘要 |
| POST | `/auth/logout` | revoke current session |
| POST | `/auth/reauth/complete` | 標記 recent re-auth window |

### 11.3 Student

| Method | Path | Contract |
|---|---|---|
| POST | `/student/papers/resolve` | `{token}`；只 resolve own paper |
| GET | `/student/grades` | server 由 session 導出 student；不可傳 student id |
| POST | `/student/grade-verifications` | `{paperInstanceId,gradeId,gradeVersion,result,physicalScore?,reason?}` |
| GET | `/student/grade-verifications/:id` | own only |

Own paper response：

```json
{
  "data": {
    "paper": { "id": "uuid", "version": 2, "status": "graded" },
    "course": { "displayName": "管理學" },
    "assessment": { "title": "作業 3", "date": "2026-07-16" },
    "grade": { "state": "published", "id": "uuid", "version": 4, "score": 8, "maxScore": 10, "status": "normal", "publishedAt": "..." },
    "verification": { "state": "not_submitted" }
  }
}
```

### 11.4 Scan session／grade

| Method | Path | 用途 |
|---|---|---|
| POST | `/scan-sessions` | 建立並綁 course、assessment、grading scheme |
| GET | `/scan-sessions/:id` | 取得 server state/revision |
| POST | `/scan-sessions/:id/events` | 接收 paper／score／cancel input |
| POST | `/scan-sessions/:id/lock` | 主動清 target、鎖 scanner |
| DELETE | `/scan-sessions/:id` | 關閉 session |
| PUT | `/courses/:courseId/grades/:gradeId` | staff 表單直接修改；帶 expectedVersion + reason |
| POST | `/courses/:courseId/grade-change-requests` | 明確建立申請 |

Paper event：

```json
{
  "eventId": "uuid",
  "expectedSessionRevision": 7,
  "kind": "paper_token",
  "rawValue": "PGP1:ABCDE-FGHIJ-K"
}
```

Score event 成功可能回：

```json
{
  "data": {
    "session": { "state": "AWAITING_PAPER", "revision": 9 },
    "result": { "kind": "grade_committed", "gradeId": "uuid", "gradeVersion": 3 }
  }
}
```

若 T1/T2 觸發則 `result.kind="change_request_created"`，grade 不變。

### 11.5 Teacher

| Method | Path | 用途 |
|---|---|---|
| GET | `/courses/:courseId/dashboard` | 成績、完成度、workflow summary |
| GET | `/courses/:courseId/warnings` | academic snapshots + separate alerts |
| POST | `/courses/:courseId/warnings/recompute` | enqueue，非同步且冪等 |
| POST | `/courses/:courseId/warning-notifications` | teacher-reviewed send |
| POST | `/courses/:courseId/assessments/:id/publish` | 公布成績；body 含 preview checksum |
| POST | `/grade-change-requests/:id/approve` | expected grade/request version + review note |
| POST | `/grade-change-requests/:id/reject` | review note |
| POST | `/courses/:courseId/lock` | recent re-auth |
| POST | `/courses/:courseId/unlock` | recent re-auth + reason |

### 11.6 Template／paper jobs

| Method | Path | 用途 |
|---|---|---|
| POST | `/templates` | 建 draft |
| POST | `/templates/:id/versions` | 建新 immutable candidate |
| POST | `/template-versions/:id/publish` | validate + recent re-auth |
| POST | `/courses/:courseId/template-diffs` | dry-run |
| POST | `/courses/:courseId/template-applications` | apply exact checksum |
| POST | `/assessments/:id/paper-sets` | 建 generation job |
| GET | `/jobs/:id` | job status／artifact |
| POST | `/paper-sets/:id/reprint` | supersede old token set |

### 11.7 Error codes

| Code | HTTP | 說明 |
|---|---:|---|
| `UNAUTHENTICATED` | 401 | 無有效 session |
| `RESOURCE_NOT_FOUND` | 404 | 不存在或 caller 不可知 |
| `FORBIDDEN` | 403 | 已知 course member 但 capability 不足 |
| `TOKEN_REVOKED` / `TOKEN_SUPERSEDED` | 410 | 只對已授權 owner/staff |
| `VALIDATION_FAILED` | 422 | schema／score／Damm 失敗 |
| `VERSION_CONFLICT` | 409 | grade version 漂移 |
| `SCAN_SESSION_CONFLICT` | 409 | session revision/state 漂移 |
| `IDEMPOTENCY_KEY_REUSED` | 409 | 同 key 不同 request hash |
| `PENDING_REQUEST_EXISTS` | 409 | partial unique gate |
| `COURSE_LOCKED` / `GRADE_LOCKED` | 423 | policy lock |
| `RATE_LIMITED` | 429 | rate limit；不洩漏 token 存在性 |

---

## 12. Database Schema 差異與必要約束

### 12.1 Identity／tenant

新增：

```text
organizations(id, name, created_at)
auth_identities(id, user_id, issuer, subject, email_snapshot, created_at)
student_identities(id, organization_id, student_id, user_id, method, verified_by, verified_at, revoked_at)
```

- `users.role` 移除；role 全部由 relation 導出。
- `courses/students/templates` 加 `organization_id`。
- `students.student_no` 從全域 unique 改 `(organization_id, student_no)` unique。
- `course_members.role` enum 為 teacher/assistant/grader/viewer；學生由 identity+enrollment 導出。
- RLS／repository query 永遠帶 organization predicate。

### 12.2 Course／assessment

現有 target schema 保留並補：

- `courses.pass_mark numeric default 60`、`warning_policy_version_id`。
- `assessments.grading_scheme_version_id`。
- `assessments.results_state draft|published`、`results_published_at/by`、`publication_version`。
- primary exam partial unique 與 makeup same-course/same-type constraint 由 deferred trigger/service 雙重驗證。
- category weights 增 `effective_at` 與 immutable history，不只覆寫 current row；匯出與 risk snapshot 需 pin version。

### 12.3 Student verification

```text
grade_verifications(
  id, organization_id, grade_id, grade_version, paper_instance_id,
  student_id, result match|mismatch, physical_score, reason,
  status open|resolved|stale, resolved_by, resolution, created_at
)
```

- unique `(grade_id, grade_version, student_id)` active submission。
- 建立時以 session ownership 寫 student_id，不接受 client 自填。

### 12.4 Paper／token

- `qr_tokens` 改明確 nullable FK：`paper_instance_id` XOR `paper_page_id`，以 CHECK 保證恰一。
- 欄位：`token_lookup_hash bytea unique`、`key_version`、`token_last4`、status、expires、revoked/superseded metadata。
- 移除 `payload` plaintext 與 paper table 重複 token 欄位。
- `paper_instances` 增 `version_no` unique `(assessment_id,enrollment_id,version_no)`；只有一個 active version 的 partial unique。
- `paper_sets`／source document 保存 template/source checksum、preview approval；DB CHECK 要求 overlay job 在 approved 前不可進 `ready_to_print`。

### 12.5 Score sheet／scan session

```text
grading_scheme_versions(id, organization_id, schema_json, checksum, immutable_at)
score_sheet_versions(id, grading_scheme_version_id, version, status, created_by)
score_tokens(id, score_sheet_version_id, lookup_hash, key_version, value, grade_status, status)
scan_sessions(id, user_id, course_id, assessment_id, grading_scheme_version_id,
              state, revision, target_paper_instance_id, target_grade_version,
              target_expires_at, last_activity_at, closed_at)
scan_inputs(id, scan_session_id, event_id, kind, token_fingerprint,
            state_before, state_after, result_code, created_at)
```

- `scan_inputs(scan_session_id,event_id)` unique。
- target 與 assessment 必須同 course；score token scheme 必須相容。

### 12.6 Grade governance

保留既有 `grades.version/locked`、`grade_events`、`grade_change_requests`，並調整：

- grade unique `(assessment_id,enrollment_id)`。
- update 使用 `WHERE id=? AND version=?`，rowcount 0 即 409。
- `grade_events` append-only，保存 old/new、reason、actor、source、request id、`source_scan_input_id`；移除與 scan_events 雙向 FK。
- 既有成績 update reason 非空；DB trigger 阻擋 grade_event UPDATE/DELETE。
- T1/T2 pending partial unique，approve 檢查 request version 與 grade version。

### 12.7 Template／warning／reliability

```text
course_templates(id, organization_id, owner_user_id, name, visibility, archived_at)
course_template_versions(id, template_id, semantic_version, schema_version,
                         config_json, checksum, parent_version_id, status, published_at)
course_template_applications(id, course_id, template_version_id, checksum,
                             mapping_json, applied_by, applied_at)
warning_policy_versions(id, course_id, config_json, checksum, effective_at)
student_risk_snapshots(id, course_id, enrollment_id, policy_version_id,
                       as_of, input_version_hash, score, band, reasons_json, metrics_json)
student_alerts(id, course_id, enrollment_id, kind, source_id, status, created_at)
idempotency_records(id, actor_id, scope, key, request_hash, status_code,
                    response_json, expires_at)
audit_events(id, organization_id, actor_id, action, resource_type, resource_id,
             before_json, after_json, reason, request_id, prev_hash, event_hash, created_at)
outbox_events(id, aggregate_type, aggregate_id, event_type, payload_json, published_at)
```

- template published version、risk snapshot、grade event、audit event 均 immutable。
- idempotency unique `(actor_id,scope,key)`。
- audit event 以 hash chain 提供 tamper evidence；DB role 禁止 application UPDATE/DELETE。
- domain mutation 與 outbox insert 同一 transaction。

---

## 13. Audit、Idempotency 與 Concurrency

### 13.1 Grade transaction

```text
BEGIN
  validate session + course membership
  SELECT policy/course/grade FOR UPDATE as needed
  apply course lock -> grade lock -> threshold -> expected version
  insert/update grade with version bump OR insert change request
  insert grade_event
  insert/update scan_input result
  insert audit_event
  insert idempotency response
  insert outbox event
COMMIT
```

任一 audit/outbox/idempotency 寫入失敗，grade mutation 必須 rollback。不得先回 200 再以 best-effort 補 audit。

### 13.2 Idempotency semantics

- key 由 client 產 UUID v4；server 以 canonical body + method + resource 算 request hash。
- 同 key／同 hash：回原 status/body，header 加 `Idempotent-Replay:true`。
- 同 key／不同 hash：409，絕不覆寫原紀錄。
- scanner event 至少保存一學期；一般 POST 預設 24 小時，可依資料保存政策調整。

### 13.3 Concurrency

- Grade optimistic lock 是主要控制；只有短交易使用 row lock，禁止跨 PDF/job 持鎖。
- Scanner session 以 `revision` CAS 更新。
- Template apply 鎖 course configuration version，dry-run 回 `baseConfigVersion`；apply 時不同即 409 重新 diff。
- Publish 使用 preview checksum + assessment publication version，避免老師確認後資料已變。
- Queue job unique key 例如 `warning:<course>:<inputVersionHash>`、`paper-set:<id>:<version>`。

### 13.4 Audit privacy

Audit 保存足以問責的 id 與 before/after，不複製不必要 PII。raw QR／score token、OIDC token、cookie、完整 device fingerprint、學生輸入的敏感長文不得進 audit/log。管理者查 audit 亦受 course scope 與 reason-based access。

---

## 14. 部署、營運與可觀測性

### 14.1 環境與部署

- `dev/staging/prod` 使用不同 IdP client、DB、bucket、HMAC keys；production data 不得複製到 dev。
- production 只開 HTTPS，HSTS preload 評估後啟用；TLS 1.2+。
- DB private network、PITR、每日 encrypted backup；每季做 restore drill。
- object bucket private、SSE、lifecycle；manifest／paper artifact 依校方政策刪除。
- PDF worker rootless sandbox、read-only filesystem、無 outbound network、CPU/memory/time/page/file limits。
- migration 採 expand/contract；deploy 前備份，migration job 單例，失敗自動停止 rollout。
- secrets 由 secret manager 注入，HMAC key version 可輪替；不得進 repo/env dump。

### 14.2 Web 安全 headers

- CSP default-src self；script nonce/hash；`object-src 'none'`；`frame-ancestors 'none'`（需要校內 iframe 時另立 allowlist）。
- `Referrer-Policy: no-referrer` 於 `/p/*`，全站至少 strict-origin-when-cross-origin。
- `X-Content-Type-Options:nosniff`、Permissions-Policy 只在 scanner route 開 camera。
- 敏感頁 `Cache-Control:no-store`；service worker 不 cache grade/student response。

### 14.3 SLO／metrics

| SLI | Pilot 目標 |
|---|---|
| authenticated paper resolve availability | 99.9% teaching hours |
| paper resolve latency | p95 < 500 ms server；decode-to-view p95 < 2 s |
| grade commit latency | p95 < 800 ms |
| grade commit durability | 100% committed grade 有 grade_event + audit_event |
| warning freshness | grade/attendance change 後 5 分鐘內；nightly reconcile |
| paper job | 53 人 label set p95 < 60 秒 |

必要 metrics：resolve success/not-found/revoked/429（不帶 raw token）、scan state errors、grade commits、change requests、version conflicts、idempotent replays、job lag/failure、warning snapshot age、OIDC failures、DB pool saturation、object storage errors。

### 14.4 Logs／traces／alerts

- structured fields：timestamp、level、request_id、trace_id、actor pseudonymous id、course id、action、result、latency。
- token 只記 `HMAC(log-key, token)` 前 12 字元 fingerprint；姓名、學號、score 預設不進 application log。
- Alert：grade transaction audit mismatch >0、5xx >2%/5m、DB unavailable、queue lag >5m、大量 404/429、backup/PITR 失敗、HMAC key expiry、warning reconcile mismatch。
- `/health/live` 不碰 dependency；`/health/ready` 檢查 DB/queue 最小能力且不回 secrets。

---

## 15. 測試策略與必要案例

### 15.1 Unit／property tests

- `with_total`：權重 70/120、缺類別、全 None、weight 0。
- leave bypass：先分後請假、先請假後分、absent/late、lesson_date NULL。
- makeup 三 policy、多次 makeup、missing/absent、effective raw `<60`。
- Damm radix-32：所有單字元錯誤、所有相鄰換位（不同字元）必擋；fuzz malformed input。
- token CSPRNG uniqueness/collision retry；HMAC active/retiring key resolve。
- warning worked examples：證據不足、projected、best-case critical、excused denominator。
- template schema、semantic diff、immutable version、breaking upgrade detection。
- state machine 對每個 state/input 組合做 model-based tests。

### 15.2 Authorization／security tests

建立 student A/B、TA A/B、grader、teacher fixture，逐 endpoint 跑矩陣：

1. student A own token 200；B token／unknown token／other course token 同一 404。
2. unpublished score 不洩漏存在性、分數或 ETag 差異。
3. grader 未指派與 token 不存在同 404。
4. forged student/enrollment/course id 無效，server 由 session 導出。
5. CSRF、wrong Origin、expired session、revoked identity、tenant crossing 全部拒絕。
6. access/error/trace logs 自動掃描，確認無 raw token、cookie、姓名、學號。
7. SAST、SCA、secret scan、DAST、dependency license/SBOM gate。

### 15.3 Integration／concurrency

- 兩 TA 同 expected version：恰一筆成功、一筆 409，grade_event 恰一。
- 同 Idempotency-Key 10 次並行：單一 mutation；不同 body 重用回 409。
- T1/T2 gate 與 approve 時 version drift。
- grade write 任一 audit/outbox insert 故障時整筆 rollback。
- scan target timeout／replacement／stale revision／score-first。
- template apply 中途 constraint error：course 無半成品。
- publication preview checksum 漂移阻擋。

### 15.4 E2E／實體硬體

- Student：掃 own QR→OIDC→回原頁→published grade→match/mismatch。
- TA：USB scanner 連掃 paper+1..10 score，至少 100 筆無錯配；camera 路徑 10 筆。
- iOS Safari、Android Chrome、desktop Chrome/Safari；相機 stop、tab hidden、permission denied。
- 至少兩款 Code 128 scanner，測 prefix/suffix、中文輸入法開啟、快速連掃、拔插。
- QR 18/20/22/25mm test page、雷射/噴墨/影印、低光/斜角/折痕。
- overlay 加密、混合尺寸、rotation、滿版、超大／惡意 PDF，未 preview 不可 ready。
- WCAG 2.2 AA keyboard/screen-reader，scanner feedback 有非聲音替代。

### 15.5 Migration／reconciliation

- 舊 53 人、10 groups、9 assignments、3 exams、450/149 scores count validation。
- 任選至少 5 人比對類別平均、總成績、raw red、leave bypass 與 export。
- migration rerun 無重複；source id mapping 可追。
- manifest ↔ paper instances ↔ grades reconciliation；備份還原演練能找出故意刪除的 event/artifact。

---

## 16. 分期實作與驗收 Gate

### Phase 0：骨架與不可變規則

產出：monorepo、PostgreSQL migrations、contracts、domain golden tests、CI security gates。

Gate：舊公式／bypass／makeup／T1/T2 測試全綠；OpenAPI 與 migration 可從空 DB 重建。

### Phase 1：Auth、tenant、學生 ownership

產出：OIDC、sessions、identity binding、course RBAC、student own-grade API、404 normalization。

Gate：authorization matrix、IDOR／CSRF／tenant tests 全綠；未公布成績不洩漏；無 public roster。

### Phase 2：Course、assessment、template 與 migration

產出：課程管理、immutable template、dry-run/apply、舊 SQLite migration、validation report。

Gate：53 人資料與抽樣分數一致；template 中途失敗可完整 rollback；breaking update 必須阻擋或明確核准。

### Phase 3：Paper、QR 與學生完整流程

產出：paper jobs、label/cover/overlay preview gate、token lifecycle、student verification。

Gate：實體列印掃描通過；他人 token 同 404；補印舊 token superseded；manifest reconciliation 通過。

### Phase 4：TA 掃描槍與成績治理

產出：server scan state machine、Code 128 score sheet、grade events、idempotency、optimistic lock、T1/T2 UI。

Gate：100 筆硬體連掃零錯配；並行／retry 測試無重複或 silent overwrite；audit 原子性 100%。

### Phase 5：教師 dashboard、預警與公布

產出：risk snapshot、separate alerts、publish、change-request review、notification preview。

Gate：worked examples 可重現；每個 warning 有 reasons/input versions；未經 teacher confirm 不會寄送。

### Phase 6：Hardening 與 pilot

產出：load/security/accessibility tests、backup restore、runbook、SLO dashboard、incident drill、實際課程 dry run。

Gate：所有 P0/P1 case、physical drill、restore/reconciliation、權限稽核通過；才可讓真實學生成績上線。

---

## 17. 完成定義與需求追蹤

整套 Web Application 完成，不是「頁面存在」，而是以下證據同時成立：

| 原始需求 | 完成證據 |
|---|---|
| 學生掃 own QR 查分 | OIDC E2E + ownership/404 tests + published-grade contract |
| 學生只能看自己 | IDOR/tenant negative suite、RLS/repository policy、log redaction report |
| 助教兩階段快速登分 | 兩款 scanner 100 筆 dry run、state model tests、latency metrics |
| 改分安全 | T1/T2/optimistic/idempotency concurrency suite + append-only events |
| 老師預警 | versioned worked examples、explainability UI、manual-send gate |
| 模組化 template | JSON Schema、immutable version、dry-run/apply/upgrade rollback tests |
| 補考語意 | D2 schema constraints + replace/max/latest tests + UI provenance |
| 可營運 | HTTPS、backup restore、SLO/alerts、incident/runbook、privacy retention policy |

### 17.1 最關鍵五項實作風險

1. **學生 identity 綁錯或 ownership query 漏條件**：這是最嚴重的個資外洩路徑；必須先於任何學生頁完成矩陣與 IDOR 測試。
2. **掃描 state、重送與併發造成「分數寫到錯學生」**：必須以 server state/revision、target TTL、idempotency 與硬體長時間 dry run共同證明。
3. **舊成績語意遷移回退**：with_total 分母、leave bypass、補考、raw 紅字與 missing/absent 的任何微小差異都會改變學期成績。
4. **紙本與 token 生命週期失配**：補印、作廢、manifest、實體紙張若未原子對應，舊卷可能繼續登分或學生查到錯版本。
5. **Template／預警版本更新造成追溯性與公平性問題**：不得自動跟 latest 或用黑盒分數；每次套用、重算、通知都需 pin version、顯示 diff/reasons 並由老師確認。

---

## 18. 實作前仍需由產品／校方確認的營運參數

這些不是架構不確定性，但 production 前必須填值並成為設定／政策文件：

1. 校方 OIDC provider 與學生 identity binding 的正式權威來源。
2. grade 公布粒度（逐 assessment／逐 paper／整批）與撤回政策。
3. scan/audit/manifest/PDF 的保存期限、學生資料刪除與申訴調閱流程。
4. 預警通知文字、收件人、人工覆核責任與校方輔導流程。
5. Pilot 支援的 scanner 型號、瀏覽器、印表機與弱網／離線需求。

上述值尚未確認時可用本文預設實作 staging，但不得以 demo 預設直接宣稱 production ready。
