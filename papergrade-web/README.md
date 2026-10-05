# PaperGrade Web

PaperGrade Web 是一個可直接執行的 Next.js App Router Application，完成「學生專屬紙本 QR → 助教兩階段掃描登分 → 教師預警」的完整資料鏈。它位於獨立子目錄；既有 Python TUI 保留為 regression 與 migration ground truth，SQLite runner 只讀來源資料。

原始需求、實作位置、測試數字與 production 外部 gate 的完整追蹤見 [完成與驗證報告](../docs/implementation-completion-report-2026-07-16.md)。

## 目前可操作的功能

### 學生端

- 以 demo 學生 session 登入後，只能列出自己的 paper instances。
- 掃描／開啟 `/p/[opaque-token]` 時再次做 session 與 ownership 檢查。
- 有效但屬於其他學生的 token 與不存在 token 一律回 `404 TOKEN_NOT_FOUND`，避免枚舉。
- 可輸入考卷上手寫的實體分數，在瀏覽器本地和系統登記分數比對。
- 若不一致，學生可建立綁定當下 grade version 的 discrepancy report；此事件不會直接修改成績，老師可核對、處理並留下 audit。

### 助教端

- `/ta/scan` 提供鍵盤 wedge 模式，支援一般 USB／藍牙掃描槍的 Enter suffix。
- 第一掃：學生紙本 QR 的短 token 或完整 `/p/[token]` URL。
- 第二掃：A4 成績表的 Code128 payload（例如 `PGSCORE:8`）。
- `/ta/score-sheet` 會產生可列印的 1–10 分 A4 Code128 表。
- 已有成績不能直接覆寫，必須明確確認；API 使用 `expectedVersion` 樂觀鎖避免兩位助教靜默互蓋。
- 修改既有成績必須填寫原因；超過課程門檻或成績已鎖定時，只建立待審申請，原成績與版本保持不變。
- `Idempotency-Key` 讓相同請求安全重送而不重複建立 audit event。
- 同裝置相同掃描值 1.5 秒內會 debounce；投影隱私模式會遮蔽學生與成績資訊。
- 支援漸進式 `BarcodeDetector` 相機模式：紙本階段只接受單一 QR、成績階段只接受 Code128；不支援或未授權時保留鍵盤 wedge／手動輸入 fallback。

### 老師端

- `/teacher` 依評量權重、目前成績與缺漏數即時計算 `critical / watch / on_track`。
- `/teacher/gradebook` 管理六類 course category weights；分類內先按 assessment item weight 平均，再以實際存在分類的權重總和作總成績分母，完整保留舊版 `with_total` 語意，不強迫權重合計為 100。
- 成績簿可建立 Excel-ready UTF-8 BOM CSV；每次匯出會防試算表公式注入，並保存 SHA-256、權重版本、評量公布版本與 grade versions 的 audit snapshot。
- 每筆預警提供具體原因（例如低於 60%、尚缺幾筆成績）。
- `/teacher/templates` 可建立課程專屬評量範本，封裝類別、滿分、權重與預警線。
- 套用範本會建立 assessment，並為課程內每位學生產生新的 cryptographically random opaque token。
- `/audit` 僅老師可看，呈現 actor、action、old/new value、note 與 timestamp。
- `/teacher/papers` 支援 QR 補印與作廢；補印原子建立新版本並使舊 token `superseded`，作廢與補印都要求原因、冪等鍵與 audit。
- `/teacher/discrepancies` 集中處理學生的紙本／系統分數差異；待處理項目會進入 dashboard 的資料品質佇列。
- `/teacher/governance` 可設定儲存後鎖定、助教改分送審門檻與整門課程鎖定，並以 old/new、理由、申請人與 grade version 審核或駁回改分。
- `/teacher/academic-operations` 提供 assessment-level 公布／撤回、preview checksum、請假／曠課／遲到紀錄，以及 `replace / max / latest` 補考建立流程。
- 未公布評量對學生固定回 `grade.state=not_published`，不透露是否已登分；學生資料 API 一律使用 `private, no-store`。
- 請假 bypass 在讀取／計算時依 `lessonDate + leave` 回溯導出，absent、late 與無日期評量不會觸發；補考有效成績保留主考／補考來源與採計政策。
- Dashboard 將 discrepancy 與待核准改分放在獨立「資料品質待辦」，不會因行政核對事件提高學生的學習風險分級。

## 啟動

需求：Node.js 20.9 以上（本專案以 Node.js 22 驗證）。

```bash
cd papergrade-web
npm install
npm run dev
```

開啟 <http://localhost:3100>（`dev`/`start` 固定 `-p 3100 -H 0.0.0.0`；3000 已被本機的 new-api 容器佔走），從右上角選擇學生、助教或老師 Demo 身分。Demo session cookie 為 HttpOnly、SameSite=Strict，五分鐘後失效。

Production build：

```bash
npm run build
npm start
```

## 測試與品質檢查

```bash
npm test
npm run typecheck
npm run build
npm audit --omit=dev
```

測試涵蓋：

- opaque token 檢查碼與錯碼拒絕；
- 完整 QR URL 正規化、Code128 成績碼解析；
- 學生 ownership 與 404 防枚舉；
- student / assistant / teacher 角色權限；
- 明確覆寫確認、分數上限、optimistic version conflict；
- idempotent replay 與 key/payload mismatch；
- append-only audit 前後值；
- template 建立、版本檢查、冪等套用及每生 paper token；
- teacher-only risk dashboard 與資料品質／學習風險分流。
- 六分類兩層權重公式、缺交 0 分、請假分子／分母 bypass、互動累積分與考試原始分數低於 60 警示。
- 權重 optimistic version、course lock、冪等更新與可驗證 CSV export snapshot。
- 真實舊 SQLite 的 read-only checksum plan、53 人逐生總成績核對、PostgreSQL 約束匯入、636 個新 opaque paper tokens 與 plan tamper 拒絕。
- 課程鎖、存檔鎖、門檻送審、審核套用、版本漂移失效與解鎖 audit。
- 請假回溯 bypass、補考三種採計、未公布防洩漏、publication preview checksum 漂移阻擋。
- PostgreSQL migration、AES-GCM token-at-rest、transaction rollback、補印 lifecycle、discrepancy reconciliation 與改分治理落盤。
- OIDC flow cookie tamper／expiry、server session revoke、rate limit 與 proxy trust boundary。

## 架構

```text
app/ + components/                 UI（App Router / React）
        ↓ fetch
app/api/**/route.ts                Thin API：session、validation、error envelope
        ↓
lib/domain/*-service.ts            Ownership、授權、登分、預警、範本規則
        ↓
lib/repository/repository.ts       可替換的 repository contract
        ├─ memory.ts               本機 demo 的 process-wide seed repository
        └─ postgres-snapshot.ts    PostgreSQL SERIALIZABLE transaction adapter
```

API 錯誤固定使用：

```json
{
  "error": {
    "code": "VERSION_CONFLICT",
    "message": "成績已被其他人更新，請重新載入。",
    "details": {
      "current_score": 8,
      "current_version": 1,
      "last_actor_name": "助教明哲"
    }
  }
}
```

token 由 Node.js `crypto.randomBytes` 產生，使用排除 `0/O/1/I` 的 Base32-like 字元集，並以 radix-32 generalized Damm 檢查碼阻擋所有單字元錯誤及不同字元的相鄰換位；payload 不含姓名、學號、課程或 assessment ID。

## API 邊界

| Endpoint | 權限 | 說明 |
|---|---|---|
| `GET /api/student/papers` | student | 僅本人 papers |
| `GET /api/student/papers/[token]` | student owner | 本人成績核對 |
| `GET /api/papers/resolve?token=` | owner 或 course staff | 角色感知 resolve |
| `POST /api/grades` | assistant / teacher | 需要 `Idempotency-Key` 與 `expectedVersion` |
| `GET /api/teacher/dashboard` | teacher | 加權進度與預警 |
| `GET/PATCH /api/teacher/grade-configuration` | teacher | 六分類權重、版本條件、course lock 與 audit |
| `POST /api/teacher/exports/course-grades` | teacher | 建立具 SHA-256 稽核快照的 UTF-8 CSV |
| `GET/PATCH /api/teacher/governance` | teacher | 讀取／更新成績治理政策與課程鎖 |
| `GET /api/teacher/grade-change-requests` | teacher | 改分審核佇列 |
| `PATCH /api/teacher/grade-change-requests/[id]` | teacher | 冪等核准／駁回，核准前重查 grade version |
| `POST /api/teacher/grades/[id]/unlock` | teacher | 具版本條件與原因的個別成績解鎖 |
| `GET /api/teacher/academic-operations` | teacher | 評量公布、出席、補考操作摘要 |
| `POST /api/teacher/attendance` | teacher | 記錄 leave／absent／late，受 course lock 保護 |
| `POST /api/teacher/assessments/[id]/makeup` | teacher | 建立獨立補考 assessment 與每生紙本 |
| `GET/POST /api/teacher/assessments/[id]/publication` | teacher | checksum 預覽與冪等公布／撤回 |
| `GET/POST /api/templates` | teacher | 列表／建立範本 |
| `POST /api/templates/[id]/apply` | teacher | 版本化、冪等套用 |
| `GET /api/audit` | teacher | append-only 操作軌跡 |
| `POST /api/student/discrepancies` | student owner | 建立不直接改分的差異回報 |
| `GET/PATCH /api/teacher/discrepancies/**` | teacher | 列出與處理差異回報 |
| `POST /api/papers/[id]/reissue` | teacher | 補印新 token、舊 token superseded |
| `POST /api/papers/[id]/revoke` | teacher | 永久作廢紙本 token |

## 舊 SQLite 遷移

來源全程以 SQLite `mode=ro` 與 `PRAGMA query_only=ON` 開啟。先產生具 source SHA-256 與 canonical payload checksum 的 plan／report，再由明確 gate 執行 PostgreSQL transaction：

```bash
npm run legacy:export -- \
  --source ../data/grades.db \
  --output /secure/migration/legacy-plan.json \
  --report /secure/migration/legacy-report.json \
  --strict

npm run legacy:import -- --plan /secure/migration/legacy-plan.json

PAPERGRADE_ALLOW_LEGACY_IMPORT=1 \
npm run legacy:import -- --plan /secure/migration/legacy-plan.json --apply
```

`--apply` 另需 `DATABASE_URL` 與兩把 token keys，且必須先跑 `db:migrate`。匯入會拒絕重複 source/checksum、course ID 衝突與學號衝突；所有 row count 與每位學生總成績均通過後才 commit。完整操作與目前 53 人資料核對結果見 [遷移文件](../docs/migration-from-grade-tui.md)。

## 已知限制與下一步

- 預設 `MemoryRepository` 仍是刻意隔離的 demo adapter；設定 `PAPERGRADE_REPOSITORY=postgres` 後可使用具 migration、AES-GCM token 保護、SERIALIZABLE transaction、版本條件與 rollback integration tests 的 PostgreSQL adapter。部署方式見 [docs/postgresql-deployment.md](docs/postgresql-deployment.md)。
- Demo session switcher 只允許本機展示模式。設定 `PAPERGRADE_AUTH_MODE=oidc` 後，系統改用 Authorization Code + PKCE、state/nonce、加密 flow cookie、PostgreSQL hashed server session 與明確的 issuer/subject 身分綁定；`/api/demo/session` 會關閉。正式環境若未設定 OIDC，除非是明確隔離的展示站，否則啟動時拒絕 demo auth。
- 相機即時解碼已提供 `BarcodeDetector` progressive enhancement、多碼拒絕與 1.5 秒防重；仍需在目標 iOS／Android 裝置做權限、後鏡頭、Code128 與低光源實機矩陣，必要時加入 ZXing fallback。
- 已完成舊 TUI category-weight、教師 CSV 與真實 SQLite migration runner；仍須由資料負責人在正式 PostgreSQL 備份後核准 `--apply`。排程化異地備份、真實還原演練、離線佇列、正式資料保留政策，以及校方真實 IdP 驗收仍屬 production hardening。
- 目前 PostgreSQL adapter 為 correctness-first：寫入以全域 transaction advisory lock 串行，且每次載入完整 domain snapshot。資料量與併發提高前，須依 aggregate 拆成窄查詢／窄交易 repository。
- 預警規則目前是可解釋的 deterministic baseline；未來可將規則抽成 course policy，加入出席、趨勢與老師確認／解除預警工作流。
