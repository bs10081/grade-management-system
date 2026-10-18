#!/usr/bin/env python3
"""驗證官方格式 xlsx 存檔後結構未壞（合併儲存格/分頁/樣式/逐格值）。"""
import openpyxl

orig = "/Users/bs10081/Documents/線性代數_1151/老師成績表_20260923.xlsx"
new = "/Users/bs10081/Documents/線性代數_1151/點名單_線代130028_官方格式_20261012.xlsx"

wo = openpyxl.load_workbook(orig)
so = wo.active
wn = openpyxl.load_workbook(new)
sn = wn.active

mo = {str(r) for r in so.merged_cells.ranges}
mn = {str(r) for r in sn.merged_cells.ranges}
print("合併儲存格: orig", len(mo), "new", len(mn), "一致:", mo == mn)
if mo != mn:
    print("  only_orig:", sorted(mo - mn)[:10])
    print("  only_new:", sorted(mn - mo)[:10])

bo = [b.id for b in so.row_breaks.brk] if so.row_breaks else []
bn = [b.id for b in sn.row_breaks.brk] if sn.row_breaks else []
print("分頁 break id: orig", bo, "new", bn, "一致:", bo == bn)

diff = 0
for r in range(1, max(so.max_row, sn.max_row) + 1):
    for c in range(1, max(so.max_column, sn.max_column) + 1):
        vo = so.cell(r, c).value
        vn = sn.cell(r, c).value
        if (vo or '') != (vn or ''):
            diff += 1
            if diff <= 5:
                print(f"  value diff R{r}C{c}: {vo!r} -> {vn!r}")
print("值差異格數（A3 列印日期 + Z 欄加分備註）:", diff)


def sig(ws, ref):
    c = ws[ref]
    fg = None
    try:
        if c.fill and c.fill.patternType:
            fg = c.fill.fgColor.rgb
    except Exception:
        pass
    return (c.font.b, c.font.sz, fg,
            c.border.left.style, c.border.bottom.style,
            c.alignment.horizontal)


print("\n樣式抽查:")
ok = True
for ref in ["A1", "A7", "E8", "V8", "B9", "C11", "E11", "V11", "Z43"]:
    a, b = sig(so, ref), sig(sn, ref)
    same = a == b
    ok &= same
    print(f"  {ref}: {'OK ' if same else 'DIFF'} orig={a} new={b}")
print("\n樣式全部一致:", ok)
