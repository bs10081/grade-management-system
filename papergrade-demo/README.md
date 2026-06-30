# PaperGrade Demo MVP

純前端 demo，驗證 PaperGrade 的核心流程：**緊急貼標（Emergency Label Mode）→ QR label sheet → 瀏覽器相機連續掃描 → 掃到即登分 → manifest 匯出**。

不需要 build step、沒有後端、不寫入任何資料庫。掃描使用 `getUserMedia` 串流逐格解碼（**不是拍照模式**）。

---

## 啟動方式

相機 API 需要「安全環境」（secure context）：`localhost` 與 `127.0.0.1` 視為安全，所以本機開發直接用 HTTP 即可。

```bash
cd /Users/bs10081/Developer/grade-management-system/papergrade-demo
python3 -m http.server 5173
```

開啟：

```text
http://localhost:5173
```

> 不需要 npm / node。`jsQR` 與 `qrcode-generator` 已 vendored 在 `vendor/`，完全離線可用，QR payload 不會被導向任何第三方服務。

---

## 相機注意事項（iOS / Android / Desktop）

> **「Safari 不支援 getUserMedia」其實是安全環境問題，不是 Safari 的限制。**
> Safari／iOS **有**支援 `getUserMedia`，但只在「安全環境」（secure context）下開放：
> `https://` 或 `localhost`。用手機從區網 IP（`http://192.168.x.x:5173`）開時，
> 那不是安全環境 → `navigator.mediaDevices` 變成 `undefined` → 相機無法啟動。
> 這是瀏覽器規格，不是 bug。**解法：用 HTTPS 開（下面 `serve.py`）。**

| 平台 | 重點 |
|---|---|
| **桌機 Chrome / Edge / Safari / Firefox** | `http://localhost` 直接可用（localhost 視為安全）。第一次按「開啟相機串流」會跳權限；多顆相機會出現下拉選單。 |
| **iOS Safari** | `<video>` 已加 `playsinline webkit-playsinline muted autoplay`：`playsinline` 防止強制全螢幕、`muted` 才能免手勢自動播放。**用手機測一定要 HTTPS**（見下）。 |
| **Android Chrome** | 支援良好；同樣需要 HTTPS（或 localhost）。 |

App 在偵測到非安全環境時，會直接顯示「相機需要 HTTPS」的提示與該怎麼做，而不是含糊地說「不支援」。

### 用手機 / Safari 實機測試（HTTPS）

手機不在 `localhost`，所以一定要 HTTPS。內附一支零額外依賴的 HTTPS 伺服器：

```bash
cd papergrade-demo
python3 serve.py            # 自動產生自簽憑證，listen 0.0.0.0:5173
```

它會印出兩個網址：

```text
desktop : https://localhost:5173
phone   : https://<你的IP>:5173   ← 手機同 Wi-Fi 開這個
```

手機 Safari 開 `https://<你的IP>:5173` 後，會跳自簽憑證警告 →
點「顯示詳細資訊／瀏覽此網站」放行即可（自簽不影響 secure context，相機就能開）。

其他等效作法：

```bash
cloudflared tunnel --url http://localhost:5173   # 最省事，給你受信任的 https 網址
ngrok http 5173
mkcert localhost 192.168.x.x                      # 想要無警告的本機憑證
```

> `python3 -m http.server 5173`（純 HTTP）只適合**桌機 localhost** 測試；手機 / Safari 實機請用 `serve.py` 或隧道。

掃描測試：可直接掃**畫面上**的 QR label，或列印後掃紙本。

---

## 功能對照（action plan §4）

**Must Have（全部完成）**

- 可啟動的 Web demo、內建 53 人管理學 roster（由 `data/grades.db` 匯出，靜態存在 `data.js`）。
- 固定 demo assessment：`管理學 W07 臨時學習單 Demo`。
- 產生 paper instances：token / human_code / print_order / stack_code / stack_index / 學號 / 姓名 / assessment。
- QR label sheet：QR + 人眼 token + 學號 + 姓名 + 分堆 `A-03/09`（含形狀）+ assessment code。
- Manifest 表格 + **Manifest CSV 匯出**（欄位完全照 spec §12.8）。
- Web 相機掃描：`getUserMedia` 串流、連續掃描、解析 token、同一 token 1500ms debounce。
- 手動 token fallback。
- Grade entry：掃到顯示學生與 assessment、分數欄 auto-focus、Enter 儲存、`localStorage` 保存。
- 重複掃描警告：已登分再掃會提示，可修改。
- Locked assessment：只接受本評量的 PGD token；非 PGD QR 或他評量 token 會忽略 / 警告（附「模擬」按鈕可在沒有印表機時測試）。

**Should Have（已加碼）**

- 相機裝置選擇下拉選單。
- 最近掃描紀錄。
- 復原上一筆登分（Undo）。
- A4 label sheet 列印 CSS（QR 印出固定 24mm，不被縮放）。
- Grades CSV 匯出（含 BOM，Excel 開中文不亂碼）。
- 掃描成功 / 重複 / 儲存的提示音 + 手機震動回饋。

### PDF Overlay — 個人化學習單（spec §12.5）

上傳老師的學習單 PDF，系統把**每位學生各自的 QR + 姓名 + 學號 + token** 蓋到 PDF 上，
輸出一份合併的個人化列印檔（每位學生一份），並附 overlay manifest CSV。

- **全程在瀏覽器**用 `pdf-lib`（MIT）完成 — 上傳的 PDF 與學生資料不會送到任何伺服器。
- QR + 人眼標籤是用 `<canvas>` 畫成「貼紙」再嵌入 PDF，所以**中文姓名**用系統字型直接畫，
  不必在 PDF 內嵌數 MB 的中文字型。
- 可選 QR 角落、邊長 (mm)、離紙邊 (mm)、只蓋第一頁或每頁、份數。
- 先「預覽第一份」確認位置沒蓋到內容，再「產生 PDF」（spec：overlay 需 preview approval）。
- Overlay manifest 會綁定真實的 `source_filename` + `source_file_hash`（SHA-256），
  `generation_mode` = `first_page_overlay` / `per_page_overlay`（對比貼標模式的 `no_source_file`）。
- 沒檔案可先按「下載範例學習單 PDF」拿一份 A4 來測。

> 這是 demo 的 client-side 實作；正式產品的 overlay 建議走伺服器端 `pypdf + ReportLab`
> （見 research notes §3.4），可處理加密 / 滿版 / 掃描 PDF 等更嚴格的情況。

---

## 檔案結構

```text
papergrade-demo/
  index.html      # 版面，載入下面所有資源（無 build step）
  styles.css      # 樣式（含列印 CSS）
  data.js         # demo roster + assessment + 分堆設定（PII 不進 QR）
  app.js          # 核心邏輯：token / 掃描 / 登分 / 匯出
  overlay.js      # PDF Overlay 模式：把每位學生的 QR 蓋進 PDF
  serve.py        # HTTPS 靜態伺服器（Safari / iOS 相機用，自簽憑證）
  vendor/
    jsQR.js        # QR 解碼（MIT，pure JS，iOS Safari 可用）
    qrcode.js      # QR 產生（qrcode-generator）
    pdf-lib.js     # PDF 讀取 / 蓋圖 / 輸出（MIT，純前端）
  README.md
```

---

## Demo 限制

- 沒有後端、沒有登入、沒有真實權限；成績只存在瀏覽器 `localStorage`。
- **不會**寫入或修改 `data/grades.db`（唯讀匯出過一次當種子資料）。
- 不做真實 PDF overlay、不做 DOCX 轉檔、不做 OMR、不做收卷掃描流程。
- Token 為 demo-safe 的 deterministic 產生（去除易混淆字元 + 檢查碼）；正式產品應改用 cryptographically random token。
- 庫的選型與相機 / QR 研究結論見 [`../docs/claude-code-mvp-research-notes.md`](../docs/claude-code-mvp-research-notes.md)。

---

## 下一步（移植到正式產品）

依 `docs/system-architecture.md`：Next.js App Router + Route Handlers、PostgreSQL + Prisma/Drizzle、伺服器端 PDF 產生（Playwright / ReportLab）、Google OAuth、audit log。掃描器可保留 jsQR，或升級到 `@zxing/browser`（`react-zxing` hook）/ `html5-qrcode`（內建 UI + BarcodeDetector fallback）。
