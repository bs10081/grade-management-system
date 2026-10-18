#!/usr/bin/env python3
"""驗證欄寬/列高/頁面設定在 openpyxl round-trip 後未變。"""
import openpyxl

orig = "/Users/bs10081/Documents/線性代數_1151/老師成績表_20260923.xlsx"
new = "/Users/bs10081/Documents/線性代數_1151/點名單_線代130028_官方格式_20261012.xlsx"

wo = openpyxl.load_workbook(orig)
so = wo.active
wn = openpyxl.load_workbook(new)
sn = wn.active

print("sheet 名稱:", repr(so.title), "->", repr(sn.title))

co = {k: v.width for k, v in so.column_dimensions.items() if v.width}
cn = {k: v.width for k, v in sn.column_dimensions.items() if v.width}
print("欄寬一致:", co == cn, f"({len(co)} 欄)")
if co != cn:
    print("  orig:", co)
    print("  new :", cn)

ro = {k: v.height for k, v in so.row_dimensions.items() if v.height}
rn = {k: v.height for k, v in sn.row_dimensions.items() if v.height}
print("列高一致:", ro == rn, f"({len(ro)} 列)")
if ro != rn:
    print("  orig:", ro)
    print("  new :", rn)

po, pn = so.page_setup, sn.page_setup
print("page_setup:", (po.paperSize, po.orientation,
                      po.fitToWidth, po.fitToHeight),
      "->", (pn.paperSize, pn.orientation,
             pn.fitToWidth, pn.fitToHeight))
ps_o, ps_n = so.print_options, sn.print_options
print("horizontal/vertical centering:",
      (ps_o.horizontalCentered, ps_o.verticalCentered),
      "->", (ps_n.horizontalCentered, ps_n.verticalCentered))
mo, mn = so.page_margins, sn.page_margins
print("margins:", (mo.left, mo.right, mo.top, mo.bottom),
      "->", (mn.left, mn.right, mn.top, mn.bottom))
