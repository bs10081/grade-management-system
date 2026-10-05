/*
 * app.js — PaperGrade Demo logic
 * ------------------------------------------------------------------
 * Vanilla JS, no build step. Loads after data.js and the vendored
 * jsQR / qrcode-generator scripts. Organised top-to-bottom as:
 *   1. State + DOM helpers
 *   2. Storage (localStorage, namespaced per assessment)
 *   3. Tokens (mint, humanise, checksum, normalise)
 *   4. Paper instances (stack assignment + print order)
 *   5. Rendering (labels, manifest, recent scans, grade panel)
 *   6. Scanner (getUserMedia stream + jsQR frame loop)
 *   7. Scan handler (PGD gate, debounce, locked-assessment check)
 *   8. Grade entry (save / clear / undo, validation, beep)
 *   9. Exports (manifest CSV = spec §12.8, grades CSV)
 *  10. Wire-up + restore
 */
(function () {
  'use strict';

  const DATA = window.PaperGradeData;
  let A = DATA.assessment; // 可被 loadSession() 換成真實課堂評量（線性代數等）
  let ALPHABET = DATA.tokenAlphabet; // session 可自訂字元集（token 檢查碼用）
  const TOKEN_BODY_LEN = 6; // + 1 check char = 7-char token
  // 兩代 token 共存，由長度判別（7 → legacy、11 → current）。權威實作在
  // papergrade-web/lib/domain/token.ts，這裡必須逐位元等價，否則印出來的 QR 掃不進。
  // legacy 檢查碼用固定 31 字元集：已印好收回來的紙本用的就是它，
  // 不能被 session 帶進來的字元集改寫（那會讓舊紙本驗碼結果跟著變）。
  const LEGACY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  const CURRENT_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const CURRENT_BODY_LEN = 10; // + 1 check char = 11-char token
  const SCAN_DEBOUNCE_MS = 1500; // suppress same token re-fire (spec §6.5)
  const TOKEN_SPACE = Math.pow(ALPHABET.length, TOKEN_BODY_LEN);
  // Coprime to 31^6 (only prime factor of the space is 31, and this step
  // is not a multiple of 31), so printOrder -> token is a bijection.
  const TOKEN_STEP = 2654435761;
  const RECENT_LIMIT = 8;

  // ---- 1. State -----------------------------------------------------
  let paperInstances = [];
  const instanceByToken = new Map();
  let stream = null;
  let scanning = false;
  let rafId = 0;
  let lastScan = { value: '', at: 0 };
  let recentScans = [];
  let undoStack = [];
  let audioCtx = null;
  let currentPaper = null; // the instance shown in the grade panel

  const $ = (id) => document.getElementById(id);

  // ---- 2. Storage ---------------------------------------------------
  // 命名空間跟著「目前評量」走：換 session 就是換一組獨立成績檔，
  // 絕不會把線代的分數寫進管理學（反之亦然）。
  const K_INSTANCES = () => `papergrade:${A.id}:instances`;
  const K_GRADES = () => `papergrade:${A.id}:grades`;

  function loadGrades() {
    try { return JSON.parse(localStorage.getItem(K_GRADES()) || '{}'); }
    catch { return {}; }
  }
  function saveGrades(grades) {
    localStorage.setItem(K_GRADES(), JSON.stringify(grades));
  }

  // ---- 3. Tokens ----------------------------------------------------
  function hashString(s) {
    // FNV-1a, kept positive. Only used to derive a per-assessment offset.
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  function encodeBody(value) {
    let out = '';
    for (let i = 0; i < TOKEN_BODY_LEN; i++) {
      out = ALPHABET[value % ALPHABET.length] + out;
      value = Math.floor(value / ALPHABET.length);
    }
    return out;
  }

  // Position-weighted check char — catches single-character typos and most
  // adjacent transpositions when a TA retypes a token by hand (spec §8.2).
  // mint 路徑沿用 session 字元集（行為與舊版逐位元相同）。
  function checkChar(body) {
    let sum = 0;
    for (let i = 0; i < body.length; i++) {
      sum = (sum + ALPHABET.indexOf(body[i]) * (i + 1)) % ALPHABET.length;
    }
    return ALPHABET[sum];
  }

  // 驗碼用固定 31 字元集：舊紙本的檢查碼是照它印出來的，
  // 不能跟著 session 帶進來的字元集變，否則舊紙本驗碼結果會漂移。
  function legacyCheckChar(body) {
    let sum = 0;
    for (let i = 0; i < body.length; i++) {
      const value = LEGACY_ALPHABET.indexOf(body[i]);
      if (value < 0) return null;
      sum = (sum + value * (i + 1)) % LEGACY_ALPHABET.length;
    }
    return LEGACY_ALPHABET[sum];
  }

  // 廣義 Damm 檢查碼：GF(2^5)，不可約多項式 x^5 + x^2 + 1。
  // q(a,b) = x·(a XOR b) 是零對角線 Latin square，抓到所有單字元誤讀與
  // 相鄰對調。current 格式（11 字元）用它。
  function dammMultiplyByX(value) {
    return ((value << 1) & 0b11111) ^ ((value & 0b10000) ? 0b00101 : 0);
  }

  function dammCheckChar(body) {
    let interim = 0;
    for (const character of body) {
      const value = CURRENT_ALPHABET.indexOf(character);
      if (value < 0) return null;
      interim = dammMultiplyByX(interim ^ value);
    }
    return CURRENT_ALPHABET[interim];
  }

  const saltFor = (assessmentId) => hashString(assessmentId) % TOKEN_SPACE;
  let salt = saltFor(A.id);
  // Fingerprint of the seed data. If data.js is edited (roster / stacks /
  // maxScore), this changes and invalidates the cached instances on reload —
  // otherwise we'd silently serve stale labels/tokens (and orphan grades,
  // since printOrder shifts move every downstream token).
  const DATA_VERSION = hashString(JSON.stringify({ r: DATA.roster, s: DATA.stacks, m: A.maxScore }));

  function mintToken(printOrder) {
    const value = (salt + (printOrder * TOKEN_STEP) % TOKEN_SPACE) % TOKEN_SPACE;
    const body = encodeBody(value);
    return body + checkChar(body);
  }

  function humanCode(token) {
    // 7 chars -> "ABC-DEF-G"; 11 chars -> "ABC-DEF-GHI-JK"
    if (token.length === CURRENT_BODY_LEN + 1) {
      return `${token.slice(0, 3)}-${token.slice(3, 6)}-${token.slice(6, 9)}-${token.slice(9)}`;
    }
    return `${token.slice(0, 3)}-${token.slice(3, 6)}-${token.slice(6)}`;
  }

  // Returns { token, validCheck } from any raw scan / manual input.
  function normalizeToken(raw) {
    let t = String(raw || '').trim().toUpperCase();
    if (t.startsWith('PGD:')) t = t.slice(4);
    t = t.replace(/[^0-9A-Z]/g, ''); // drop hyphens, spaces, etc.
    let validCheck = null;
    if (t.length === TOKEN_BODY_LEN + 1) {
      const expected = legacyCheckChar(t.slice(0, TOKEN_BODY_LEN));
      validCheck = expected !== null && expected === t.slice(-1);
    } else if (t.length === CURRENT_BODY_LEN + 1) {
      const expected = dammCheckChar(t.slice(0, CURRENT_BODY_LEN));
      validCheck = expected !== null && expected === t.slice(-1);
    }
    return { token: t, validCheck };
  }

  // ---- 4. Paper instances ------------------------------------------
  // Assign each roster row to a stack (A–F) by filling stacks to their
  // target sizes in print order, so the manifest's print_order + stack_*
  // can rebuild the physical print run (data-model §10.6 rule 6).
  function buildInstances() {
    const stacks = DATA.stacks;
    paperInstances = [];
    instanceByToken.clear();

    let stackIdx = 0;
    let withinStack = 0;
    DATA.roster.forEach((s, i) => {
      // advance to next stack once the current one hits its target
      while (stackIdx < stacks.length - 1 && withinStack >= stacks[stackIdx].target) {
        stackIdx++;
        withinStack = 0;
      }
      const stack = stacks[stackIdx];
      withinStack++;

      const printOrder = i + 1;
      const token = mintToken(printOrder);
      const inst = {
        // identity
        paperInstanceId: `pi-${A.id}-${String(printOrder).padStart(3, '0')}`,
        paperPageId: `pp-${A.id}-${String(printOrder).padStart(3, '0')}-1`,
        token,
        humanCode: humanCode(token),
        payload: `PGD:${token}`, // the ONLY thing the QR encodes
        pageNo: 1,
        // print / stack ordering
        printOrder,
        stackCode: stack.code,
        stackIndex: withinStack,
        stackSize: stack.target,
        stackShape: stack.shape,
        stackShapeName: stack.shapeName,
        // student (printed as human-readable text, NOT in the QR)
        studentNo: s.studentNo,
        studentName: s.name,
        department: s.department,
        studentNote: s.note || '',
        // assessment
        assessmentId: A.id,
        assessmentCode: A.code,
        assessmentTitle: A.title,
        courseName: A.courseName,
        maxScore: A.maxScore,
        generationMode: A.generationMode,
      };
      paperInstances.push(inst);
      instanceByToken.set(token, inst);
    });

    localStorage.setItem(K_INSTANCES(), JSON.stringify({ version: DATA_VERSION, instances: paperInstances }));
  }

  // ---- 4b. Session mode（真實課堂：載入產生器輸出的 papergrade-session-v1）---
  // 產生器已把 token 內嵌在 session 檔裡，掃描器直接採用，
  // 因此「列印出來的 QR」與「掃描器接受的 token」必然一致，不必自己 mint。
  let activeSession = null; // 目前載入的 session；null = demo 模式
  function buildInstancesFromSession(sess) {
    const stacks = sess.stacks;
    paperInstances = [];
    instanceByToken.clear();

    sess.roster.forEach((s, i) => {
      let stackIdx = 0, withinStack = 0;
      for (let k = 0; k <= i; k++) {
        if (withinStack >= stacks[stackIdx].target && stackIdx < stacks.length - 1) {
          stackIdx++; withinStack = 0;
        }
        withinStack++;
      }
      const stack = stacks[stackIdx];
      const printOrder = i + 1;
      const token = String(sess.tokens[i] || '').toUpperCase();
      if (!token) throw new Error(`session tokens[${i}] 缺失`);
      const inst = {
        paperInstanceId: `pi-${sess.assessment.id}-${String(printOrder).padStart(3, '0')}`,
        paperPageId: `pp-${sess.assessment.id}-${String(printOrder).padStart(3, '0')}-1`,
        token,
        humanCode: humanCode(token),
        payload: `PGD:${token}`,
        pageNo: 1,
        printOrder,
        stackCode: stack.code,
        stackIndex: withinStack,
        stackSize: stack.target,
        stackShape: stack.shape,
        stackShapeName: stack.shapeName,
        studentNo: s.studentNo,
        studentName: s.name,
        department: s.department || '',
        studentNote: s.note || '',
        assessmentId: sess.assessment.id,
        assessmentCode: sess.assessment.code,
        assessmentTitle: sess.assessment.title,
        courseName: sess.assessment.courseName,
        maxScore: sess.assessment.maxScore,
        generationMode: sess.assessment.generationMode,
      };
      paperInstances.push(inst);
      instanceByToken.set(token, inst);
    });
    localStorage.setItem(K_INSTANCES(), JSON.stringify({
      version: sessionVersion(sess), instances: paperInstances,
    }));
  }

  function sessionVersion(sess) {
    return hashString(JSON.stringify({
      a: sess.assessment, r: sess.roster, s: sess.stacks, t: sess.tokens,
    })) >>> 0;
  }

  // 載入一份 session：換評量 → 換 instances → 換成績命名空間。
  function loadSession(sess) {
    if (!sess || sess.schemaVersion !== 'papergrade-session-v1') {
      throw new Error('不是 papergrade-session-v1 檔案');
    }
    const a = sess.assessment;
    if (!a || !a.id || !a.code || !a.maxScore) throw new Error('assessment 欄位不完整');
    if (!Array.isArray(sess.roster) || !sess.roster.length) throw new Error('roster 是空的');
    if (!Array.isArray(sess.tokens) || sess.tokens.length !== sess.roster.length) {
      throw new Error(`tokens(${(sess.tokens || []).length}) 與 roster(${sess.roster.length}) 人數不符`);
    }
    if (!Array.isArray(sess.stacks) || !sess.stacks.length) throw new Error('stacks 是空的');
    // 兩代字元集長度不同（legacy 31、current 32）。驗碼走固定字元集、由長度判別，
    // 所以這裡只要求 session 聲明的是其中一代；current 的 token 直接內嵌在
    // session 裡，掃描器不必自己 mint，mint 路徑維持 legacy 字元集。
    const format = sess.tokenFormat || 'legacy';
    if (format !== 'current' && format !== 'legacy') {
      throw new Error(`tokenFormat 不認識：${sess.tokenFormat}`);
    }
    const expectedLen = format === 'current' ? CURRENT_ALPHABET.length : LEGACY_ALPHABET.length;
    if (sess.tokenAlphabet && sess.tokenAlphabet.length !== expectedLen) {
      throw new Error(`tokenAlphabet 長度 ${sess.tokenAlphabet.length} != ${expectedLen}（${format}）`);
    }
    const expectedTokenLen = format === 'current' ? CURRENT_BODY_LEN + 1 : TOKEN_BODY_LEN + 1;
    if (sess.tokens[0].length !== expectedTokenLen) {
      throw new Error(`token 長度 ${sess.tokens[0].length} != ${expectedTokenLen}（${format}）`);
    }

    A = {
      id: a.id, courseName: a.courseName, courseCode: a.courseCode,
      code: a.code, title: a.title, maxScore: a.maxScore,
      generationMode: a.generationMode || 'session',
      paperRequired: a.paperRequired !== false,
      lessonDate: a.lessonDate || '', room: a.room || '',
    };
    if (sess.tokenAlphabet) ALPHABET = sess.tokenAlphabet;
    salt = saltFor(A.id);
    activeSession = sess;

    buildInstancesFromSession(sess);
    renderAll();
    $('gradePanel').innerHTML = '<p class="muted">已載入課堂 session。掃描或手動輸入 token 開始登分。</p>';
    currentPaper = null;
    recentScans = [];
    renderRecent();
    refreshUndoBtn();
    setStatus(`已載入：${A.courseName} ${A.code} ${A.title}｜${paperInstances.length} 份紙本`, 'ok');
    return paperInstances.length;
  }

  function restoreInstances() {
    try {
      const saved = JSON.parse(localStorage.getItem(K_INSTANCES()) || 'null');
      // Only reuse the cache if it matches the current data.js fingerprint.
      if (saved && saved.version === DATA_VERSION && Array.isArray(saved.instances) && saved.instances.length) {
        paperInstances = saved.instances;
        instanceByToken.clear();
        paperInstances.forEach((p) => instanceByToken.set(p.token, p));
        return true;
      }
    } catch { /* fall through */ }
    return false;
  }

  // ---- 5. Rendering -------------------------------------------------
  function qrSvg(payload) {
    // EC level Q (spec §5: black-on-white, survives photocopy). margin = 4
    // modules = the spec §5.1 quiet zone. scalable:true emits a viewBox-only
    // SVG so it stays crisp at any print size (spec §5.4: vector / high-res,
    // never JPEG).
    const qr = qrcode(0, 'Q');
    qr.addData(payload);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
  }

  function renderAll() {
    renderLabels();
    renderManifest();
    renderRecent();
    renderStats();
  }

  function renderStats() {
    const grades = loadGrades();
    const done = paperInstances.filter((p) => grades[p.token] != null).length;
    const el = $('statLine');
    if (el) el.textContent = `${A.courseName}｜${A.code} ${A.title}｜${paperInstances.length} 份紙本，已登分 ${done}／${paperInstances.length}`;
  }

  function renderLabels() {
    const el = $('labelSheet');
    el.innerHTML = '';
    for (const p of paperInstances) {
      const card = document.createElement('div');
      card.className = 'label-card';
      const stackBadge = `${p.stackCode}-${String(p.stackIndex).padStart(2, '0')}/${String(p.stackSize).padStart(2, '0')}`;
      card.innerHTML = `
        <div class="qr" role="img" aria-label="QR ${escapeAttr(p.humanCode)}">${qrSvg(p.payload)}</div>
        <div class="label-body">
          <div class="label-head">
            <span class="label-course">${escapeHtml(A.courseCode)} · ${escapeHtml(p.assessmentCode)}</span>
            <span class="stack-badge"><span class="stack-shape">${p.stackShape}</span>${stackBadge}</span>
          </div>
          <div class="label-name"><b>${escapeHtml(p.studentName)}</b> <span class="muted">${escapeHtml(p.studentNo)}</span></div>
          <div class="muted label-assess">${escapeHtml(p.assessmentTitle)}</div>
          <div class="token">${escapeHtml(p.humanCode)}</div>
          <div class="label-foot">QR 僅供登分掃描，請勿在此區書寫</div>
        </div>`;
      el.appendChild(card);
    }
  }

  function renderManifest() {
    const grades = loadGrades();
    const body = $('manifestBody');
    body.innerHTML = '';
    for (const p of paperInstances) {
      const g = grades[p.token];
      const tr = document.createElement('tr');
      const status = g
        ? `<span class="pill ok">graded</span>`
        : `<span class="pill warn">pending</span>`;
      tr.innerHTML = `
        <td>${p.printOrder}</td>
        <td><span class="stack-shape">${p.stackShape}</span>${p.stackCode}-${p.stackIndex}/${p.stackSize}</td>
        <td class="token">${escapeHtml(p.humanCode)}</td>
        <td>${escapeHtml(p.studentNo)}</td>
        <td>${escapeHtml(p.studentName)}${p.studentNote ? ` <span class="muted">（${escapeHtml(p.studentNote)}）</span>` : ''}</td>
        <td class="score-cell">${g ? g.score : ''}</td>
        <td>${status}</td>`;
      tr.style.cursor = 'pointer';
      tr.title = '點一下手動帶入此 token';
      tr.onclick = () => resolveScan(p.payload, 'manifest');
      body.appendChild(tr);
    }
  }

  function renderRecent() {
    const el = $('recentList');
    if (!el) return;
    if (!recentScans.length) {
      el.innerHTML = '<li class="muted">尚無掃描紀錄</li>';
      return;
    }
    el.innerHTML = recentScans.map((r) => {
      const cls = r.kind === 'ok' ? 'ok' : r.kind === 'dup' ? 'warn' : 'bad';
      const time = new Date(r.at).toLocaleTimeString();
      return `<li><span class="pill ${cls}">${escapeHtml(r.label)}</span> <span class="muted">${time}</span></li>`;
    }).join('');
  }

  function pushRecent(label, kind) {
    recentScans.unshift({ label, kind, at: Date.now() });
    recentScans = recentScans.slice(0, RECENT_LIMIT);
    renderRecent();
  }

  // ---- 6. Scanner ---------------------------------------------------
  // Safari DOES support getUserMedia — but only in a secure context. Over
  // http://<LAN-IP> (the usual way you'd open this on a phone) Safari/iOS make
  // navigator.mediaDevices undefined, which looks like "Safari doesn't support
  // getUserMedia". So we diagnose the real cause instead of blaming the browser.
  function getUserMediaShim(constraints) {
    const md = navigator.mediaDevices;
    if (md && md.getUserMedia) return md.getUserMedia(constraints);
    // Legacy/prefixed path for old WebViews (callback-style → promisify).
    const legacy = navigator.getUserMedia || navigator.webkitGetUserMedia || navigator.mozGetUserMedia;
    if (legacy) return new Promise((res, rej) => legacy.call(navigator, constraints, res, rej));
    return Promise.reject(Object.assign(new Error('getUserMedia unavailable'), { name: 'NotSupportedError' }));
  }

  // Try progressively looser constraints so a missing rear camera (laptops) or
  // an over-constrained device still yields a stream instead of failing.
  async function acquireStream(deviceId) {
    const tries = deviceId
      ? [{ video: { deviceId: { exact: deviceId } }, audio: false }]
      : [
          { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
          { video: { facingMode: 'environment' }, audio: false },
          { video: true, audio: false },
        ];
    let lastErr;
    for (const c of tries) {
      try { return await getUserMediaShim(c); }
      catch (e) {
        lastErr = e;
        // Permission / security failures won't be fixed by looser constraints.
        if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) throw e;
      }
    }
    throw lastErr;
  }

  function cameraErrorMessage(err) {
    const n = err && err.name;
    if (n === 'NotAllowedError' || n === 'SecurityError')
      return '相機權限被拒。請在網址列或瀏覽器設定允許此網站使用相機後重試（或用下方手動 token）。';
    if (n === 'NotFoundError' || n === 'OverconstrainedError')
      return '找不到可用的相機。請確認裝置有相機，或改用手動 token。';
    if (n === 'NotReadableError')
      return '相機被其他程式佔用（另一個分頁 / App / 視訊軟體）。請關閉後重試。';
    if (n === 'NotSupportedError')
      return '此環境沒有相機 API（可能是 App 內建瀏覽器 / 舊版 WebView）。請改用 Safari 或 Chrome 開啟，或用手動 token。';
    return '相機開啟失敗：' + escapeHtml((err && err.message) || String(err)) + '（可改用手動 token）。';
  }

  async function startScanner(deviceId) {
    // Root cause #1 of "Safari 不支援 getUserMedia": insecure context.
    if (!window.isSecureContext) {
      setStatus(
        `相機需要安全環境（HTTPS）。目前是 <b>${escapeHtml(location.origin)}</b>，` +
        `Safari / iOS 在非 HTTPS（例如用區網 IP 開）下會把相機 API 關掉。` +
        `請改用 HTTPS：在 demo 目錄執行 <span class="token">python3 serve.py</span>，` +
        `手機改開 <span class="token">https://&lt;你的IP&gt;:5173</span>（詳見 README）。先用下方手動 token 也可以。`,
        'bad');
      return;
    }
    if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
        !(navigator.getUserMedia || navigator.webkitGetUserMedia)) {
      setStatus(cameraErrorMessage({ name: 'NotSupportedError' }), 'bad');
      return;
    }
    const video = $('video');
    // Belt-and-suspenders for iOS inline autoplay (set in JS too, not just HTML).
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.muted = true;
    try {
      stream = await acquireStream(deviceId);
      video.srcObject = stream;
      // iOS Safari needs an explicit play() after srcObject.
      await video.play();
      scanning = true;
      $('startScanBtn').disabled = true;
      $('stopScanBtn').disabled = false;
      setStatus('相機已開啟，正在連續掃描 PGD QR…', 'ok');
      await populateCameras();
      scanLoop();
    } catch (err) {
      setStatus(cameraErrorMessage(err), 'bad');
    }
  }

  function stopScanner() {
    scanning = false;
    // Reset the debounce so a fresh session re-accepts the first code even if
    // it's the same QR scanned within the suppression window before stopping.
    lastScan = { value: '', at: 0 };
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (stream) stream.getTracks().forEach((t) => t.stop()); // release camera
    stream = null;
    const video = $('video');
    if (video) video.srcObject = null;
    $('startScanBtn').disabled = false;
    $('stopScanBtn').disabled = true;
    setStatus('相機已停止。', 'warn');
  }

  async function populateCameras() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === 'videoinput');
      const sel = $('cameraSelect');
      if (!sel || cams.length < 2) { if (sel) sel.hidden = true; return; }
      sel.hidden = false;
      const current = stream && stream.getVideoTracks()[0] && stream.getVideoTracks()[0].getSettings().deviceId;
      sel.innerHTML = cams.map((c, i) =>
        `<option value="${c.deviceId}" ${c.deviceId === current ? 'selected' : ''}>${escapeHtml(c.label || ('相機 ' + (i + 1)))}</option>`
      ).join('');
    } catch { /* enumerateDevices may be blocked; ignore */ }
  }

  function scanLoop() {
    if (!scanning) return;
    const video = $('video');
    const canvas = $('scanCanvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (video.readyState === video.HAVE_ENOUGH_DATA && window.jsQR) {
      const w = video.videoWidth, h = video.videoHeight;
      if (w && h) {
        canvas.width = w; canvas.height = h;
        ctx.drawImage(video, 0, 0, w, h);
        const img = ctx.getImageData(0, 0, w, h);
        const code = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
        if (code && code.data) handleScan(code.data, 'camera');
      }
    }
    rafId = requestAnimationFrame(scanLoop);
  }

  // ---- 7. Scan handler ---------------------------------------------
  function handleScan(raw, source) {
    const now = Date.now();
    // Debounce: same payload within the window is the same physical QR
    // still in frame — ignore so we don't re-fire 60×/sec (spec §6.5).
    if (raw === lastScan.value && now - lastScan.at < SCAN_DEBOUNCE_MS) return;
    lastScan = { value: raw, at: now };
    resolveScan(raw, source);
  }

  // Locked-assessment gate (MVP #12): only PGD tokens minted for THIS
  // assessment are accepted. Anything else is ignored with a soft warning —
  // we never navigate anywhere, never touch a foreign payload.
  function resolveScan(raw, source) {
    const text = String(raw || '');
    if (!text.toUpperCase().startsWith('PGD:')) {
      setStatus('掃到非 PaperGrade QR，已忽略：' + escapeHtml(text.slice(0, 48)), 'warn');
      pushRecent('非 PaperGrade', 'bad');
      return;
    }
    const { token, validCheck } = normalizeToken(text);
    const inst = instanceByToken.get(token);
    if (!inst) {
      setStatus(`此 token 不屬於本次評量或不存在（locked mode）：${escapeHtml(humanCode(token) || token)}`, 'bad');
      pushRecent('非本評量 token', 'bad');
      return;
    }
    if (validCheck === false) {
      setStatus('注意：token 檢查碼不符，可能輸入有誤，但仍找到對應紙本。', 'warn');
    }
    const grades = loadGrades();
    const dup = grades[token] != null;
    beep(dup ? 'dup' : 'ok');
    if (navigator.vibrate) navigator.vibrate(dup ? [40, 40, 40] : 60);
    showGradePanel(inst);
    if (dup) {
      setStatus(`已登分：${escapeHtml(inst.studentName)} ${grades[token].score}/${inst.maxScore}（可修改）`, 'warn');
      pushRecent(`${inst.studentName}·重複`, 'dup');
    } else {
      setStatus(`已定位：${escapeHtml(inst.studentName)}（${inst.stackCode}-${inst.stackIndex}）請輸入分數`, 'ok');
      pushRecent(inst.studentName, 'ok');
    }
  }

  // ---- 8. Grade entry ----------------------------------------------
  function showGradePanel(p) {
    currentPaper = p;
    const grades = loadGrades();
    const existing = grades[p.token];
    const panel = $('gradePanel');
    panel.innerHTML = `
      <div class="row spread">
        <span class="pill ${existing ? 'warn' : 'ok'}">${existing ? '已登分 · 修改會覆蓋' : '待登分'}</span>
        <span class="token">${escapeHtml(p.humanCode)}</span>
      </div>
      <div class="gp-name">${escapeHtml(p.studentName)} <span class="muted">${escapeHtml(p.studentNo)}</span></div>
      ${p.studentNote ? `<div class="gp-note">📌 ${escapeHtml(p.studentNote)}</div>` : ''}
      <div class="muted">${escapeHtml(p.courseName)} · ${escapeHtml(p.assessmentTitle)}</div>
      <div class="gp-meta">
        <span>紙本分堆 <b>${p.stackShape} ${p.stackCode}-${p.stackIndex}/${p.stackSize}</b></span>
        <span>滿分 <b>${p.maxScore}</b></span>
      </div>
      <label for="scoreInput">分數</label>
      <input id="scoreInput" type="number" inputmode="decimal" min="0" max="${p.maxScore}" step="0.5"
             value="${existing ? existing.score : ''}" placeholder="0 – ${p.maxScore}" autocomplete="off" />
      <label for="noteInput" class="mt">備註（可略過）</label>
      <input id="noteInput" value="${existing ? escapeAttr(existing.note || '') : ''}" placeholder="例如：遲交、補登" autocomplete="off" />
      <div class="row mt">
        <button id="saveGradeBtn">儲存（Enter）</button>
        <button class="ghost" id="clearCurrentBtn">清除這筆</button>
      </div>
      ${existing ? `<div class="status warn mt">上次儲存：${new Date(existing.savedAt).toLocaleString()}（${escapeHtml(existing.actor || 'demo-ta')}）</div>` : ''}
    `;
    const scoreInput = $('scoreInput');
    scoreInput.focus();
    scoreInput.select();
    const save = () => saveGrade(p);
    $('saveGradeBtn').onclick = save;
    scoreInput.onkeydown = (e) => { if (e.key === 'Enter') save(); };
    $('noteInput').onkeydown = (e) => { if (e.key === 'Enter') save(); };
    $('clearCurrentBtn').onclick = () => clearGrade(p);
  }

  function saveGrade(p) {
    const raw = $('scoreInput').value;
    const score = Number(raw);
    if (raw === '' || !Number.isFinite(score) || score < 0 || score > p.maxScore) {
      setStatus(`分數必須是 0 到 ${p.maxScore} 之間的數字。`, 'bad');
      $('scoreInput').focus();
      return;
    }
    const grades = loadGrades();
    const prev = grades[p.token] || null;
    grades[p.token] = {
      score,
      note: $('noteInput').value.trim(),
      status: 'normal',
      savedAt: new Date().toISOString(),
      actor: 'demo-ta',
      token: p.token,
      studentNo: p.studentNo,
      assessmentId: p.assessmentId,
    };
    saveGrades(grades);
    undoStack.push({ token: p.token, prev });
    beep('save');
    renderManifest();
    renderStats();
    renderRecent();
    setStatus(`已儲存 ${escapeHtml(p.studentName)}：${score}/${p.maxScore}。可繼續掃描下一份。`, 'ok');
    refreshUndoBtn();
    $('scoreInput').blur();
  }

  function clearGrade(p) {
    const grades = loadGrades();
    const prev = grades[p.token] || null;
    if (!prev) return;
    delete grades[p.token];
    saveGrades(grades);
    undoStack.push({ token: p.token, prev });
    showGradePanel(p);
    renderManifest();
    renderStats();
    refreshUndoBtn();
    setStatus(`已清除 ${escapeHtml(p.studentName)} 的成績。`, 'warn');
  }

  function undoLast() {
    const action = undoStack.pop();
    if (!action) return;
    const grades = loadGrades();
    if (action.prev) grades[action.token] = action.prev;
    else delete grades[action.token];
    saveGrades(grades);
    renderManifest();
    renderStats();
    if (currentPaper && currentPaper.token === action.token) showGradePanel(currentPaper);
    refreshUndoBtn();
    const inst = instanceByToken.get(action.token);
    setStatus(`已還原${inst ? '：' + escapeHtml(inst.studentName) : ''}。`, 'warn');
  }

  function refreshUndoBtn() {
    const btn = $('undoBtn');
    if (btn) btn.disabled = undoStack.length === 0;
  }

  // ---- short success/duplicate beep (Should-have #7) ----------------
  function beep(kind) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain); gain.connect(audioCtx.destination);
      const freq = kind === 'dup' ? 380 : kind === 'save' ? 880 : 660;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.06, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.12);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.12);
    } catch { /* audio not available; non-fatal */ }
  }

  // ---- 9. Exports ---------------------------------------------------
  // Manifest CSV — exact column order from qr-paper-workflow §12.8, so the
  // print run can be reconstructed even without the DB (data-model §10.6).
  function exportManifestCsv() {
    const headers = [
      'print_order', 'stack_code', 'stack_index', 'student_no', 'student_name',
      'assessment_code', 'token', 'page_no', 'source_filename', 'source_file_hash',
      'generation_mode', 'paper_instance_id', 'paper_page_id',
    ];
    const rows = paperInstances.map((p) => [
      p.printOrder, p.stackCode, p.stackIndex, p.studentNo, p.studentName,
      p.assessmentCode, p.token, p.pageNo,
      '', // source_filename — emergency_label_sheet has no source file
      'no_source_file', // source_file_hash sentinel (spec §10.6 rule 1)
      p.generationMode, p.paperInstanceId, p.paperPageId,
    ]);
    downloadCsv('papergrade-manifest.csv', headers, rows);
  }

  // Grades CSV (Should-have #6) — the scored results for import elsewhere.
  function exportGradesCsv() {
    const grades = loadGrades();
    const headers = ['student_no', 'student_name', 'assessment_code', 'token', 'score', 'max_score', 'status', 'note', 'graded_at'];
    const rows = paperInstances.map((p) => {
      const g = grades[p.token];
      return [
        p.studentNo, p.studentName, p.assessmentCode, p.token,
        g ? g.score : '', p.maxScore, g ? g.status : 'pending',
        g ? g.note : '', g ? g.savedAt : '',
      ];
    });
    downloadCsv('papergrade-grades.csv', headers, rows);
  }

  function downloadCsv(filename, headers, rows) {
    const csv = [headers, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    // Prepend a UTF-8 BOM so Excel opens Chinese names correctly.
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // ---- utilities ----------------------------------------------------
  function csvCell(v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }
  function escapeAttr(s) { return escapeHtml(s).replace(/`/g, '&#96;'); }
  function setStatus(msg, kind) {
    const el = $('scanStatus');
    el.className = 'status ' + (kind || '');
    el.innerHTML = msg;
  }

  // ---- 10. Wire-up + restore ---------------------------------------
  function regenerate() {
    if (activeSession) {
      // session 模式：重建同一批學習單（token 來自 session，與列印 QR 一致），
      // 絕不能切回 demo 內建評量——那會讓掃描器認不得已印出的紙本。
      buildInstancesFromSession(activeSession);
      renderAll();
      setStatus(`已重新產生：${A.courseName} ${A.code}｜${paperInstances.length} 份（與列印版一致）`, 'ok');
      return;
    }
    if (A.id !== DATA.assessment.id && paperInstances.length) {
      // 頁面重載後從 localStorage 還原的 session 狀態（沒有 session 物件）：
      // 保留目前這批，不切回 demo。
      renderAll();
      setStatus(`已重新產生：${A.courseName} ${A.code}｜${paperInstances.length} 份（與列印版一致）`, 'ok');
      return;
    }
    buildInstances();
    renderAll();
    setStatus('已重新產生 paper set 與 QR label。', 'ok');
  }

  function resetGrades() {
    saveGrades({});
    undoStack = [];
    recentScans = [];
    currentPaper = null;
    refreshUndoBtn();
    renderAll();
    $('gradePanel').innerHTML = '<p class="muted">成績已清除。掃描或手動輸入 token 開始登分。</p>';
    setStatus('已清除全部成績。', 'warn');
  }

  function init() {
    if (!restoreInstances()) buildInstances();
    renderAll();
    refreshUndoBtn();

    $('regenBtn').onclick = regenerate;
    $('resetBtn').onclick = resetGrades;
    $('startScanBtn').onclick = () => startScanner();
    $('stopScanBtn').onclick = stopScanner;
    $('undoBtn').onclick = undoLast;
    $('exportManifestBtn').onclick = exportManifestCsv;
    $('exportGradesBtn').onclick = exportGradesCsv;
    $('printBtn').onclick = () => window.print();
    $('manualResolveBtn').onclick = () => manualResolve();
    $('manualToken').onkeydown = (e) => { if (e.key === 'Enter') manualResolve(); };

    // ---- session 載入（檔案選取 / ?session= 自動載入）----
    const setSessStatus = (msg, kind) => {
      const el = $('sessionStatus');
      if (el) { el.className = 'status ' + (kind || ''); el.innerHTML = msg; }
    };
    const applySession = (obj, label) => {
      try {
        const n = loadSession(obj);
        setSessStatus(`已載入 <b>${escapeHtml(label)}</b>：${escapeHtml(A.courseName)} ${escapeHtml(A.code)} ${escapeHtml(A.title)}｜${n} 份紙本｜評量 ID <span class="token">${escapeHtml(A.id)}</span>`, 'ok');
        return true;
      } catch (err) {
        setSessStatus('載入失敗：' + escapeHtml((err && err.message) || String(err)), 'bad');
        return false;
      }
    };
    $('loadSessionBtn').onclick = async () => {
      const f = $('sessionFile').files && $('sessionFile').files[0];
      if (!f) { setSessStatus('請先選擇 papergrade-session_*.json 檔案。', 'warn'); return; }
      try { applySession(JSON.parse(await f.text()), f.name); }
      catch (e) { setSessStatus('檔案不是有效 JSON：' + escapeHtml(e.message), 'bad'); }
    };
    $('backToDemoBtn').onclick = () => {
      A = DATA.assessment;
      ALPHABET = DATA.tokenAlphabet;
      salt = saltFor(A.id);
      activeSession = null;
      if (!restoreInstances()) buildInstances();
      renderAll();
      currentPaper = null;
      $('gradePanel').innerHTML = '<p class="muted">已回到 Demo 評量。</p>';
      setSessStatus('已回到內建 Demo 評量。', 'warn');
    };

    const qs = new URLSearchParams(location.search).get('session');
    if (qs) {
      fetch(qs).then((r) => r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`)))
        .then((obj) => applySession(obj, qs))
        .catch((e) => setSessStatus(`自動載入 ${escapeHtml(qs)} 失敗：${escapeHtml(e.message)}`, 'bad'));
    }

    const sel = $('cameraSelect');
    if (sel) sel.onchange = () => { stopScanner(); startScanner(sel.value); };

    // Demo helpers to exercise the locked-assessment guard without a printer:
    const foreign = $('foreignBtn');
    if (foreign) foreign.onclick = () => handleScan('PGD:ZZZ999X', 'demo');
    const nonpg = $('nonPgBtn');
    if (nonpg) nonpg.onclick = () => handleScan('https://example.com/evil', 'demo');
  }

  function manualResolve() {
    const v = $('manualToken').value;
    if (!v.trim()) return;
    // Manual entry: accept bare token or full PGD: payload.
    const payload = v.toUpperCase().includes('PGD:') ? v : `PGD:${v}`;
    resolveScan(payload, 'manual');
  }

  // expose a tiny surface for quick console/debugging + tests
  window.PaperGrade = { buildInstances, mintToken, normalizeToken, loadSession, get instances() { return paperInstances; }, get assessment() { return A; } };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
