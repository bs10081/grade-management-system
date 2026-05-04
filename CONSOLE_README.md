# Console 模式成績管理系統

本文件描述目前唯一正式支援的操作模式：**Console 模式**。

- 正式 entrypoint：`grade-tui`
- 模組入口：`python -m grade_tui.console`
- 舊 TUI 入口：`python -m grade_tui.app`，目前會顯示 unsupported 訊息並以 non-zero exit 結束

## 為什麼只支援 Console

舊的 Textual TUI 曾經嘗試提供互動式終端介面，但實際使用時出現輸入衝突與快捷鍵攔截問題。為了讓日常登分流程穩定可用，目前文件、啟動腳本與 packaging 都統一導向 Console 模式。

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

如果 `data/grades.db` 尚未建立，`run.sh` 會先呼叫 `python scripts/import_students.py` 初始化資料庫。若環境內已安裝 `grade-tui`，`run.sh` 會優先使用正式 console script；否則會 fallback 到 source checkout 的 `python -m grade_tui.console`。

## 主選單功能

目前 Console 主選單包含以下功能：

1. 課堂互動加分
2. 作業成績登記
3. 期中考成績
4. 期末考成績
5. 查詢學生成績
6. 設定權重
7. 同步成績到 Excel
8. 查看加分記錄（按週）
9. 學期設定
10. Season AI Workflow 分組

## 操作示例

### 課堂互動加分

```text
主選單 > 選擇 1
學號: 113213002
分數 [王小明] (預設 +1): +2
備註 (可略過): 回答完整
✓ 王小明 加 +2.0 分
```

### 查看週次記錄

```text
主選單 > 選擇 8
第  1 週: 5 筆
第  2 週: 3 筆 ← 本週
```

### 學期設定

```text
主選單 > 選擇 9
1. 設定學期開始日期
2. 設定總週數
3. 設定期中考滿分
4. 設定期末考滿分
5. 設定 Excel 匯出路徑
```

## 與舊 TUI 的關係

- `grade-tui` 不再指向 `grade_tui.app:main`
- `src/grade_tui/app.py` 只保留為 legacy shim，目的在於明確告知使用者改走 Console
- 若有外部腳本仍呼叫舊 TUI 入口，請改成 `grade-tui` 或 `python -m grade_tui.console`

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
python -m pytest
```

## 已知限制

1. 目前預設使用單一班級與單一使用者設定。
2. 操作流程以標準輸入輸出為主，不提供舊 TUI 的畫面互動。
3. 如果仍保留舊文件或 alias，需同步改成 Console 入口，避免誤導。

## 授權

MIT License
