# Claude Code Action Plan: Build PaperGrade MVP

狀態：Draft v0.2  
日期：2026-06-29  
Owner：RegChien / Aside planning session  
Executor：Claude Code

## 0. Mission

Claude Code 的任務不是只讀文件或提出建議，而是要依照本 Action Plan **完成一個可 demo 的 PaperGrade MVP**。

MVP 目標：

> 做出一個可在瀏覽器中展示的 PaperGrade Demo：能產生 QR label / paper instances、能用 Web camera stream 持續掃描 QR、掃到後定位學生與 assessment、輸入分數、保存 demo state、匯出 manifest。

掃描功能必須使用瀏覽器攝影機串流，不能使用拍照模式。要支援 iOS、Android、桌面瀏覽器的設計方向。

---

## 1. Repository Context

專案路徑：

```bash
/Users/bs10081/Developer/grade-management-system
```

目前專案是 Python Console 成績管理系統，但這次 MVP 可以獨立放在新目錄，不必修改既有 Python CLI。

現有重要資料：

- 現有 DB：`data/grades.db`
- 管理學課程：53 位學生、10 組、9 個 assignment/worksheet、3 個 exam/workshop
- 規格文件：`docs/*.md`

已有 docs：

```text
docs/product-requirements.md
docs/system-architecture.md
docs/data-model.md
docs/qr-paper-workflow.md
docs/migration-from-grade-tui.md
docs/rebuild-roadmap.md
```

Claude Code 應先閱讀這些 docs，再實作。

---

## 2. Required Reading

請依序閱讀：

1. `docs/product-requirements.md`
2. `docs/qr-paper-workflow.md`
3. `docs/data-model.md`
4. `docs/system-architecture.md`
5. `docs/migration-from-grade-tui.md`
6. `docs/rebuild-roadmap.md`

閱讀時特別注意：

- Emergency Label Mode
- Cover Sheet / Cover Strip Mode
- PDF Overlay Mode
- 臨時 Word / PDF 學習單模式
- QR 尺寸、quiet zone、human-readable token
- `paper_instances.print_order / stack_code / stack_index`
- `paper_pages.human_code`
- `qr_tokens` 短 token 與 fallback
- locked assessment mode
- manifest CSV
- Web camera stream scanner requirement

---

## 3. Additional Research Tasks

在實作前，Claude Code 需要再補少量資料，並把結論寫進 `docs/claude-code-mvp-research-notes.md`。

### 3.1 Web QR Scanner Research

比較至少這四種：

1. `@zxing/browser`
2. `html5-qrcode`
3. `jsQR`
4. Native `BarcodeDetector` API

必須回答：

- 是否支援 continuous stream scanning。
- iOS Safari 支援狀況。
- Android Chrome 支援狀況。
- Desktop Chrome / Safari / Edge 支援狀況。
- 是否需要 HTTPS / localhost。
- 是否可只接受 PaperGrade token prefix，不跳外部 URL。
- CDN demo 可行性。
- 若要正式產品，是否適合 bundling。

請明確推薦 MVP 使用哪一個，並說明原因。

目前 Aside 初步建議：

- 若重視快速自訂：`jsQR + getUserMedia + canvas frame loop`
- 若重視解碼穩定：`@zxing/browser`
- Native `BarcodeDetector` 不可作為主方案，因 iOS Safari 支援不足

Claude Code 需要自行驗證後定案。

### 3.2 Browser Camera Requirements

補充研究：

- `navigator.mediaDevices.getUserMedia` 的 HTTPS / localhost requirement。
- iOS Safari `<video>` 是否需要 `playsinline muted autoplay`。
- 後鏡頭 constraints：`facingMode: { ideal: "environment" }`。
- 如何 stop stream 釋放 camera。
- continuous scan debounce 設計。

### 3.3 QR Generation Research

比較：

- `qrcode-generator`
- `qrcode` npm package
- `qr-code-styling`

必須支援：

- browser demo。
- QR error correction Q 或 H。
- 可控制 quiet zone。
- 可輸出 SVG 或高解析輸出。

### 3.4 Optional PDF / Word Research

MVP 不需要真的做 PDF overlay，但要保留設計。

補充查：

- pypdf / PyMuPDF overlay。
- LibreOffice headless DOCX to PDF。
- ReportLab / Playwright PDF generation。

結論只需寫進 research notes，不必實作。

---

## 4. MVP Scope

### 4.1 Must Have

Claude Code 必須實作：

1. 一個可啟動的 Web demo。
2. 內建一份 demo roster，可用管理學學生抽樣或從 SQLite 匯出。
3. 建立 demo assessment：例如 `管理學 W07 臨時學習單 Demo`。
4. 產生 paper instances：
   - token
   - human_code
   - print_order
   - stack_code
   - stack_index
   - student_no
   - student_name
   - assessment
5. 產生 QR label sheet：
   - QR
   - human token
   - student_no
   - name
   - stack code / index
   - assessment code
6. Manifest table。
7. Manifest CSV export。
8. Web camera scanner：
   - 使用 `getUserMedia` stream。
   - 不使用拍照模式。
   - 可以一直開著相機連續掃描。
   - 掃到 QR 後解析 token。
   - 支援 debounce 防止同一 QR 重複觸發。
9. Manual token input fallback。
10. Grade entry panel：
    - 掃到 token 後顯示學生與 assessment。
    - 分數 input auto-focus。
    - Enter 儲存。
    - localStorage 保存 demo grade。
11. Duplicate scan warning：
    - 已登分 token 再掃時顯示已登分，可修改但要明確提示。
12. Locked assessment mode：
    - Demo 只接受目前 assessment 的 PaperGrade token。
    - 掃到非 PaperGrade QR 或其他 assessment token，要忽略或警告。
13. README：
    - 啟動方式。
    - iOS / Android / Desktop camera 注意事項。
    - HTTPS / localhost requirement。
    - Demo 限制。

### 4.2 Should Have

若時間允許：

1. Camera device selection。
2. 最近掃描紀錄。
3. Undo last grade entry。
4. Print CSS：A4 label sheet。
5. Demo label 尺寸標示：主 QR 25mm target。
6. 匯出 grades CSV。
7. 掃描成功音效或震動。

### 4.3 Must Not Do

不要做：

1. 不要改壞既有 Python CLI。
2. 不要碰 `data/grades.db` 寫入。
3. 不要實作登入或真實權限。
4. 不要實作真實 PDF overlay。
5. 不要實作 DOCX conversion。
6. 不要做 OMR。
7. 不要依賴拍照上傳。
8. 不要用會把 QR payload 導向第三方服務的方案。

---

## 5. Recommended Implementation Location

建議新建：

```text
papergrade-demo/
  README.md
  index.html
  app.js
  styles.css
  data.js
```

也可以先做單檔 `index.html`，但正式交付建議拆檔，讓之後移植到 Next.js 更容易。

不要把 demo 放到 `artifacts/`，因為這是專案原始碼的一部分。

---

## 6. Suggested Architecture for Demo

### 6.1 Data Model in Demo

```js
const assessment = {
  id: "mgt-w07-demo",
  code: "MGT-W07",
  title: "管理學 W07 臨時學習單 Demo",
  maxScore: 10,
}

const students = [
  { studentNo: "113213002", name: "文鈺棼", department: "資管系2" },
]

const paperInstances = [
  {
    token: "PG-A01-X7K",
    humanCode: "PG-A01-X7K",
    payload: "PGD:PG-A01-X7K",
    printOrder: 1,
    stackCode: "A",
    stackIndex: 1,
    stackSize: 9,
    studentNo: "113213002",
    studentName: "文鈺棼",
    assessmentId: "mgt-w07-demo",
  }
]
```

### 6.2 QR Payload

Demo QR payload 必須是：

```text
PGD:<token>
```

例如：

```text
PGD:PG-A01-X7K
```

不可把姓名、學號、email 直接放進 QR payload。

### 6.3 Token Rules

Demo token 可以 deterministic，但必須：

1. 不重複。
2. 避免混淆字元。
3. human-readable。
4. 可手動輸入。

#### 正式版 token 規格

正式產品 token 必須改用 cryptographically random，規格如下：

1. 產生：`crypto.randomBytes`（CSPRNG）→ Crockford Base32 編碼（排除 0/O、1/I/L 混淆字元），本體 8 字元。
2. Check digit：**Damm 演算法** 1 字元附於尾端——100% 攔截單字元錯誤與相鄰換位（滿足對抗測試 #7）。
3. 碰撞處理：DB unique 約束 + 產生時碰撞重試 loop（上限 5 次，超過即報錯）。
4. Resolve endpoint rate limit：10 次/分/IP + 60 次/分/使用者（system-architecture §4.2.1）。
5. Check digit 驗證失敗 → **擋存**，拒絕進入登分表單；不得僅警告放行（demo 現況 `app.js:437-443` 為警告放行，屬待修項）。
6. 生命週期（revoked / superseded / expired）見 data-model §7.4。

明確聲明：demo 的 deterministic token 與無認證設計是刻意簡化，**不是正式版的安全基線**——正式版一律要求認證（system-architecture §4.2.1）與本節 token 規格。

### 6.4 Scanner Loop

如果使用 `jsQR`，結構：

```js
const stream = await navigator.mediaDevices.getUserMedia({
  video: { facingMode: { ideal: "environment" } },
  audio: false,
})
video.srcObject = stream
await video.play()

function scanLoop() {
  if (!scanning) return
  draw video frame to canvas
  const code = jsQR(imageData.data, width, height)
  if (code) handleScan(code.data)
  requestAnimationFrame(scanLoop)
}
```

如果使用 `@zxing/browser`，可以用它的 continuous decode API，但仍需確保可以 stop scanner。

### 6.5 Scan Handler

```js
function handleScan(raw) {
  if (!raw.startsWith("PGD:")) {
    showWarning("Non-PaperGrade QR ignored")
    return
  }
  const token = normalize(raw)
  if (same token within 1500ms) return
  resolve token
  show grade panel
}
```

### 6.6 Grade Entry

- 掃描成功後 score input auto-focus。
- Enter 儲存。
- 儲存後更新 manifest。
- localStorage 保存。
- 已登分再掃時顯示 duplicate warning。

---

## 7. Verification Requirements

Claude Code 完成後必須自己驗證並回報：

### 7.1 Static Checks

- 檔案存在。
- README 啟動指令正確。
- 沒有語法錯誤。
- Demo 不依賴 node build step，或若有依賴，README 寫清楚。

### 7.2 Browser Checks

用 localhost 開：

```bash
cd papergrade-demo
python3 -m http.server 5173
```

開：

```text
http://localhost:5173
```

驗證：

1. Label sheet 有 QR。
2. Manifest 有資料。
3. CSV export 可下載。
4. Manual token input 可 resolve。
5. 分數可儲存。
6. 重新整理後成績仍存在。
7. 清除成績可用。

### 7.3 Camera Checks

至少在 desktop browser 測：

1. Start scanner 會要求 camera permission。
2. video stream 會出現。
3. Stop scanner 會關閉 camera。
4. 掃螢幕上的 demo QR 可 resolve。

如果 Claude Code 無法實際測手機，README 必須清楚寫 mobile 測試方式。

---

## 8. Deliverables

Claude Code 完成後應交付：

1. `docs/claude-code-mvp-research-notes.md`
2. `papergrade-demo/README.md`
3. `papergrade-demo/index.html`
4. `papergrade-demo/app.js`
5. `papergrade-demo/styles.css`
6. `papergrade-demo/data.js`
7. 若必要：`papergrade-demo/vendor/`，放 vendored scanner / QR libs

並在回覆中提供：

- 完成摘要。
- 啟動方式。
- 已驗證項目。
- 未完成或受限項目。
- 下一步建議。

---

## 9. Important Design Constraints

1. Scanner 必須是 continuous stream，不是拍照。
2. QR payload 不含個資。
3. 掃描頁不能自動跳外部 URL。
4. 所有 QR 都要有人眼 token fallback。
5. Demo 要展示 Emergency Label / 臨時學習單的價值。
6. 不要讓收卷掃描成為預設流程。
7. Demo 要偏向助教省時間：掃描後直接輸分。
8. UI 正常流程不要一直要求確認，只有異常時打斷。

---

## 10. Suggested Follow-up After MVP

MVP 完成後，下一階段再做：

1. Next.js web app。
2. PostgreSQL / Prisma schema。
3. 真實管理學 DB migration。
4. Auth / roles。
5. Server-side PDF label generation。
6. PDF first-page overlay preview。
7. DOCX to PDF worker。
8. Audit log。
9. Real camera mobile QA。
10. Print test page and physical scan tests。
