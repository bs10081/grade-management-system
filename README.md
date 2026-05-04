# 成績管理系統

本專案目前唯一正式支援的操作模式是 **Console 模式**。

- 正式 CLI entrypoint：`grade-tui`
- 對應實作：`grade_tui.console:main`
- 舊的 `grade_tui.app` / Textual TUI 入口已停用，直接啟動會顯示指引並以 non-zero exit 結束

完整操作說明請參閱 [CONSOLE_README.md](CONSOLE_README.md)。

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

`run.sh` 會先檢查 `data/grades.db` 是否存在；若資料庫不存在，會先執行 `python scripts/import_students.py` 做初始化。若環境內已安裝 `grade-tui`，會優先使用正式 console script；否則會 fallback 到 source checkout 的 `python -m grade_tui.console`。

## 支援狀態

### 正式支援

- `grade-tui`
- `python -m grade_tui.console`
- `./run.sh`

### 不再支援

- `python -m grade_tui.app`
- 任何依賴舊 Textual TUI 的啟動方式

如果你需要保留既有 shell script、alias 或文件，請一律改成呼叫 `grade-tui` 或 `python -m grade_tui.console`。

## Console 主要功能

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

`9. 學期設定` 目前可調整：

- 學期開始日期
- 總週數
- 期中考滿分
- 期末考滿分
- Excel 匯出路徑

## 開發安裝

```bash
uv venv
source .venv/bin/activate
uv pip install -e ".[dev]"
```

## 測試

```bash
source .venv/bin/activate
python -m pytest
```

## 授權

MIT License
