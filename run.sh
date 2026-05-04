#!/bin/bash
# 啟動成績管理系統 Console 模式

set -euo pipefail

# 啟動虛擬環境
source .venv/bin/activate

# 檢查資料庫是否存在
if [ ! -f "data/grades.db" ]; then
    echo "資料庫不存在，正在初始化..."
    python scripts/import_students.py
    echo ""
fi

echo "啟動成績管理系統 Console 模式..."
echo ""

if command -v grade-tui >/dev/null 2>&1; then
    grade-tui
else
    echo "找不到 grade-tui 指令，改用 source checkout Console 入口..."
    PYTHONPATH=src python -m grade_tui.console
fi
