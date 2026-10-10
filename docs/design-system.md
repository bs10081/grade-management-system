# PaperGrade 設計系統

> 基礎：[coss ui](https://coss.com/ui)（Base UI + Tailwind CSS v4 + shadcn registry）
> 安裝方式：`npx shadcn@latest add @coss/ui`（registry：`https://coss.com/ui/r/{name}.json`，見 `papergrade-web/components.json`）
> 重構慣例（給開發者／AI agent）：`docs/design-system-conventions.md`

## 原則

1. **TSX 只用 `components/ui/*` 元件 + Tailwind utilities**；不新增手寫元件 class。
2. CSS 檔只放三樣東西：**tokens**（`app/globals.css`）、**版面 primitives**（`@utility` 與 `app/ui.css` 的殼層/掃描器/列印區塊）、**列印規則**。
3. 所有顏色/圓角/字體一律經語義 token，不寫 hex（品牌裝飾例外，如首頁 hero 的示意圖形）。
4. ~~`papergrade-demo/styles.css`~~（已棄用 2026-10-10：demo 掃描站不再服務，僅保留 token 演算法對照）。

## Design tokens（`app/globals.css` `:root`）

| Token | 值 | 品牌來源 | 用途 |
|---|---|---|---|
| `--background` | `#f6f4ee` | paper | 頁面底 |
| `--foreground` | `#15231f` | ink | 主文字、深色卡（`bg-foreground text-background`） |
| `--card` / `--popover` | `#fffdf8` | surface | 卡片、彈窗 |
| `--primary` | `#116149` | green | 主按鈕、啟用態、品牌綠 |
| `--secondary` | `#ece9df` | — | 次級按鈕底 |
| `--muted` / `--muted-foreground` | `#eceae1` / `#63716b` | muted | 弱底 / 弱文字 |
| `--accent` | `#dff3e8` | mint | 成功底、highlight |
| `--destructive(-foreground)` | `#b43c35` / `#9d332d` | danger | 危險；solid 按鈕用白字，outline/badge 用 foreground |
| `--info(-foreground)` | `#256b84` / `#17495c` | — | 資訊 |
| `--success(-foreground)` | `#116149` / `#0c513d` | green | 成功 |
| `--warning(-foreground)` | `#ad6a13` / `#8a5410` | watch | 預警/缺漏 |
| `--border` / `--input` | `#dfe3dc` / `#cbd3cd` | line | 框線 |
| `--ring` | `#1f8060` | green-2 | focus ring |
| `--chart-1..5` | green/orange 系 | — | 圖表 |
| `--sidebar-*` | 深墨側欄系 | — | coss sidebar |
| `--radius` | `0.75rem` | — | sm=8px / md=10px / lg=12px / xl=16px |
| `--orange` | `#d86e3b` | orange | 品牌裝飾橘（不映射語義） |

字體：`--font-sans` = Inter + CJK fallback（`next/font`，`app/layout.tsx`）；`--font-heading` = Georgia + Noto Serif TC（標題與大數字 `font-heading`）；`--font-mono` = Geist Mono。

## 版面 primitives（保留 class / `@utility`）

- `@utility`：`page-width`、`page-shell`、`narrow-page`、`eyebrow`、`serif-num`
- `app/ui.css`（`--ui-*` tokens + 殼層）：控制台 `ui-shell/ui-side/ui-main/ui-topbar/ui-navgroup*` + 手機頂部列 `ui-mobilebar`；手機 App `ui-app/ui-appbar*/ui-appbar-menu/ui-statusline/ui-dot/ui-ring`；掃描器 `ui-reticle*/ui-locate/ui-confirm/ui-scoreline/ui-pad/ui-pick*`；清單 `ui-progressrow*/ui-chips/ui-acc*`
- `app/globals.css`：`score-sheet-page`/`barcode-grid`/`print-instruction` + `@media print`（A4 Code128 分數表，單位是 mm，勿動）

這些 primitives 有精心調過的 sticky / dvh / 觸控 / shadow-DOM 行為（見 ui.css 內註解），改動前必須讀完註解。

## 元件庫（`components/ui/`，53 個 coss primitives）

Accordion、Alert、Alert Dialog、Autocomplete、Avatar、Badge、Breadcrumb、Button、Calendar、Card、Checkbox(+Group)、Collapsible、Combobox、Command、Context Menu、Date Picker（Calendar+Popover）、Dialog、Drawer、Empty、Field、Fieldset、Form、Frame、Group、Input、Input Group、Kbd、Label、Menu、Meter、Number Field、OTP Field、Pagination、Popover、Preview Card、Progress、Radio Group、Scroll Area、Select、Segmented Control、Separator、Sheet、Skeleton、Slider、Spinner、Switch、Table、Tabs、Textarea、Toast、Toggle(+Group)、Toolbar、Tooltip。

常用對照（完整表見 conventions）：`Button`（含 `loading` prop、`render={<Link/>}` 用法）、`Field/FieldLabel/Input/Select/Textarea/Checkbox/Switch` 表單群、`Table`、`Badge variant=success|warning|error|info`、`Alert`、`Empty`、`Skeleton`。

## 響應式

全站 breakpoint：**1000px**（桌面→單欄）與 **680px**（手機）。用 `max-[1000px]:` / `max-[680px]:` variants。

## 導覽模型（單一來源：`components/nav-groups.ts`）

手機與桌面共用同一棵導覽樹，只差解析方式（`resolveHref(item, mobile)`）：

- **桌面（>680px）**：`ConsoleNav` 左側欄（`ui-side`），樹狀群組＋圖標。
- **手機（≤680px）**：`ConsoleNav` 由 CSS 收掉；`ConsoleShell` 渲染 `ui-mobilebar`（hamburger＋頁名），`MobileShell` 的 `ui-appbar` 帶 `ui-appbar-menu`。兩者都開同一個 **`NavDrawer`**（coss `Sheet side="left"`，MOLi 式：品牌頭＋身分卡＋圖標群組＋實色 active pill＋頁尾）。
- 手機把「掃描登分」`mobileHref` 指向相機版 `/m/scan`；掃描槍（`/ta/scan`）收進「進階」群（`mobileOnly`），不是主路徑但點得到。`mobileOnly`/`desktopOnly` 欄位控制節點只在哪一端出現。
- 待審／差異徽章由 `useNavBadges(role)` 共用。

**不再使用**底部 tab bar（`ui-tabbar` 已刪）與手機頂部橫列側欄 — 手機只有一種導覽：左 drawer。

## 連續掃描（`scan-engine.tsx` + `mobile/mobile-scan.tsx`）

相機在整場登分**不關閉**（Scandit 三原則：大觸控區、協助瞄準、回饋不可錯過）：

- `ScanEngine` 的 `disabled` = 關串流（卸載級）；`paused` = 只抑制觸發、**保持串流**。`/m/scan` 用 `autoStart` + `paused={busy}`，定位/寫入往返期間相機不死，處理完即掃下一張。
- 寫入成功後同一 token 4 秒內不重複定位（`writtenRef`），避免鏡頭裡的同一張反覆觸發。
- 成功回饋是**非阻斷確認條**（`ui-confirm`，~2.5s 自動淡出＋行內復原＋`navigator.vibrate`）；錯誤/警告才用完整 `Alert`。
- 覆寫確認走底部 `Sheet`（原因＋確認鈕都在拇指區）。

## 新頁面 checklist

1. 外殼：`page-width`（+`page-shell`）；控制台頁用 `ConsoleShell`。
2. 一切互動元素用 `components/ui`；文字層級 `text-foreground` / `text-muted-foreground`。
3. 大數字/標題要 serif：`font-heading`。
4. 觸控流程（掃描登分）目標 ≥44px（`min-h-11`）。
5. 跑 `npm run typecheck` + `npm test` + 瀏覽器目視；CI 的 `ui-smoke` 會守路由可達與 console 錯誤。

## CI 閘門（`.github/workflows/ci.yml`）

| Job | 守什麼 |
|---|---|
| `python` | pytest 184（hard） |
| `python-lint` | ruff/black — **advisory**，清基線後轉 hard |
| `web` | typecheck + vitest + `next build`（hard，Node 22） |
| `postgres-integration` | 全新 postgres:17 跑 `db:migrate` + `db:verify` |
| `token-parity` | `node --check papergrade-demo/app.js` + 固定向量 pytest（TS 端向量在 web job） |
| `ui-smoke` | 24 條 路由×身分＋手機 drawer 於 production build（demo + ephemeral，零 secrets） |

視覺跑版不在 CI 覆蓋內：重構前後用 `node papergrade-web/scripts/ui-baseline.mjs --out ../output/ui-<tag>` 截圖比對（`output/` 是 git-ignored）。
