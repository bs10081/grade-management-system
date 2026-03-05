#!/bin/bash
# 啟動成績管理系統 TUI

# 啟動虛擬環境
source .venv/bin/activate

# 檢查資料庫是否存在
if [ ! -f "data/grades.db" ]; then
    echo "資料庫不存在，正在初始化..."
    python scripts/import_students.py
    echo ""
fi

# 啟動 Console 模式
echo "啟動成績管理系統 Console 模式..."
echo ""

python -m grade_tui.console
