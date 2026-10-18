# PaperGrade 設計系統重構慣例（coss ui + Tailwind v4）

全量重構期間所有工程師（含 AI agent）必須遵守。目標：TSX 一律改用 `components/ui/*` 元件 + Tailwind utilities；CSS 檔只保留版面 primitives。

## 鐵律（不可違反）

1. **只動 presentation layer**。fetch 邏輯、`apiFetch`、`Idempotency-Key`、`expectedVersion`、`confirmOverwrite`、`window.location` 導向、狀態機、useEffect、事件處理全部保持原樣。
2. **中文 UI 字串、`✓`/`✗`/`⚠` 前綴、`aria-*`、`role` 屬性一律保留**。
3. **不可編輯**：`app/globals.css`、`app/ui.css`、`components/ui/*`、`lib/**`、`app/**/layout.tsx`。需要樣式就用 inline Tailwind utilities。
4. 只改派给你的檔案清單。改完跑 `npm run typecheck`（在 `papergrade-web/`）必須乾淨。**不要跑 build、不要動 dev server**。
5. 舊 class（`.button`、`.panel`、`.notice`…）**停止使用但不要刪除 CSS 定義**（收尾統一清理）。

## Token 語彙（一律用 Tailwind utilities 引用）

| 語義 | utility |
|---|---|
| 頁面底 | `bg-background` |
| 卡片/面板 | `bg-card border border-border rounded-xl` |
| 主文字 | `text-foreground`；弱文字 `text-muted-foreground` |
| 品牌綠 | `bg-primary text-primary-foreground`；`text-primary` |
| 薄荷底 | `bg-accent text-accent-foreground` |
| 危險 | `text-destructive-foreground` / Button `variant="destructive"` |
| 成功/警告/資訊 | Badge/Alert 的 `variant="success|warning|info|error"` |
| 圓角 | `rounded-sm/md/lg/xl`（--radius=0.75rem 派生） |
| Georgia serif 標題與大數字 | `font-heading`（必要時加 `serif-num`） |

## 舊 → 新對照

| 舊寫法 | 新寫法 |
|---|---|
| `<button className="button primary">` | `<Button>`（自帶 loading prop 可取代 busy 文字，但保留原 disabled 邏輯） |
| `.button secondary` | `<Button variant="outline">` |
| `.button ghost` | `<Button variant="ghost">` |
| `.button danger` | `<Button variant="destructive">` |
| `.button.full` | `className="w-full"` |
| `.button-row` | `className="flex flex-wrap gap-2.5"` |
| `<input>`（裸） | `<Input>`（`@/components/ui/input`） |
| `<textarea>` | `<Textarea>` |
| `<label>xxx<input/></label>` 表單群 | `<Field><FieldLabel>…</FieldLabel><Input/></Field>`（`@/components/ui/field`） |
| `<select><option>` | coss `Select`：`<Select items={…} value={…} onValueChange={…}><SelectTrigger size="sm"><SelectValue/></SelectTrigger><SelectPopup><SelectItem …>`（參考 `components/session-switcher.tsx`） |
| checkbox（裸） | `<Checkbox>`；開關 `.toggle` → `<Switch>` |
| `.notice.success/.danger/.neutral` | `<Alert variant="success|error|default"><AlertDescription>…</AlertDescription></Alert>` |
| `.category-pill`、`.risk-pill.on_track` | `<Badge variant="success" size="sm">` |
| `.risk-pill.watch`、`.missing-count` | `<Badge variant="warning" size="sm">` |
| `.risk-pill.critical` | `<Badge variant="error" size="sm">` |
| `.panel` | `<div className="rounded-xl border border-border bg-card">` 或 Card |
| `<table>` 手寫 | `<Table><TableHeader><TableBody>`（`@/components/ui/table`） |
| 手寫 modal/overlay | `<Dialog>`/`<AlertDialog>`（`@/components/ui/dialog`、`alert-dialog`） |
| `.empty-state` | 用現成 `<EmptyState title message>`（`@/components/empty-state`） |
| `.skeleton-grid span` 載入塊 | `<Skeleton className="h-[280px] rounded-xl"/>` |
| `.muted` | `text-muted-foreground` |
| `.eyebrow` | 保留（已是 Tailwind `@utility`） |
| `.page-width`、`.page-shell` | 保留（已是 `@utility`） |
| `font: NNpx Georgia, serif` 大數字/標題 | `font-heading text-[NNpx]` |

## 響應式

舊 breakpoint 1000px / 680px → `max-[1000px]:` / `max-[680px]:` variants（已全站一致）。

## 保留不動的版面 primitives（ui.css 管理）

`ui-shell`、`ui-side`、`ui-main`、`ui-topbar`、`ui-navgroup*`、`ui-mobilebar`、`ui-app*`、`ui-appbar*`、`ui-appbar-menu`、`ui-acc*`、`ui-chips`、`ui-reticle*`、`ui-locate`、`ui-confirm`、`ui-scoreline`、`ui-pad`、`ui-progressrow*`、`ui-pick*`、`ui-statusline`、`ui-dot`、`ui-ring`、`score-sheet-page`、`barcode-grid`、`print-instruction` — 這些是殼層/列印/掃描器版面 primitives，class 名稱保留，裡面的**按鈕、輸入框、badge、dialog** 才換成 coss 元件。（`ui-tabbar` 已淘汰：手機導覽統一為左 drawer，見 design-system.md「導覽模型」。）

## 觸控（掃描登分流程）

分數鍵盤、掃描按鈕等觸控目標維持 ≥44px（`min-h-11`）。

## 驗證

改完在自己的檔案跑過 `npm run typecheck`；型別錯誤必須清零。
