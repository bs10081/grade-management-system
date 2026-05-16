# Console 模式成績管理系統

- 正式 entrypoint：`grade-tui`
- 模組入口：`python -m grade_tui.console`

## 安裝與啟動

```bash
uv venv
source .venv/bin/activate
uv pip install -e .
./run.sh
```

也可以直接執行正式 CLI：

```bash
source .venv/bin/activate
grade-tui
```

如果 `data/grades.db` 尚未建立，`run.sh` 會先呼叫 `python scripts/import_students.py` 初始化資料庫。

## 主選單功能

| 選項 | 功能 |
|---|---|
| 1 | 課堂互動加分 |
| 2 | 出缺席登記 |
| 3 | 作業成績登記 |
| 4 | 期中考成績 |
| 5 | 期末考成績 |
| 6 | 查詢學生成績 |
| 7 | 設定成績權重 |
| 8 | 查看加分記錄（按週）|
| 9 | 學期設定 |
| 10 | Season AI Workflow 分組 |
| 11 | 班級統計 |
| 12 | 稽核日誌查詢 |
| c | 切換班級 |

## 操作示例

### 課堂互動加分

```text
主選單 > 選擇 1
學號: 113213002
分數 [王小明] (預設 +1): +2
備註 (可略過): 回答完整
✓ 王小明 加 +2.0 分
```

### 班級統計（選單 11）

```text
班級統計
有效成績人數: 30 / 30
平均分: 78.4
中位數: 80.0
標準差: 12.3
及格率 (≥60): 86.7%
優等率 (≥80): 46.7%

區段分佈
90+: 5 人  ████
80-89: 9 人  ██████████
70-79: 8 人  █████████
60-69: 4 人  █████
<60: 4 人  █████
```

### 學期設定（選單 9）

```text
1. 設定學期開始日期
2. 設定總週數
3. 設定期中考滿分
4. 設定期末考滿分
5. 設定 Excel 匯出路徑
6. 結算學期（鎖定）
7. 解除結算
```

學期鎖定後，所有成績寫入操作（互動、作業、考試、出缺席）均會被擋下，防止誤改。

### 稽核日誌（選單 12）

```text
查詢類型:
1. 顯示最近 50 筆
2. 篩選操作類型
```

記錄加分、作業、考試、出缺席、學期設定、分組清除等所有寫入操作。

## 開發與測試

安裝開發依賴：

```bash
uv venv
source .venv/bin/activate
uv pip install -e ".[dev]"
```

執行測試：

```bash
source .venv/bin/activate
python3 -m pytest
```

## 授權

MIT License
