# PaperGrade QR 紙本流程規格

狀態：Draft v0.1  
日期：2026-06-29

## 1. 目標

建立一套可用於紙本作業、學習單、考卷的 QR Code 管理流程。核心目標是讓助教掃描 QR Code 後，能立即定位到：

1. 哪一門課。
2. 哪一份評量。
3. 哪一位學生。
4. 哪一份紙本實體。
5. 哪一頁。
6. 應該輸入哪種成績或狀態。

第一版先做 QR 定位與手動登分，不做 OMR。

## 2. 設計原則

1. QR payload 使用短 token，不含姓名、學號等個資。
2. 紙本可顯示姓名與學號，但 QR 本身不顯示明文個資。
3. 多頁紙本每頁都應有 QR。
4. QR 旁邊必須保留 quiet zone。
5. 分組不可只靠形狀，必須同時有文字代號。
6. 黑白列印與影印後仍需可辨識。
7. 每次掃描都記錄 scan event。
8. 補印與作廢要可追蹤。

## 3. QR Payload

### 3.1 不建議

```text
course=管理學&student=113213002&name=文鈺棼&assessment=期中考
```

原因：

- QR 內容過長。
- 含個資。
- 無法 revoke。
- 不易支援補印與版本。

### 3.2 建議

線上模式：

```text
https://grade.local/p/P8F3K2Q
```

離線或 app scanner 模式：

```text
P8F3K2Q
```

### 3.3 Token 規格

建議 token：

- 長度：6 到 10 字元。
- 字元集：Base32 或不易混淆字元集。
- 避免：0/O、1/I/l。
- 範例：`P8F3K2Q`。

## 4. 紙本版面

### 4.1 封面式

適用於一份作業或考卷有固定封面。

```text
┌──────────────────────────────┐
│ 管理學 2026 Spring            │
│ 期中考 / Midterm              │
│                              │
│ 第 4 組  ◇  D                 │
│ 113108048 吳雅惠              │
│                              │
│ [ QR CODE ]   P8F3K2Q         │
└──────────────────────────────┘
```

### 4.2 標籤式

適用於先印標籤，再貼到既有考卷或學習單。

標籤內容：

- 課程簡稱。
- 評量名稱。
- 學號。
- 姓名。
- 紙本分堆組。
- QR Code。
- token 明文。

### 4.3 每頁式

適用於多頁考卷或需要掃描歸檔。

每頁右上角：

```text
管理學 期中考
第 4 組 ◇ D
113108048 吳雅惠
Page 2 / 6
[QR] P8F3K2Q-02
```

## 5. QR 印刷規格

### 5.1 Quiet Zone

QR 四周需保留至少 4 module 的空白區域，不放框線、文字、圖形或姓名。

### 5.2 尺寸

第一版建議：

| 用途 | QR 尺寸 |
|---|---:|
| 標籤 | 20mm x 20mm 以上 |
| A4 封面 | 25mm x 25mm 以上 |
| 每頁角落 | 18mm x 18mm 以上，建議 22mm |
| 測試頁 | 18、20、22、25mm 各印一組 |

### 5.3 顏色

- 黑色 QR，白色背景。
- 不使用反白 QR。
- 不加 logo。
- 不用淺灰。

### 5.4 格式

- PDF 內使用向量或高解析 PNG。
- 避免 JPEG。
- 列印 PDF 時不可縮放到超出安全邊界。

## 6. 分組與視覺分類

### 6.1 分類層級

紙本分類使用三層：

1. 文字代號：A/B/C/D/E/F。
2. 圖形：圓形、三角形、正方形、菱形、五邊形、六邊形。
3. 灰階 pattern：實心、斜線、點點、橫線等。

### 6.2 為何不用單純形狀

- 黑白影印後顏色失效。
- 圖形太小不易分辨。
- 老師或助教快速發卷時需要文字代號。
- 對色弱或印表機品質不佳更穩。

### 6.3 管理學第一版建議

目前管理學有 53 人、10 個課程分組。紙本分堆可以另設 6 組：

| 分堆 | 人數目標 | 圖形 |
|---|---:|---|
| A | 9 | 圓形 |
| B | 9 | 三角形 |
| C | 9 | 正方形 |
| D | 9 | 菱形 |
| E | 9 | 五邊形 |
| F | 8 | 六邊形 |

課程分組與紙本分堆可以不同，因為用途不同。

## 7. 工作流程

### 7.1 產生紙本

```text
Create assessment
  -> Select paper layout
  -> Select students
  -> Generate paper set
  -> Generate paper instances
  -> Generate page tokens
  -> Render PDF
  -> Print test page
  -> Mark as generated
```

### 7.2 印前測試

每次正式列印前：

1. 印一張測試頁。
2. 用 iPhone / Android 原生相機掃描。
3. 用系統 scanner UI 掃描。
4. 測試正常室內光、斜角、遠一點掃描。
5. 確認 token 導向正確 assessment。
6. 確認 QR 沒有被裁切。

### 7.3 發卷

1. 系統產生依紙本分堆排序的 PDF。
2. 助教依 A/B/C/D/E/F 分堆。
3. 發卷時讓學生確認姓名與學號。
4. 若拿錯卷，掃 QR 查詢。

### 7.4 收卷

可選擇兩種模式：

#### 模式 A：不掃收卷

只在登分時掃 QR。

優點：最簡單。  
缺點：無法即時知道缺漏。

#### 模式 B：收卷掃描

收卷時逐份掃 QR，標記 collected。

優點：可立即產生缺漏名單。  
缺點：現場多一個步驟。

第一版可以先支援 A，並預留 B。

### 7.5 登分

前置條件：TA **必須已登入**且為該課程 assistant 以上角色（grader 須被指派，見 data-model §6.4）。未登入狀態掃 QR → 導向登入頁；學生或任何未授權者無法藉 token 開啟任何頁面（system-architecture §4.2.1）。

```text
TA scans QR (already authenticated)
  -> System resolves token (auth + role + token status check)
  -> Shows student + assessment
  -> TA enters score
  -> System validates max score
  -> Save grade (gate chain: course lock -> grade lock -> threshold -> version)
  -> Create audit event (linked scan_event)
  -> Show next action
```

登分頁要顯示：

- 課程。
- 評量名稱。
- 學生姓名。
- 學號。
- 分組。
- 滿分。
- 目前是否已登分。
- 上次修改者與時間。

## 8. 錯誤處理

### 8.1 重複掃描

若已登分，顯示：

```text
此紙本已登分：88 / 100
最後修改：RegChien, 2026-06-29 15:20
選項：查看、修改、取消
```

覆寫既有成績需**明確確認**（非僅警告）。若成績已鎖定（T1 開啟），「修改」變為「申請修改／請老師解鎖」，走 data-model §8.3 改分申請流程。

### 8.2 Token 找不到

顯示：

- token 無效。
- 可能是舊紙本、被作廢、或掃描錯誤。
- 允許手動輸入 token（check digit 驗證失敗時**擋存**，見 §8.5）。

### 8.3 紙本已作廢或已被取代

token 錯誤需區分三種，各有專屬訊息：

- **無效**：token 不存在或格式錯誤 → 「token 無效，請重掃或手動輸入」。
- **已作廢（revoked）**：顯示作廢原因與時間 → 「此紙本已作廢：{reason}，請聯繫老師」。
- **已被補印取代（superseded）**：顯示新版本編號 → 「此紙本已被 v{n} 取代，請改用新版紙本」。

紙本 void 時不允許登分，除非 teacher override。

### 8.4 學期已鎖定

沿用舊系統邏輯：

- 鎖定後不可寫入成績。
- 需 teacher 解鎖。
- 解鎖需 audit。

### 8.5 併發與去重

1. **同裝置 debounce**：同一 payload 1.5 秒內重複掃描直接忽略（防手震重複觸發）。
2. **跨 session 重掃**：已登分的 token 再次掃描顯示 §8.1 對話框，覆寫需明確確認——確認是強制步驟，不是可略過的警告。
3. **兩 TA 併發**：optimistic lock（`grades.version`）。後寫者收到 409 衝突對話框，顯示對方姓名、分數、時間，選項：重載後重試／放棄。不允許靜默覆蓋。
4. **check digit 擋存**：token check digit 驗證失敗一律拒絕進入登分表單（現行 demo 僅警告仍放行，`papergrade-demo/app.js:437-443`，列為 demo 修正項）。
5. **server 冪等**：登分 POST 支援 Idempotency-Key，重送不產生重複 grade_event。
6. **多 QR 同框**：偵測到多個 QR 時警告並要求單一紙本入框。

### 8.6 補印與 token 生命週期

1. 重印／補印產生新 paper set 時，舊 set 的所有 token **自動**標記 `superseded`，`superseded_by` 指向對應新 token（data-model §7.4）。
2. 人工作廢（revoke）需 teacher 以上，必填原因；assistant 只能提出申請。
3. superseded / revoked token 被掃描時依 §8.3 顯示專屬錯誤，並寫入 `scan_events(action='resolve_superseded' | 'resolve_revoked')`。
4. 補考（makeup assessment）的紙本為獨立 paper set，token 綁定補考 assessment；可走 §12 臨時文件模式（Emergency Label 等）。

## 9. PDF 類型

### 9.1 Label Sheet

一張 A4 多個標籤，可貼到紙本。

### 9.2 Cover Sheet

每位學生一張封面，適合學習單或作業。

### 9.3 Booklet

整份考卷 PDF，每頁都已放 QR。

### 9.4 Roster Checklist

發卷或收卷用名單：

- 紙本分堆。
- 學號。
- 姓名。
- checkbox。
- token 短碼。

## 10. Future OMR Integration

第一版不做 OMR，但 QR 設計需支援未來：

- 每頁掃描歸檔。
- 答案卡頁辨識。
- OMR engine 讀取。
- 手動修正辨識結果。
- 匯入 grade。

可研究：

- OMRChecker。
- SDAPS。
- Auto Multiple Choice。
- Moodle Offline Quiz。


## 12. 臨時 Word / PDF 學習單模式

### 12.1 問題定義

老師可能在課前才提供學習單，且格式可能是 Word / DOCX、PDF、掃描 PDF、Google Docs / Drive 連結，甚至只是臨時要發的一張紙。PaperGrade 不應要求助教在課前重排版，也不應預設能安全地在原文件上 overlay QR。

此模式的目標是：不改原檔也能讓每份紙本可識別、可登分、可補救。

### 12.2 MVP 決策樹

```text
Step 1：老師給的是什麼？

PDF
  -> 進 Step 2

Word / DOCX
  -> 若老師已確認 PDF 版，請上傳 PDF
  -> 否則可轉 PDF preview
  -> 若時間不足，直接 label / cover fallback

Google Docs / Drive link
  -> 先下載 PDF 或 DOCX
  -> 權限不通時，直接 label / cover fallback

沒有檔案
  -> 產 QR label / cover only
```

```text
Step 2：距離上課還有多久？

< 15 分鐘
  -> Emergency Label Mode
  -> 不碰原 PDF / Word

15-30 分鐘
  -> Cover Sheet / Cover Strip Mode
  -> 可嘗試 first-page overlay，但必須 preview

> 30 分鐘
  -> 可嘗試 PDF overlay
  -> 若未來要掃描歸檔，才做 per-page overlay
```

```text
Step 3：用途是什麼？

只為登分
  -> 第一頁 QR / label 即可

需要收卷清點
  -> 第一頁 QR + roster checklist

需要掃描歸檔
  -> 每頁 QR

小組活動
  -> 小組 QR，不一定要每人 QR

正式考試
  -> 個人化 booklet + extra booklets + version / void
```

```text
Step 4：PDF 是否有安全空白區？

有明顯空白區
  -> overlay 可行

沒有空白區 / 不確定
  -> label / cover fallback

掃描版 PDF / 滿版 PDF
  -> 不 overlay 原頁
```

### 12.3 Emergency Label Mode

適用：課前 5 到 15 分鐘才收到文件。

輸入：

- course。
- assessment title。
- 學生範圍或分組。
- 紙本分堆排序。

輸出：

- A4 QR label sheet。
- roster checklist。
- manifest CSV。

label 必須包含：

- QR。
- human-readable token。
- 姓名。
- 學號。
- assessment code。
- stack code。
- stack index，例如 `A-03/09`。

此模式不修改老師原始文件。老師原學習單照常列印，QR label 可貼上、釘上或夾在第一頁。

### 12.4 Cover Sheet / Cover Strip Mode

適用：沒有標籤紙，或不想冒 overlay 風險。

輸出形式：

- 每位學生一張 cover sheet。
- 半頁封條。
- 1/3 頁封條。

優點：

- 不破壞原文件。
- 不需 Word/PDF 轉檔。
- 可快速個人化。

風險：

- 多用紙。
- cover sheet 與原學習單分離時會失去識別，因此建議裝訂、夾好或在原學習單也貼短碼。

### 12.5 PDF Overlay Mode

PDF overlay 是進階模式，不是臨時流程預設。

流程：

```text
Upload PDF
  -> inspect page size / rotation / encryption
  -> choose overlay position
  -> generate preview
  -> approve preview
  -> stamp QR
  -> output stamped PDF
  -> output manifest CSV
```

必須檢查：

1. PDF 是否加密或禁止修改。
2. PDF 是否全部 A4。
3. 是否有橫式或 rotation metadata。
4. QR 區域是否可能遮到內容。
5. overlay 後 QR 是否離紙邊至少 12-15 mm。
6. 是否需要每頁 QR，還是第一頁 QR 即可。

### 12.6 Word / DOCX Conversion Warning

Word / DOCX 不應作為直接 overlay 的主路線。若需要處理 Word：

1. 先轉成 PDF。
2. 轉換後 preview。
3. 以轉換後 PDF 作為正式版本。
4. 未 preview 不得大量列印。
5. 若中文字體、表格、圖片、文字框或分頁跑版，立即 fallback label / cover。

### 12.7 Source File Versioning

每次上傳或產生紙本時都要記錄：

- source filename。
- source file hash。
- uploaded_at。
- converted PDF file id。
- generation mode。
- source version no。

若老師臨時換新版檔案：

- 新檔案產生新的 source version。
- 舊 paper set 標記 superseded。
- 新 PDF 檔名與紙面都印版本，例如 `v2`。

### 12.8 Manifest CSV

所有 label、cover、overlay 輸出都必須產 manifest CSV：

```text
print_order
stack_code
stack_index
student_no
student_name
assessment_code
token
page_no
source_filename
source_file_hash
generation_mode
paper_instance_id
paper_page_id
```

manifest 同時作為 roster checklist 與 debug 依據。

### 12.9 臨時文件模式的反失敗規則

1. 小於 15 分鐘，不做 Word 轉 PDF overlay。
2. 沒有 preview approval，不大量列印 overlay 版本。
3. 滿版 PDF 或掃描 PDF，預設不 overlay 原頁。
4. label sheet 不是只有 QR，必須有人眼姓名、學號、token。
5. 若 label 可能貼錯，改用 cover sheet 或未綁定 token + 交卷後 match。
6. Google Drive 權限不通時，不卡流程，直接產 label / cover。
7. 正式考試才使用 per-page overlay；一般學習單預設 label / cover。

## 13. 參考資料

- Gradescope labeled printouts: https://guides.gradescope.com/hc/en-us/articles/23589009565709-Managing-Scans-for-Exam-Quiz-Assignments
- Crowdmark administered assessment: https://www.crowdmark.com/help/creating-an-administered-assessment/
- QR Code quiet zone: https://www.qrcode.com/en/howto/code.html
- QR Code error correction: https://www.qrcode.com/en/about/error_correction.html
- Moodle Offline Quiz: https://github.com/academic-moodle-cooperation/moodle-mod_offlinequiz
- Auto Multiple Choice: https://www.auto-multiple-choice.net/
- SDAPS: https://sdaps.org/
- OMRChecker: https://github.com/Udayraj123/OMRChecker
