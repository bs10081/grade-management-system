# 成績管理系統

單一教師使用的繁體中文終端機（Console）成績管理工具。所有操作皆透過互動式選單完成，涵蓋課堂互動加分、作業／考試成績登記、權重設定、學期結算鎖定、Excel 匯出、自動分組與稽核日誌。

---

## 簡介

本專案以 Python 標準函式庫 `sqlite3` 為資料層（無 ORM），套件名稱為 `grade_tui`，採用 src 佈局（程式碼位於 `src/grade_tui/`），透過 console script `grade-tui` 啟動。**Console 模式是目前唯一支援的執行方式**；早期的 Textual TUI（`grade_tui.app`）已完全移除。

- 套件版本：`0.1.0`
- 適用對象：單一教師（CLI 內以 `current_user_id = 1` 寫死）
- 介面語言：繁體中文

---

## 功能特色

- 課堂互動加分，支援以「週次」管理（本週加分、補登過去週次、缺席／遲到登記）
- 作業與期中／期末考成績登記，滿分可自訂（每班獨立設定）
- 成績權重設定（課堂互動／作業／期中考／期末考）
- 學期設定：開始日期、總週數（16／18）、考試滿分、Excel 匯出路徑
- 學期結算鎖定／解鎖（鎖定後擋下所有成績寫入）
- 自訂格式的多工作表 Excel 匯出（總覽／平時成績／作業／考試）
- Season AI Workflow 自動分組（依學號後三碼公式，並自動平衡組別人數）
- 班級統計：平均／中位數／標準差、及格率（≥60）、優等率（≥80）、分數分佈與前 10 名排名
- 學生搜尋支援學號／姓名子字串比對，找不到時自動以 rapidfuzz 模糊比對姓名（相似度 `>= 60`，最多顯示前 5 筆候選）
- 稽核日誌：每筆寫入操作皆記錄，可查詢與篩選
- 多班級切換，啟動時自動沿用上次選取的班級

---

## 系統需求

- Python `>= 3.10`
- 執行期相依套件：
  - `openpyxl >= 3.1.0`
  - `rich >= 13.0.0`
  - `rapidfuzz >= 3.0.0`
- 開發相依套件（`[dev]` extra）：`pytest`、`pytest-cov`、`pytest-asyncio`、`black`、`ruff`

> 本機 PATH 上可能只有 `python3`（無 `python`）。下方所有指令一律使用 `python3`；只要先啟用 `.venv`（`source .venv/bin/activate`），`python` 也會指向虛擬環境內的直譯器。請務必在已啟用 `.venv`、且已安裝相依套件的環境下執行，否則會出現 `command not found` 或 `ModuleNotFoundError`。

---

## 安裝

建議使用 [uv](https://github.com/astral-sh/uv) 建立虛擬環境並以可編輯模式安裝。

```bash
uv venv
source .venv/bin/activate
uv pip install -e .
```

若需要開發工具（測試、格式化、Lint）：

```bash
uv pip install -e ".[dev]"
```

---

## 快速開始

> 以下指令皆需在**已啟用 `.venv`**（`source .venv/bin/activate`）的環境執行，以確保 `openpyxl` 等相依套件可用。

首次使用需匯入學生名單以建立資料庫。`scripts/import_students.py` 會初始化資料庫並建立預設的使用者、班級與權重（該腳本自行將 `src/` 加入 `sys.path`，因此不需先安裝套件，但仍需具備相依套件的直譯器）。

```bash
# 僅初始化資料庫（不匯入學生，會印出用法提示）
python3 scripts/import_students.py

# 從 Excel 匯入學生名單
python3 scripts/import_students.py /path/to/students.xlsx
```

資料庫檔案預設位於 `data/grades.db`。

接著啟動系統：

```bash
grade-tui
```

### 匯入學生 Excel 格式

匯入器（`ExcelService.import_from_excel`）對來源檔案有固定的版面要求：

- **只讀取 active（目前作用中）工作表**。
- **資料從第 11 列開始**；第 1–10 列一律視為表頭並略過。
- 欄位固定：
  - **A 欄**（第 1 欄）：系所／班級
  - **B 欄**（第 2 欄）：學號
  - **C 欄**（第 3 欄）：姓名
- **學號必須恰為 9 位數字**（`len == 9` 且全為數字）；不符者該列會被**靜默略過並計為失敗**。
- 僅接受副檔名為 `.xlsx` 的檔案，且檔案大小須 `<= 50 MB`。

> **重複匯入是安全的**：既有學號（以 `get_student_by_student_id` 比對）會被沿用，若尚未加入該班級則補上連結，不會建立重複學生（對重複的班級連結會攔截 `sqlite3.IntegrityError`）。學生另有可選的 `email` 欄位，可被儲存，但 Console 介面並不使用它。

---

## 啟動方式

以下皆為支援的啟動方式。**`python -m` 兩種變體必須先啟用 `.venv`（`source .venv/bin/activate`）並安裝相依套件**，否則 stock shell 沒有 `python`、且會缺少 `rapidfuzz` 等套件而失敗；`grade-tui` console script 與 `./run.sh` 則無此限制。

```bash
# 1. console script（安裝後）
grade-tui

# 2. 以模組執行（需先 source .venv/bin/activate）
python -m grade_tui.console

# 3. 一鍵啟動腳本（自動啟用 .venv，必要時初始化 DB）
./run.sh
```

若 `grade-tui` 未在 PATH 上（例如直接從原始碼樹執行），可使用（同樣需先啟用 `.venv`）：

```bash
PYTHONPATH=src python -m grade_tui.console
```

> 注意：`run.sh` 會先 `source .venv/bin/activate`，若 `data/grades.db` 不存在則執行 `python scripts/import_students.py` 初始化，之後優先呼叫 `grade-tui`，找不到時改用 `PYTHONPATH=src python -m grade_tui.console`。

**已不支援**：`python -m grade_tui.app` 及任何舊版 Textual TUI 的啟動方式（`app.py` 已從專案中移除）。

---

## 主選單功能

啟動後會顯示目前班級與主選單。主選單項目如下：

| 選項 | 標籤 | 說明 |
| --- | --- | --- |
| `1` | 課堂互動加分 | 依週次登記課堂互動加分；可選本週加分、補登過去週次，或進入缺席／遲到登記。預設加分 +1。 |
| `2` | 作業成績登記 | 選擇或建立作業（可設滿分、權重、截止日、說明），逐一登記學生分數。 |
| `3` | 期中考成績 | 建立期中考（可設滿分／日期）並登記成績；每班每種考試僅允許一筆。 |
| `4` | 期末考成績 | 建立期末考並登記成績，邏輯同期中考。 |
| `5` | 查詢學生成績 | 輸入學號查詢單一學生的課堂互動、作業平均、期中考與期末考成績。 |
| `6` | 設定權重 | 設定課堂互動／作業／期中考／期末考四項權重；總和不為 100% 時會警告但不強制。 |
| `7` | 同步成績到 Excel | 以自訂格式匯出多工作表 Excel（總覽／平時成績／作業／考試）。 |
| `8` | 查看加分記錄（按週） | 依週次檢視課堂互動加分明細與小計。 |
| `9` | 學期設定 | 設定學期開始日期、總週數、考試滿分、Excel 匯出路徑，並可結算鎖定／解鎖學期。 |
| `10` | Season AI Workflow 分組 | 自動分組、檢視分組、匯出分組到 Excel、清除分組。 |
| `11` | 班級統計 | 依加權學期總分顯示全班的平均／中位數／標準差、最高／最低分、及格率（≥60）、優等率（≥80）、分數分佈與前 10 名排名。 |
| `12` | 稽核日誌查詢 | 查看最近 50 筆稽核紀錄，或依操作類型（INSERT／UPDATE／DELETE）篩選。 |
| `c` | 切換班級 | 切換目前操作的班級（亦可於目前班級提示列輸入 `c`）。 |
| `0` | 離開 | 結束程式。 |

> 出缺席（缺席／遲到）登記**不是**主選單的獨立項目，而是透過 `1. 課堂互動加分` 進入子選單後選擇「3. 登記缺席／遲到」。
>
> 課堂互動的子選單（本週加分／補登過去週次／登記缺席遲到）**僅在已設定學期開始日期**（可計算出當前週次）時才會出現；未設定時，項目 1 會略過子選單，直接以今日日期進行無週次的加分。
>
> 學生搜尋（加分、作業、考試、查詢等流程）採學號或姓名的子字串比對，若無精確結果則自動改用 rapidfuzz 對姓名做模糊比對（相似度 `>= 60`，最多回傳前 5 筆候選），命中多筆時會提示選擇。

### 出缺席登記行為

- 出缺席一律以**今日日期**登記（Console 內傳入 `date.today()`），**不接受未來日期**（傳入未來日期會丟出 `ValueError`）。
- 同一學生、同日、同類型（缺席或遲到）重複登記為 upsert（`UNIQUE(class_id, student_id, date, record_type)`），會**更新備註與週次而非新增重複記錄**。
- **出缺席目前僅支援登記**：已登記的缺席／遲到不會出現在 `5. 查詢學生成績`、`11. 班級統計`、`8. 加分週次檢視` 或 Excel 匯出中。服務層雖有 `get_attendance_by_week`、`get_student_attendance` 與 `delete_attendance_record`，但 Console 尚未提供檢視／統計／刪除的入口。

---

## 學期設定與結算鎖定

`9. 學期設定` 子選單：

| 選項 | 標籤 |
| --- | --- |
| `1` | 設定學期開始日期 |
| `2` | 設定總週數 (16/18) |
| `3` | 設定期中考滿分 |
| `4` | 設定期末考滿分 |
| `5` | 設定 Excel 匯出路徑 |
| `6` | 結算學期（鎖定成績） |
| `7` | 解除學期結算 |
| `0` | 返回 |

- **學期開始日期**：用於計算週次。週次 = `(目標日期 - 開始日期).days // 7 + 1`；學期尚未開始或已結束時回傳無週次。
- **總週數**：僅接受 `16` 或 `18`（資料庫層 CHECK 約束）。
- **考試滿分**：每班獨立設定（`midterm_max_score` / `final_max_score`，預設 100，需 > 0），更新時會同步該類最新一筆考試的滿分。
- **結算鎖定**：執行後所有成績寫入都會被擋下，並寫入稽核日誌（UPDATE classes，備註「學期結算鎖定」）；可再以「解除學期結算」解鎖。

---

## 成績計算方式

### 權重類別與預設值

四個權重類別：`interaction`（課堂互動）、`assignment`（作業）、`midterm`（期中考）、`final`（期末考）。

預設權重為 **10 / 30 / 30 / 30**，於建立班級時由 `initialize_default_data` 寫入（並非由 schema 自動建立）。若班級未經此流程設定權重，缺項會被視為權重 0 而從平均中剔除。

### 學期總成績計算（`StudentGradeSummary.with_total`）

- 課堂互動分數與作業平均**直接採用**，不做正規化。
- 期中／期末考的**原始分數先正規化到百分制**：`分數 / 滿分 * 100`，再套用權重。
- 各項加權後相加，最後除以「實際存在的類別權重總和」再乘以 100。因此缺少的類別**不會被懲罰**，結果為僅就現有類別計算的百分制加權平均。

> **與 Excel 匯出的細節差異**：`with_total` 只要某類別分數不為 `None` 就會納入計算（即使其權重為 0，仍會把該 0 權重加進權重總和）；而 Excel 匯出路徑 `_calculate_semester_score` 僅在「權重為真值（非 0）**且**分數存在」時才納入該類別。因此權重設為 0 的類別在 Excel 計算中會被略過，但在 `with_total` 中其 0 權重仍會被累加。一般情況兩者結果一致，僅在「權重為 0」的邊界情形不同。

### 及格線政策（評分慣例）

- **個別考試**：是否「不及格」的判斷（例如以原始分數 `< 60` 作為門檻）屬於**教師的評分慣例／人為政策**，**程式並未實作或執行此判斷**。`5. 查詢學生成績` 的單一學生檢視只會直接顯示 `分數/滿分`，**不做正規化、也不會標記或標色及格與否**。
- **學期總成績**：以前述百分制加權正規化結果判定，`>= 60` 為及格、`>= 80` 為優等；這兩個門檻用於「11. 班級統計」的及格率／優等率與分數分佈彙整。

### 各類別分數來源

- 課堂互動：`daily_interactions.score` 的單純加總。
- 作業：跨作業的加權平均 `SUM(分數 × 權重) / SUM(權重)`（作業權重預設 1.0）。

---

## Excel 匯出

`7. 同步成績到 Excel` 透過 `ExcelService.create_grade_excel` 產生一份**全新**的四工作表活頁簿：

- **總覽**：`學號 / 系級 / 姓名 / 平時總分 / 作業平均 / 期中考 / 期末考 / 學期成績`
- **平時成績**：每個互動日期動態產生一欄（格式 `月/日`），末欄為總分
- **作業**：每份作業動態產生一欄，末欄為平均
- **考試**：`學號 / 系級 / 姓名 / 期中考 / 期末考`（寫入四捨五入到 2 位的原始分數）

匯出路徑優先讀取設定 `excel_export_path`（可於 `9. 學期設定 > 5. 設定 Excel 匯出路徑` 設定，支援 `~` 家目錄）；未設定時預設為目前工作目錄下的 `grades_export.xlsx`。僅接受 `.xlsx` / `.xls`。

多工作表匯出的細節說明見 [`EXCEL_MULTI_SHEET_README.md`](EXCEL_MULTI_SHEET_README.md)。

> 另保留舊版單工作表的 `ExcelService.export_to_excel`，用於把成績回填到既有範本（固定欄位 V/W/X/Y），與上述多工作表匯出不同。

---

## 分組（Season AI Workflow）

`10. Season AI Workflow 分組` 依下列公式為每位學生指定基礎組別（0–9）：

```
組別 = (學號後三碼 ÷ 2) mod 10
```

分組後會自動平衡組別人數，使最大組與最小組人數差不超過 1（一般班級規模約為每組 5–6 人）；被移動以平衡人數的學生會被標記為手動調整（`is_adjusted`）。班級無學生時會丟出 `ValueError('班級中沒有學生')`。

分組可於子選單中執行自動分組、查看結果、匯出到 Excel（`分組名單` 工作表，欄位為 組別／學號／姓名／系所／備註，手動調整者以黃色標示），或清除分組。

---

## 資料庫與遷移

- **引擎**：Python 標準函式庫 `sqlite3`（無 ORM），由 `DatabaseConnection`（`src/grade_tui/database/connection.py`）封裝為行程內單例，透過 `get_db()` / `close_db()` 存取。
- **路徑**：預設 `data/grades.db`（相對 `connection.py` 往上四層解析至專案根目錄）。支援 `:memory:` 供測試使用。
- **連線設定**：`isolation_level=None`（autocommit）、`check_same_thread=False`、每次連線啟用 `PRAGMA foreign_keys = ON`、`row_factory = sqlite3.Row`。多語句的原子性由 `transaction()` context manager 以明確的 `BEGIN/COMMIT/ROLLBACK` 控制。

### Schema 初始化與遷移

初始化分兩階段：

1. **基準 schema**：`src/grade_tui/database/schema.sql` 由 `executescript()` 一次套用，涵蓋大多數資料表與欄位。
2. **追蹤遷移**：以 Python 撰寫的遷移處理器，僅重播尚未記錄於 `schema_migrations` 表的版本，每個遷移在獨立交易中套用並以版本字串記錄。

> 由於遷移總是在基準 schema 之後執行，部分欄位（特別是學期鎖定的 `is_locked` / `locked_at` / `locked_by`）**並不在 `schema.sql` 中定義，而是由追蹤遷移 `004` 補上**——即使是全新資料庫，也是經由遷移步驟才取得完整的最新結構。

目前四個追蹤遷移（皆具冪等的欄位／表存在性檢查）：

| 版本 | 內容 |
| --- | --- |
| `001_add_semester_config` | 學期開始日期、總週數（16/18）、互動週次欄位與索引 |
| `002_add_groups` | `groups` 與 `group_members` 表及相關索引 |
| `003_add_exam_max_scores` | `classes.midterm_max_score` / `final_max_score`，並回填最新考試滿分 |
| `004_add_semester_lock` | `classes.is_locked` / `locked_at` / `locked_by` 學期鎖定欄位 |

> 頂層 `migrations/*.sql` 檔案僅為參考副本，**執行期不會被套用**；應用程式只透過 `connection.py` 中的 Python 處理器執行遷移。注意 `migrations/` 目錄下另有一個非追蹤的 `grades.db`（本機殘留檔，並非遷移機制的一部分），可逕行刪除。

### 主要資料表

`users`、`classes`、`students`、`class_students`、`grade_weights`、`daily_interactions`、`assignments`、`assignment_scores`、`exams`、`exam_scores`、`attendance_records`、`groups`、`group_members`、`audit_log`、`settings`、`schema_migrations`。

`settings` 以 `INSERT OR IGNORE` 預先植入四個鍵：`excel_path`、`excel_export_path`、`current_class_id`、`default_interaction_score`（預設 `1`），所有值皆以 TEXT 儲存。

> **注意**：`default_interaction_score` 目前僅為預留設定，程式並未讀取它；課堂互動的預設 +1 是寫死在 `console.py` 中，修改此設定**不會**改變預設加分值。

### 備份

磁碟上可見 `data/grades-backup-<YYYYMMDDHHMMSS>.db` 形式的備份檔，這些屬於**手動／維運快照**——`src/` 內並無產生這類 DB 備份的程式碼路徑（程式內唯一的備份功能針對 Excel 檔）。可手動備份：

```bash
cp data/grades.db "data/grades-backup-$(date +%Y%m%d%H%M%S).db"
```

常用檢視指令：

```bash
sqlite3 data/grades.db '.tables'
sqlite3 data/grades.db 'SELECT version, applied_at FROM schema_migrations;'
sqlite3 data/grades.db 'SELECT key, value, description FROM settings;'
```

---

## 稽核日誌

`AuditService.log(user_id, action, table_name, record_id, ...)` 會將每筆寫入操作記入 `audit_log` 表；`action` 必須為 `INSERT` / `UPDATE` / `DELETE`，`old_value` / `new_value` 以 JSON 序列化（`ensure_ascii=False`）。Console 層在每次成績／考試／設定異動時皆會呼叫稽核紀錄。

`12. 稽核日誌查詢` **固定顯示最近 50 筆**（依時間遞減），可依操作類型（INSERT／UPDATE／DELETE）篩選；其查詢以寫死的 `LIMIT 50` 取得，無可調整的上限。

> 服務層另有 `AuditService.query()` API，其本身支援可調整的 `limit`（預設 50、上限 500），但主選單第 12 項並未呼叫此 API。

---

## 專案結構

> 以下為精簡的結構概覽，並未列出所有檔案（例如根目錄另有 `CONSOLE_README.md`、`CLAUDE.md`，以及 `tests/` 之外的 `test_*.py` 腳本）。

```
grade-management-system/
├── src/grade_tui/
│   ├── __init__.py
│   ├── console.py            # Console 執行入口（ConsoleGradeSystem、main()）
│   ├── database/
│   │   ├── connection.py     # 單例連線、schema 初始化、遷移
│   │   ├── models.py         # frozen dataclass 模型、with_total 計分
│   │   └── schema.sql        # 基準 schema
│   ├── services/
│   │   ├── grade.py          # 成績、週次、考試、出缺席
│   │   ├── class_service.py  # 班級、學期設定
│   │   ├── student.py        # 學生、搜尋（含 rapidfuzz）
│   │   ├── export.py         # Excel 匯入／匯出、initialize_default_data
│   │   ├── group_service.py  # Season AI Workflow 分組
│   │   └── audit_service.py  # 稽核日誌
│   └── utils/
├── scripts/
│   ├── import_students.py    # 初始化 DB／匯入學生
│   └── test_features.py      # 其他輔助腳本
├── migrations/               # 參考用 SQL（執行期不套用；另含一個非追蹤的 grades.db 殘留檔）
├── tests/                    # 測試（pytest）
├── EXCEL_MULTI_SHEET_README.md
├── data/grades.db            # SQLite 資料庫（首次初始化時建立）
├── run.sh                    # 一鍵啟動腳本
├── LICENSE
└── pyproject.toml
```

---

## 開發與測試

安裝開發相依並啟用虛擬環境（**測試指令需在已啟用的 `.venv` 內執行**）：

```bash
uv pip install -e ".[dev]"
source .venv/bin/activate
```

執行測試（`pyproject.toml` 已設定 `addopts` 自動啟用覆蓋率，因此預設會產生覆蓋率報告）：

```bash
# 全部測試（含覆蓋率）
python -m pytest

# 不跑覆蓋率
python -m pytest --no-cov

# 單一檔案
python -m pytest tests/test_export_service.py

# 單一測試
python -m pytest tests/test_export_service.py::test_create_grade_excel_multi_sheets
```

格式化與 Lint（皆設定 line-length 100、目標 py310；ruff 選用 `E,F,I,N,W`）：

```bash
ruff check src/ tests/
black src/ tests/
```

> pytest 僅在 `tests/` 目錄下收集測試（`testpaths = ["tests"]`）；根目錄與 `scripts/` 內的 `test_*.py` 為獨立腳本，不會被自動收集。

---

## 支援狀態

- **Console 模式是唯一支援的執行方式。**
- 舊版 Textual TUI（`grade_tui.app` / `app.py`）已完全移除，相關啟動方式不再支援。

---

## 授權

本專案採用 MIT 授權，授權全文見專案根目錄的 [`LICENSE`](LICENSE) 檔案。
