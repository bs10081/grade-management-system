# PaperGrade MVP — Research Notes

狀態：v1.0　日期：2026-06-29　作者：Claude Code

本文回答 action plan §3 的 Research Tasks，並為 `papergrade-demo/` 的選型定案。
所有「2026 現況」結論皆以查證的一手來源為準（連結列於各節末）。

---

## 3.1 Web QR Scanner — 定案：**jsQR**

四個方案逐項比較（針對「連續串流掃描、只接受 `PGD:` 前綴、絕不自動跳外部 URL」）：

| | 連續串流 | iOS Safari | Android Chrome | Desktop | HTTPS/localhost | 只收 PGD 前綴 | CDN demo | 適合 bundling |
|---|---|---|---|---|---|---|---|---|
| **jsQR** ✅ | 自己跑 video→canvas→jsQR loop（demo 已驗證） | **✅ 純 JS，行為一致** | ✅ | ✅ Chrome/Safari/Edge | 需要（相機限制，非 jsQR） | ✅ `code.data.startsWith('PGD:')` | ✅ 單檔 UMD global | ✅ ~30KB 零依賴 MIT |
| html5-qrcode | ✅ 內建 turnkey | ✅（無 BarcodeDetector 時退回內建 ZXing） | ✅（有則用原生加速） | ✅ | 需要 | ✅ `onScanSuccess(text)` | ✅ 但較大、自帶 UI | ✅ 較重、UI 較死 |
| @zxing/browser | ✅ `decodeFromVideoDevice` | ✅ 純 JS port | ✅ | ✅ | 需要 | ✅ `result.getText()` | ⚠️ ESM，CDN 稍麻煩 | ✅ 最佳（`react-zxing`） |
| Native BarcodeDetector | ✅ 很快（~8–11ms） | **❌ 不可用** | ✅（Chrome 149+） | ⚠️ Chrome/Edge partial、Safari/FF 無 | 需要 | ✅ `barcode.rawValue` | n/a（內建但需 fallback） | ✅ 0 byte 但不能單獨用 |

**關鍵：iOS Safari 淘汰 BarcodeDetector。** WebKit 至今（iOS 17.0–26.5）只把它放在預設關閉的「Shape Detection API」實驗旗標後，且自 iOS 18 起該路徑有 open bug；macOS Safari、Firefox 完全不支援。約 77% 全球支援，但缺的那 23% 正好是 iPhone + 桌面 Safari + Firefox。所以**不能**當主引擎。

**四者都只是解碼器**：回傳解碼字串給 callback，沒有任何一個會自動跳轉——自動開 URL 是 OS 相機 app / Google Lens 的行為，不是這些 JS 函式庫的行為。因此「不跳外部 URL」與「只收 PGD 前綴」在四個方案都只是一行 `startsWith` 即可。

**為何選 jsQR（MVP）**：demo 已驗證、~30KB 零依賴、純 JS（iOS/Android/桌機行為一致）、MIT、單檔 CDN、Next.js client import 容易。缺點是維護較不活躍、相機 loop 要自己寫——但都已寫好。**升級路徑**：要 turnkey UI + 原生加速選 `html5-qrcode`；要乾淨 React 整合選 `@zxing/browser` + `react-zxing`。

來源：caniuse `mdn-api_barcodedetector`、MDN BarcodeDetector、Apple 開發者論壇 thread 767761、github cozmo/jsqr、zxing-js/browser、mebjas/html5-qrcode。

---

## 3.2 Browser Camera Requirements

1. **安全環境（getUserMedia）**：HTTPS 或 `localhost`/`127.0.0.1`/`*.localhost`/`file://` 才算安全；非安全環境下 `navigator.mediaDevices` 直接是 `undefined`。**手機從區網 IP（`http://192.168.x.x`）開不算安全** → 沒有相機。實機測試要真 HTTPS（mkcert 憑證或 cloudflared/ngrok 隧道）。防禦寫法：`if (!navigator.mediaDevices?.getUserMedia)` 先擋並提示，而非讓它 throw。

2. **iOS Safari `<video>` 屬性**：三個都要。
   - `playsinline`：控制「怎麼播」——沒有它，iPhone 會強制進入全螢幕原生播放器，毀掉掃描 UI。
   - `muted`：控制「能不能自動播」——iOS 只允許無音軌或靜音的媒體免手勢自動播放。相機串流（`audio:false`）本無音軌，但 `muted=true` 是穩妥保險。
   - `autoplay` / 在 `getUserMedia` resolve 後 `await video.play()`：實際開始送幀。
   - 建議把第一次 `getUserMedia` 包在使用者點「開始掃描」按鈕裡，滿足手勢規則。

3. **後鏡頭 constraint**：用「軟性」偏好 `facingMode: { ideal: 'environment' }`。`ideal` 是建議——沒有後鏡頭（一般筆電）時瀏覽器靜默退回現有相機、Promise 仍 resolve。**不要用** `{ exact: 'environment' }`：沒有後鏡頭會 `OverconstrainedError` reject，桌機會掛。穩健寫法：先試 `ideal: environment`，catch 後退回 `{ video: true }`。

4. **完全關閉相機釋放資源**：只 `pause()` 或清 `srcObject` 不會關相機（隱私燈仍亮）。正確：`stream.getTracks().forEach(t => t.stop())` 後 `video.srcObject = null`。要停**所有** track（video+audio）。要在 Stop 按鈕、`visibilitychange=hidden`、unmount/`beforeunload` 都收掉。`stop()` 後 track 不可重啟，再掃要重呼 `getUserMedia()`。

5. **連續掃描 debounce**：每秒解碼數十次，同一 QR 會狂觸發。設計：記 `lastToken`/`lastTime`，同 token 且 `now-lastTime < ~1500ms` 就忽略；**不同 token 立即接受**（不要全域節流）；每次「接受」給聲音/震動/顯示回饋；Stop 時重置 `lastToken`。

來源：MDN getUserMedia / Secure Contexts / MediaStreamTrack.stop / MediaTrackConstraints.facingMode、WebKit「New `<video>` Policies for iOS」。

> demo 對應實作見 `app.js`：feature-detect、`<video playsinline muted autoplay>`、`facingMode ideal:environment`、`getTracks().forEach(stop)`、`SCAN_DEBOUNCE_MS = 1500` 的 per-token 抑制。

---

## 3.3 QR Generation — 定案：**qrcode-generator（kazuhikoarase）**

| | CDN/no-build | EC 等級 Q/H | quiet zone 控制 | SVG / 高解析 | bundling |
|---|---|---|---|---|---|
| **qrcode-generator** ✅ | ✅ 單檔 ~14KB 零依賴 global | ✅ 建構式第 2 引數 | ✅ `createDataURL(cell, margin)` / `createSvgTag({margin})`，margin 單位是**模組數** | ✅ `createSvgTag({scalable:true})` 向量、`createDataURL(cell,…)` 高解析 | ✅ 最小、零依賴 |
| qrcode (node-qrcode) | ⚠️ 要 `/build/qrcode.min.js` 子路徑、~50KB | ✅ `errorCorrectionLevel` | ✅ `margin`（模組數，預設 4） | ✅ `toString({type:'svg'})` / `toCanvas` | ✅ 但大 3–4 倍 |
| qr-code-styling | ⚠️ UMD 可，但 API 綁 DOM、~35–40KB | ✅ 預設 Q | ⚠️ `margin` **預設 0**（易誤印成無 quiet zone） | ✅ 但 SVG 依賴 DOM | ⚠️ 為 logo/樣式設計，本案 overkill |

**結論：維持 qrcode-generator**，demo 需求正好命中它的強項、避開所有弱點。最小、零依賴、quiet zone 用模組數控制（demo 用 `margin:4` = spec §5.1 的 4 模組）、EC 用 `'Q'`。本 demo 採 `createSvgTag({cellSize:4, margin:4, scalable:true})` 輸出向量 SVG，列印最清楚（spec §5.4：向量或高解析、避免 JPEG）。qr-code-styling 的 `margin` 預設 0 對掃描可靠性有風險，只有要做品牌 logo QR 才考慮。

來源：github kazuhikoarase/qrcode-generator、npm qrcode、github kozakdenys/qr-code-styling。

---

## 3.4 Optional PDF / Word（僅設計，MVP 不實作）

授權是主要分水嶺：

| 用途 | 推薦 | 授權 | 備註 |
|---|---|---|---|
| 在既有 PDF 第一頁蓋 QR overlay | **pypdf** | BSD-3 ✅ | 純 Python、無原生依賴、`merge_transformed_page` 無損疊圖；自己不會畫 QR，需搭配產生器 |
| 從零產生 PDF / label sheet | **ReportLab** | BSD ✅ | 純 Python、canvas 精準定位；可當 pypdf 的 QR 來源頁，兩者天然搭配 |
| DOCX → PDF | LibreOffice headless | MPL-2.0（獨立程序） | 只有「真的要吃外部 DOCX 模板」才架；要裝 carlito/caladea 代用字體，複雜版面會跑版；需 ~1.5–2GB worker |
| HTML/CSS → PDF | Playwright / headless Chromium | Apache-2.0 | 只有 label 走 HTML/CSS 模板才用；~1.5–2GB image、cold start 慢 |
| （避免）| ~~PyMuPDF~~ | **AGPL-3.0 ❌** | 蓋圖 API 最好用，但 AGPL 會逼整個 app 開源，除非付費商業授權（~$10k–50k/年），對閉源成績工具是地雷 |

**未來建議組合**：`pypdf + ReportLab`（皆 BSD、純 Python、零額外基礎設施、輸出可決定性）。重型 worker（LibreOffice / Playwright）只在輸入格式逼不得已時才開。明確避開 PyMuPDF（授權問題）。

> **Demo 補充（client-side）**：`papergrade-demo/` 已實作一個 **純前端** 的 overlay（`overlay.js`，用 `pdf-lib`／MIT），讓 demo 不需後端就能展示「上傳 PDF → 每位學生 QR 蓋上去 → 個人化學習單」。QR + 中文標籤先在 `<canvas>` 畫成貼紙再嵌入，避開 PDF 內嵌 CJK 字型。此為展示用；正式產品仍建議走上面的伺服器端 `pypdf + ReportLab`，以穩健處理加密 / 滿版 / 掃描 PDF、per-page 歸檔與 preview approval 流程。

來源：pymupdf about/licensing、github pypdf、ReportLab docs、LibreOffice headless conversion 文章、2026 HTML-to-PDF benchmark。

---

## 與 demo 的對應

| Research 結論 | demo 實作位置 |
|---|---|
| jsQR + getUserMedia + canvas loop | `app.js` `startScanner` / `scanLoop` |
| `<video playsinline muted autoplay>` | `index.html` `#video` |
| `facingMode ideal:environment` + 退回 `{video:true}`（裝置選擇） | `app.js` `startScanner` / `populateCameras` |
| `getTracks().forEach(stop)` 釋放相機 | `app.js` `stopScanner` |
| per-token 1500ms debounce | `app.js` `SCAN_DEBOUNCE_MS` / `handleScan` |
| qrcode-generator `createSvgTag({margin:4})` EC=Q | `app.js` `qrSvg` |
| 只收 `PGD:` 前綴、locked assessment、不跳轉 | `app.js` `resolveScan` |
| manifest CSV 13 欄（spec §12.8） | `app.js` `exportManifestCsv` |
| PDF/Word 全部延後 | 不實作（本節為設計筆記） |
