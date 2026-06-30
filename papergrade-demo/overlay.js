/*
 * overlay.js — PaperGrade PDF Overlay Mode (spec qr-paper-workflow §12.5)
 * ------------------------------------------------------------------
 * Upload a worksheet PDF → stamp each student's QR (+ human-readable label)
 * onto a copy of it → output one combined, personalised PDF print run, plus
 * a manifest CSV. ENTIRELY client-side (pdf-lib, MIT) — the uploaded PDF and
 * the student data never leave the browser.
 *
 * Two design choices worth knowing (see docs/claude-code-mvp-research-notes.md):
 *   1. Client-side pdf-lib keeps the demo backend-free. Production should use
 *      server-side pypdf + ReportLab (the QR-overlay path in the research notes).
 *   2. The "stamp" is a <canvas> sticker (QR + name + 學號 + token) rasterised
 *      to PNG. Canvas renders the Chinese name via the system font, so we avoid
 *      embedding a multi-MB CJK font into the PDF (PDF standard fonts are
 *      Latin-only). This mirrors the physical "QR label you stick on the sheet".
 *
 * Spec compliance:
 *   - generation_mode = first_page_overlay | per_page_overlay (data-model §10.5)
 *   - overlay requires PREVIEW APPROVAL before mass output (data-model §10.6 #4)
 *   - manifest binds the real source_filename + source_file_hash (§10.6 #1)
 *   - QR kept ≥ a configurable margin from the paper edge (§12.5 check 5)
 */
(function () {
  'use strict';

  const MM_TO_PT = 72 / 25.4; // PDF user space is 72 points per inch
  const A4 = { w: 595.28, h: 841.89 }; // points

  let baseBytes = null;   // ArrayBuffer of the uploaded PDF
  let baseName = '';
  let baseHash = '';      // sha-256 hex (or fnv fallback)
  let baseInfo = null;    // { pageCount, sizes, encrypted, rotated, allA4 }

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function instances() {
    return (window.PaperGrade && window.PaperGrade.instances) || [];
  }
  function selectedInstances() {
    const n = Number($('ovScope').value) || 5;
    return instances().slice(0, n);
  }
  function setStatus(msg, kind) {
    const el = $('ovStatus');
    el.className = 'status ' + (kind || '');
    el.innerHTML = msg;
  }

  // ---- file hash (source_file_hash) --------------------------------
  async function hashBytes(buf) {
    try {
      if (window.crypto && crypto.subtle && window.isSecureContext) {
        const d = await crypto.subtle.digest('SHA-256', buf);
        return 'sha256:' + [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch { /* fall through to non-crypto fallback */ }
    // Non-secure context (e.g. http LAN): a cheap content fingerprint, clearly labelled.
    let h = 0x811c9dc5; const v = new Uint8Array(buf);
    for (let i = 0; i < v.length; i++) { h ^= v[i]; h = Math.imul(h, 0x01000193); }
    return 'fnv32:' + (h >>> 0).toString(16);
  }

  // ---- inspect the uploaded PDF (spec §12.5 safety checks) ----------
  async function onFile(file) {
    if (!file) return;
    baseName = file.name;
    setStatus('讀取中…', '');
    try {
      baseBytes = await file.arrayBuffer();
      baseHash = await hashBytes(baseBytes.slice(0));

      // Detect encryption by attempting a strict load first.
      let encrypted = false;
      try { await PDFLib.PDFDocument.load(baseBytes); }
      catch (e) { if (/encrypt/i.test(e && e.message)) encrypted = true; else throw e; }

      const doc = await PDFLib.PDFDocument.load(baseBytes, { ignoreEncryption: true });
      const pages = doc.getPages();
      const sizes = pages.map((p) => p.getSize());
      const rotated = pages.some((p) => (p.getRotation().angle % 360) !== 0);
      const allA4 = sizes.every((s) => Math.abs(s.width - A4.w) < 6 && Math.abs(s.height - A4.h) < 6);
      baseInfo = { pageCount: pages.length, sizes, encrypted, rotated, allA4 };
      renderInfo();
      enableControls(true);
      setStatus('PDF 已載入，請設定位置後「預覽第一份」。', 'ok');
    } catch (err) {
      baseBytes = null; baseInfo = null; enableControls(false);
      setStatus('無法讀取此 PDF：' + esc((err && err.message) || String(err)), 'bad');
    }
  }

  function renderInfo() {
    const i = baseInfo;
    const warn = [];
    if (i.encrypted) warn.push('PDF 已加密（demo 用 ignoreEncryption 仍可疊，正式流程應確認可修改）');
    if (!i.allA4) warn.push('頁面尺寸非全 A4，列印縮放需注意');
    if (i.rotated) warn.push('有頁面帶 rotation metadata，位置可能需調整');
    $('ovInfo').innerHTML =
      `<div><b>${esc(baseName)}</b> · ${i.pageCount} 頁 · hash <span class="token">${esc(baseHash.slice(0, 18))}…</span></div>` +
      (warn.length ? warn.map((w) => `<div class="pill warn" style="margin-top:6px;">${esc(w)}</div>`).join(' ')
                   : `<div class="pill ok" style="margin-top:6px;">基本檢查通過</div>`);
  }

  function enableControls(on) {
    ['ovPreviewBtn', 'ovGenerateBtn', 'ovManifestBtn'].forEach((id) => { $(id).disabled = !on; });
  }

  function opts() {
    return {
      corner: $('ovCorner').value,             // tr | tl | br | bl
      qrMm: Math.max(15, Number($('ovSize').value) || 24),
      marginMm: Math.max(0, Number($('ovMargin').value) || 12),
      everyPage: $('ovEvery').checked,
      showLabel: $('ovLabel').checked,
    };
  }

  // ---- build the QR + label sticker as a PNG (Chinese via canvas) ---
  function makeStampPng(inst, o) {
    const scale = 8;          // px per QR module (high-res for print)
    const quiet = 4;          // modules of quiet zone (spec §5.1)
    const qr = qrcode(0, 'Q'); // EC level Q (spec §5)
    qr.addData(inst.payload); qr.make();
    const n = qr.getModuleCount();
    const qrPx = (n + quiet * 2) * scale;

    const lineH = scale * 4.6;
    const textX = quiet * scale; // align label under the QR's dark-module edge
    const fBold = `bold ${Math.round(lineH * 0.82)}px -apple-system, "Noto Sans TC", "PingFang TC", sans-serif`;
    const fReg = `${Math.round(lineH * 0.74)}px -apple-system, "Noto Sans TC", "PingFang TC", sans-serif`;
    const fMono = `bold ${Math.round(lineH * 0.82)}px ui-monospace, Menlo, monospace`;
    const lines = o.showLabel ? [
      { t: `${inst.studentName} ${inst.studentNo}`, f: fBold },
      { t: `${inst.assessmentCode}  ${inst.stackCode}-${inst.stackIndex}/${inst.stackSize}`, f: fReg },
      { t: inst.humanCode, f: fMono },
    ] : [];

    const cv = document.createElement('canvas');
    const ctx = cv.getContext('2d');

    // Measure the widest label line FIRST so the canvas is wide enough — the
    // label (name + 9-digit 學號) is usually wider than the QR; if we sized the
    // canvas to the QR alone the text got clipped at the right edge.
    let maxTextW = 0;
    for (const ln of lines) { ctx.font = ln.f; maxTextW = Math.max(maxTextW, ctx.measureText(ln.t).width); }

    const w = Math.max(qrPx, Math.ceil(textX + maxTextW + scale * 2));
    const textH = lines.length ? (lineH * lines.length + scale * 2) : 0;
    const h = qrPx + textH;

    cv.width = w; cv.height = h; // (re)sizing resets the 2d context state
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // opaque white = quiet zone + label bg
    ctx.fillStyle = '#000';
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++)
        if (qr.isDark(r, c)) ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale);

    if (lines.length) {
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#000';
      let y = qrPx; // below the QR's full bottom quiet zone — don't eat into it
      for (const ln of lines) { ctx.font = ln.f; ctx.fillText(ln.t, textX, y); y += lineH; }
    }
    // qrPx is returned so the caller can scale the QR to an exact mm size even
    // when the sticker is wider than the QR.
    return { dataUrl: cv.toDataURL('image/png'), wpx: w, hpx: h, qrPx };
  }

  // ---- stamp the QR onto N copies of the base PDF -------------------
  async function buildStampedPdf(list, o) {
    const baseDoc = await PDFLib.PDFDocument.load(baseBytes, { ignoreEncryption: true });
    const pageCount = baseDoc.getPageCount();
    const allIdx = [...Array(pageCount).keys()];
    const targets = o.everyPage ? allIdx : [0];

    const out = await PDFLib.PDFDocument.create();
    for (const inst of list) {
      const copied = await out.copyPages(baseDoc, allIdx); // full worksheet per student
      const stamp = makeStampPng(inst, o);
      const png = await out.embedPng(stamp.dataUrl);
      // Scale so the QR portion (qrPx) prints at exactly qrMm; the label may
      // make the whole sticker wider, and it scales with it.
      const ptPerPx = (o.qrMm * MM_TO_PT) / stamp.qrPx;
      const drawnW = stamp.wpx * ptPerPx;
      const drawnH = stamp.hpx * ptPerPx;
      const m = o.marginMm * MM_TO_PT;
      copied.forEach((page, idx) => {
        out.addPage(page);
        if (!targets.includes(idx)) return;
        const { width, height } = page.getSize();
        let x, y;
        if (o.corner === 'tr') { x = width - m - drawnW; y = height - m - drawnH; }
        else if (o.corner === 'tl') { x = m; y = height - m - drawnH; }
        else if (o.corner === 'br') { x = width - m - drawnW; y = m; }
        else { x = m; y = m; } // bl
        page.drawImage(png, { x, y, width: drawnW, height: drawnH });
      });
    }
    return out.save();
  }

  function pdfBlobUrl(bytes) {
    return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  }

  // ---- preview (one student) → approval gate -----------------------
  async function preview() {
    if (!baseBytes) return;
    const list = instances().slice(0, 1);
    if (!list.length) { setStatus('沒有學生資料，請先在上方產生 Paper Set。', 'bad'); return; }
    setStatus('產生預覽中…', '');
    try {
      const bytes = await buildStampedPdf(list, opts());
      const url = pdfBlobUrl(bytes);
      const fr = $('ovPreview');
      fr.hidden = false;
      if (fr.dataset.url) URL.revokeObjectURL(fr.dataset.url);
      fr.dataset.url = url;
      fr.src = url;
      setStatus(`預覽：${esc(list[0].studentName)} 的個人化學習單。位置 OK 就按「產生 PDF」。`, 'ok');
    } catch (err) {
      setStatus('預覽失敗：' + esc((err && err.message) || String(err)), 'bad');
    }
  }

  // ---- generate the full personalised print run --------------------
  async function generate() {
    if (!baseBytes) return;
    const list = selectedInstances();
    if (!list.length) { setStatus('沒有學生資料。', 'bad'); return; }
    setStatus(`產生 ${list.length} 份個人化學習單中…`, '');
    $('ovGenerateBtn').disabled = true;
    try {
      const t0 = Date.now();
      const bytes = await buildStampedPdf(list, opts());
      const url = pdfBlobUrl(bytes);
      const a = document.createElement('a');
      a.href = url;
      a.download = `papergrade-overlay-${list.length}.pdf`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setStatus(`已產生 ${list.length} 份（${(Date.now() - t0) / 1000}s）。記得搭配「下載 Overlay Manifest」。`, 'ok');
    } catch (err) {
      setStatus('產生失敗：' + esc((err && err.message) || String(err)), 'bad');
    } finally {
      $('ovGenerateBtn').disabled = false;
    }
  }

  // ---- overlay manifest CSV (real source file + overlay mode) -------
  function exportManifest() {
    if (!baseInfo) return;
    const o = opts();
    const mode = o.everyPage ? 'per_page_overlay' : 'first_page_overlay';
    const headers = [
      'print_order', 'stack_code', 'stack_index', 'student_no', 'student_name',
      'assessment_code', 'token', 'page_no', 'source_filename', 'source_file_hash',
      'generation_mode', 'paper_instance_id', 'paper_page_id',
    ];
    const rows = selectedInstances().map((p) => [
      p.printOrder, p.stackCode, p.stackIndex, p.studentNo, p.studentName,
      p.assessmentCode, p.token, o.everyPage ? 'all' : 1,
      baseName, baseHash, mode, p.paperInstanceId, p.paperPageId,
    ]);
    const cell = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const csv = [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'papergrade-overlay-manifest.csv';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  }

  // ---- sample worksheet so the user has something to upload ---------
  async function downloadSample() {
    setStatus('產生範例學習單…', '');
    const doc = await PDFLib.PDFDocument.create();
    const font = await doc.embedFont(PDFLib.StandardFonts.Helvetica);
    const page = doc.addPage([A4.w, A4.h]);
    const { rgb } = PDFLib;
    page.drawText('Management Studies - Worksheet W07', { x: 60, y: A4.h - 90, size: 18, font, color: rgb(0.1, 0.1, 0.1) });
    page.drawText('Name: ______________   Student No: ______________', { x: 60, y: A4.h - 130, size: 12, font });
    for (let i = 0; i < 12; i++) {
      page.drawText(`${i + 1}.`, { x: 60, y: A4.h - 180 - i * 40, size: 12, font });
      page.drawLine({ start: { x: 90, y: A4.h - 184 - i * 40 }, end: { x: A4.w - 60, y: A4.h - 184 - i * 40 }, thickness: 0.5, color: rgb(0.7, 0.7, 0.7) });
    }
    const bytes = await doc.save();
    const url = pdfBlobUrl(bytes);
    const a = document.createElement('a');
    a.href = url; a.download = 'sample-worksheet.pdf';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    setStatus('已下載 sample-worksheet.pdf，可直接拿來上傳測試。', 'ok');
  }

  function init() {
    if (!window.PDFLib) { setStatus('pdf-lib 未載入。', 'bad'); return; }
    $('ovFile').addEventListener('change', (e) => onFile(e.target.files[0]));
    $('ovSampleBtn').onclick = downloadSample;
    $('ovPreviewBtn').onclick = preview;
    $('ovGenerateBtn').onclick = generate;
    $('ovManifestBtn').onclick = exportManifest;
    enableControls(false);
    // tiny surface for tests
    window.PaperGradeOverlay = { onFile, buildStampedPdf, makeStampPng, get info() { return baseInfo; } };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
