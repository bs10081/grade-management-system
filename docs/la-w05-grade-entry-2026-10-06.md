# 線性代數第 5 週學習單：真實登分操作手冊（2026-10-06）

## 0. 這一路是什麼，為什麼不是 3100 那套

已收回的紙本學習單上印的是 **7 字元 token**（例 `9R9JDGW`，人眼碼 `9R9-JDG-W`）。
它只被 `papergrade-demo` 那套演算法認得：

| | `papergrade-demo` / `scripts/papergrade_tokens.py` | `papergrade-web` |
|---|---|---|
| 字元集 | 31 符號（無 `L`） | 32 符號（含 `L`） |
| token 長度 | 6 body + 1 check = **7** | 10 body + 1 check = **11** |
| 檢查碼 | 位置加權 `sum(idx*(i+1)) % 31` | 廣義 Damm quasigroup over GF(2^5) |

實測：把紙本 token 送進 web 端 `assertValidToken` → **全數拒絕**
（`9R9JDGW` → REJECTED，web 期望的檢查碼是 `9R9JDGE`）。
所以**已印好的紙本只能走 `papergrade-demo` 掃描器**，3100 那套（測試環境、假資料）吃不了。

## 1. 備份（已完成）

```
data/grades-backup-20261006010102.db   339,968 bytes  pragma integrity_check = ok
91 生 / 101 選課 / 574 成績 / 289 audit  ← 與 data/grades.db 逐項相符
```

任何一步出錯就回滾：

```bash
cp data/grades-backup-20261006010102.db data/grades.db
```

## 2. 資料配置現況（已核對，可直接用）

|項目|值|
|---|---|
|班級|`classes.id=2` 線性代數（2026, semester 1），`is_locked=0`|
|選課|48 人|
|session 檔|`papergrade-demo/papergrade-session_20261005.json`|
|評量|`LA-1151-LA-W05`「第 5 週　學習單（13:30–16:20）」，代碼 `LA-W05`，滿分 **10**，上課日 **2026-10-05**，室 R457|
|紙本|48 份，token 與 `mint_token("LA-W05", 1..48)` **逐筆相符**|
|roster 對齊|48/48 學號存在且選課，**姓名零不符**，DB 無多餘學生|
|既有作業|`12` 第1週(9/7) 38 筆、`13` 第2週(9/14) 43 筆、`14` 第3週(9/21) 43 筆|
|本場|尚未入庫（匯入後會建立 `assignment_id=15`「LA-W05 第 5 週　學習單（13:30–16:20）」，category `worksheet`，`lesson_date=2026-10-05`）|

## 3. 掃描登分（手機，含相機）

**iPhone 網址（真憑證，相機可用）**

```
https://regchiens-mac-mini.taild2b75.ts.net/demo/?session=papergrade-session_20261005.json
```

`?session=` 會自動載入該場評量（locked mode：非本場 token 一律拒絕）。
載入成功畫面會顯示「已載入 … 線性代數 LA-W05 … 48 份紙本」。

前提：iPhone 的 Tailscale app 要開 **「Use Tailscale DNS servers」**，否則 Safari 解析不到 `*.ts.net`。

**沒有相機 / 不想動 DNS**：紙本右上角印了人眼碼 `ABC-DEF-G`，在「沒有相機：手動輸入 token」欄位打 `9R9-JDG-W` 即可定位（實測定位到吳佐安 110105018）。

**電腦版掃描**：`https://localhost:5174`（自簽憑證，點一次信任）或 `http://127.0.0.1:5175`（`localhost` 是 secure context，相機可用）。

服務狀態：
- `pgdemo` → `papergrade-demo/serve.py 5174`（HTTPS 自簽）
- `pgdemohttp` → `python3 -m http.server 5175 --bind 127.0.0.1`
- `tailscale serve`：`/` → `127.0.0.1:3100`（web 測試站）、`/demo` → `127.0.0.1:5175`

## 4. 登分 → 匯出 → 入庫

1. 掃 QR（或打人眼碼）→ 輸入分數 → 儲存。計數線會顯示「已登分 N／48」。
2. 全部掃完按「匯出成績 CSV」→ 檔名 `papergrade-grades.csv`，存到 Mac。
   欄位：`student_no, student_name, assessment_code, token, score, max_score, status, note, graded_at`
   `score` 空字串 = 還沒掃 → 匯入時**略過**（不會寫成 0 分）。
3. 先 dry-run 看驗證結果：

```bash
.venv/bin/python scripts/import_la_grades.py \
    --csv papergrade-grades.csv \
    --session papergrade-demo/papergrade-session_20261005.json
```

4. 數字對得上就入庫：

```bash
.venv/bin/python scripts/import_la_grades.py \
    --csv papergrade-grades.csv \
    --session papergrade-demo/papergrade-session_20261005.json --commit
```

**⚠ 成績存在「掃描那支裝置」的 localStorage**（key `papergrade:LA-1151-LA-W05:grades`）。
所以：**用哪支裝置掃，就用同一支裝置匯出 CSV**。換裝置會看到 0／48。

## 5. 匯入腳本的安全設計（已實測）

單一交易 `BEGIN IMMEDIATE`，任何驗證失敗即 `ROLLBACK`，DB 不變：
- `assessment_code` 必須等於 session 的 `LA-W05`，否則中止
- 每個 token 必須在 session 憑據內，且綁定的學號/姓名要與 CSV 一致（防張冠李戴、防竄改）
- token 檢查碼不符 → 中止
- 分數需為數字且落在 0–10
- 學號需在 `students` 且已選修線性代數
- 自我檢查：管理學選課數必須仍是 53，否則中止
- 全程寫 `audit_log`；idempotent（同一評量+學生重複匯入是 UPDATE，不會重複加分）

實測 dry-run（48 列、45 筆已登分）：
```
CSV 48 列，其中已登分 45 筆｜評量 LA-W05 滿分 10.0
建立評量 assignment_id=15「LA-W05 第 5 週　學習單（13:30–16:20）」
（dry-run：已 ROLLBACK，未寫入）
新增成績 45｜更新 0｜略過未登分 3
```

## 6. 入庫後驗收

```bash
sqlite3 data/grades.db "select id,name,max_score,lesson_date from assignments where class_id=2;"
sqlite3 data/grades.db "select count(*) from assignment_scores sc join assignments a on a.id=sc.assignment_id where a.class_id=2 and a.lesson_date='2026-10-05';"
sqlite3 data/grades.db "select count(*) from class_students where class_id=1;"   # 必須仍是 53
```

## 7. 尚未處理（要另開任務）

`papergrade-web` 要能吃真實紙本，需要三件事，都會動到 schema 與既有 token，**目前刻意未動**：
1. `Assessment` 沒有 `code` 欄位（型別、`db/migrations/*.sql` 都沒有），所以手機版匯出的 `assessment_code` 只能填 `assessment.id`（如 `assessment-hw1`），對不上 session 的 `LA-W05`。
2. `generateOpaqueToken(bodyLength = 10)` 與紙本的 6+1 不相容；要對齊得改 token 格式，已印好的紙本與已發的 token 都要重新考慮。
3. 兩邊字元集差一個 `L`。
