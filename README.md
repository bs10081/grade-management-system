# 成績管理系統

單人使用的本機 CLI 成績管理系統，以 SQLite 儲存資料，Console 模式操作。

- 正式 CLI entrypoint：`grade-tui`
- 對應實作：`grade_tui.console:main`

## 快速開始

```bash
uv venv
source .venv/bin/activate
uv pip install -e .
./run.sh
```

## 啟動方式

```bash
# 推薦：使用啟動腳本
./run.sh

# 或直接使用正式 CLI entrypoint
source .venv/bin/activate
grade-tui
```

`run.sh` 會先檢查 `data/grades.db` 是否存在；若資料庫不存在，會先執行 `python scripts/import_students.py` 做初始化。

## 主要功能

| 選單 | 功能 |
|---|---|
| 1 | 課堂互動加分 |
| 2 | 出缺席登記 |
| 3 | 作業成績登記 |
| 4 | 期中考成績 |
| 5 | 期末考成績 |
| 6 | 查詢學生成績 |
| 7 | 設定成績權重 |
| 8 | 同步成績到 Excel |
| 9 | 學期設定 |
| 10 | Season AI Workflow 分組 |
| 11 | 班級統計 |
| 12 | 稽核日誌查詢 |
| c | 切換班級 |

### 學期設定（選單 9）

- 學期開始日期、總週數
- 期中 / 期末考滿分（支援自訂，0 < 滿分 ≤ 10000）
- Excel 匯出路徑
- 學期結算鎖定 / 解除鎖定

### 班級統計（選單 11）

顯示班級整體成績分析：平均分、中位數、標準差、及格率、優等率、各區段人數分佈，以及前 10 名排名。

### 稽核日誌（選單 12）

記錄所有成績寫入操作（加分、作業、考試、出缺席、學期設定、分組清除），可依操作類型篩選查詢。

### 學期結算鎖定

結算後鎖定班級，阻止任何成績寫入（含互動加分、出缺席、作業、考試），防止誤改。解除鎖定需二次確認。

## 資料庫 Migration

系統啟動時自動套用所有 migration，支援舊版資料庫升級：

| Migration | 內容 |
|---|---|
| 001 | 新增學期設定欄位（開始日期、總週數） |
| 002 | 新增分組相關資料表 |
| 003 | 新增考試自訂滿分 |
| 004 | 新增學期鎖定欄位 |

## 開發安裝

```bash
uv venv
source .venv/bin/activate
uv pip install -e ".[dev]"
```

## 測試

```bash
source .venv/bin/activate
python3 -m pytest
```

目前測試覆蓋 122 個案例，涵蓋 service 層、migration 升級、邊界條件。

## 授權

MIT License
