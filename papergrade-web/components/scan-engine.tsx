"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

/**
 * 相機連續掃描引擎。
 *
 * 為什麼不是直接用 BarcodeDetector：`components/camera-scanner.tsx` 只走
 * `BarcodeDetector`，而 Safari/iOS 沒有實作它——手機端就是 iPhone，所以那條路
 * 在手機上永遠失敗。這裡保留 BarcodeDetector（Chrome/Edge 原生、較快），
 * 沒有它時退回 `public/vendor/jsQR.js`（與 papergrade-demo 同一份 vendored 檔，
 * 逐字元相同），用 requestAnimationFrame 逐格解碼。
 *
 * 另外把「非 HTTPS 所以相機 API 被關掉」講在前面：Safari/iOS 在 http://<區網IP>
 * 下會把 navigator.mediaDevices 變成 undefined，看起來像「瀏覽器不支援相機」，
 * 實際是 secure context 問題（demo 的 app.js 同樣處理）。
 */
const SCAN_DEBOUNCE_MS = 1500;

export type ScanBeepKind = "ok" | "dup" | "save" | "bad";

let audioContext: AudioContext | undefined;

/** 成功/重複/失敗的短音（spec：正常流程不打斷，只在需要注意時提示）。 */
export function scanBeep(kind: ScanBeepKind) {
  try {
    if (!audioContext) {
      const ctor = window.AudioContext ?? ("webkitAudioContext" in window ? window.webkitAudioContext : undefined);
      if (typeof ctor !== "function") return;
      // 舊版 Safari 只有 webkitAudioContext，型別定義未收錄；構造簽名與 AudioContext 相同。
      audioContext = new (ctor as typeof AudioContext)();
    }
    const ctx = audioContext;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = kind === "dup" ? 380 : kind === "save" ? 880 : kind === "bad" ? 300 : 660;
    gain.gain.setValueAtTime(0.06, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch {
    // 音效不可用不影響登分。
  }
}

let jsqrLoading: Promise<boolean> | null = null;

function loadJsQR(): Promise<boolean> {
  if (window.jsQR) return Promise.resolve(true);
  jsqrLoading ??= new Promise<boolean>((resolve) => {
    const script = document.createElement("script");
    script.src = "/vendor/jsQR.js";
    script.onload = () => resolve(Boolean(window.jsQR));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
  return jsqrLoading;
}

export type ScanEngineProps = {
  /** 只接受符合此格式的掃描值；回傳 false 表示忽略。 */
  accept: (raw: string) => boolean;
  onScan: (raw: string) => void;
  /** true 時**關閉相機**（卸載級）。連續掃描中請改用 `paused`。 */
  disabled?: boolean;
  /**
   * true 時**暫停觸發但保持串流**：定位／寫入的 API 往返期間不重複觸發，
   * 處理完立刻能掃下一張，不必重新開相機（連續掃描的核心）。
   */
  paused?: boolean;
  /** 手機全高取景框用 tall。 */
  tall?: boolean;
  autoStart?: boolean;
  /** 限定解碼格式（桌面兩階段掃描用：紙本 QR / 成績 Code128）。 */
  formats?: string[];
  /** 回報單格偵測到的條碼數量，讓呼叫端能提示「畫面中有多個條碼」。 */
  onCount?: (count: number) => void;
  /** 相機開關按鈕文字；不給就用預設文案。 */
  label?: string;
};

export function ScanEngine({ accept, onScan, disabled = false, paused = false, tall = false, autoStart = false, formats, onCount, label }: ScanEngineProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<BarcodeDetector | null>(null);
  const rafRef = useRef(0);
  const lastRef = useRef({ value: "", at: 0 });
  const handlersRef = useRef({ accept, onScan, onCount });
  const pausedRef = useRef(paused);
  const autoStartedRef = useRef(false);
  const formatsRef = useRef(formats);
  const [active, setActive] = useState(false);
  const [error, setError] = useState("");
  const [engine, setEngine] = useState<"detector" | "jsqr" | null>(null);

  useEffect(() => { handlersRef.current = { accept, onScan, onCount }; formatsRef.current = formats; }, [accept, onScan, onCount, formats]);
  useEffect(() => { pausedRef.current = paused; }, [paused]);

  const fire = useCallback((raw: string) => {
    // 定位/寫入往返期間保持相機開著，只是不觸發（下一張掃到即續）。
    if (pausedRef.current) return;
    const now = Date.now();
    // 同一張紙本一直在鏡頭裡：不重複触发（spec §6.5）。
    if (lastRef.current.value === raw && now - lastRef.current.at < SCAN_DEBOUNCE_MS) return;
    lastRef.current = { value: raw, at: now };
    if (!handlersRef.current.accept(raw)) return;
    handlersRef.current.onScan(raw);
  }, []);

  const stop = useCallback(() => {
    setActive(false);
    setEngine(null);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    // 重開時同一張紙本要能被重新接受。
    lastRef.current = { value: "", at: 0 };
  }, []);

  const loop = useCallback(async () => {
    if (!streamRef.current) return;
    const video = videoRef.current;
    if (video && video.readyState >= video.HAVE_CURRENT_DATA) {
      if (detectorRef.current) {
        try {
          const codes = await detectorRef.current.detect(video);
          handlersRef.current.onCount?.(codes.length);
          if (codes[0]?.rawValue) fire(codes[0].rawValue);
        } catch { /* 單格解碼失敗：下一格繼續 */ }
      } else if (window.jsQR && canvasRef.current) {
        const w = video.videoWidth, h = video.videoHeight;
        if (w && h) {
          const canvas = canvasRef.current;
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, w, h);
            const code = window.jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
            if (code?.data) fire(code.data);
          }
        }
      }
    }
    rafRef.current = requestAnimationFrame(loop);
  }, [fire]);

  const start = useCallback(async () => {
    setError("");
    if (!window.isSecureContext) {
      setError(`相機需要 HTTPS。目前是 ${location.origin}，Safari / iOS 在非 HTTPS（例如用區網 IP 開）會關掉相機 API。請用 HTTPS 開啟，或改用手動輸入 token。`);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("此環境無法使用相機（需 HTTPS 或 localhost）。請改用手動輸入 token。");
      return;
    }
    const tries = [
      { video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
      { video: { facingMode: "environment" }, audio: false },
      { video: true, audio: false },
    ];
    let stream: MediaStream | null = null;
    let lastError: unknown = null;
    for (const constraints of tries) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        break;
      } catch (reason) {
        lastError = reason;
        // 權限/安全問題不會因為放寬 constraints 而解決。
        const name = reason && typeof reason === "object" && "name" in reason ? String(reason.name) : "";
        if (name === "NotAllowedError" || name === "SecurityError") break;
      }
    }
    if (!stream) {
      const name = lastError && typeof lastError === "object" && "name" in lastError ? String(lastError.name) : "";
      const message = lastError && typeof lastError === "object" && "message" in lastError ? String(lastError.message) : String(lastError);
      setError(
        name === "NotAllowedError" || name === "SecurityError" ? "相機權限被拒。請在瀏覽器設定允許此網站使用相機後重試，或改用手動輸入 token。"
        : name === "NotFoundError" || name === "OverconstrainedError" ? "找不到可用的相機。請改用手動輸入 token。"
        : name === "NotReadableError" ? "相機被其他程式佔用（另一個分頁／App／視訊軟體）。請關閉後重試。"
        : `相機開啟失敗：${message}（可改用手動輸入 token）`,
      );
      return;
    }
    streamRef.current = stream;
    if (videoRef.current) {
      videoRef.current.srcObject = stream;
      videoRef.current.setAttribute("playsinline", "");
      videoRef.current.setAttribute("webkit-playsinline", "");
      videoRef.current.muted = true;
      await videoRef.current.play().catch(() => undefined);
    }
    if (typeof window.BarcodeDetector === "function") {
      detectorRef.current = new window.BarcodeDetector({ formats: formatsRef.current ?? ["qr_code", "code_128"] });
      setEngine("detector");
    } else {
      detectorRef.current = null;
      const ready = await loadJsQR();
      if (!ready) {
        setError("此瀏覽器不支援 BarcodeDetector，且 jsQR 載入失敗。請改用掃描槍或直接輸入 token。");
        stop();
        return;
      }
      setEngine("jsqr");
    }
    setActive(true);
    rafRef.current = requestAnimationFrame(loop);
  }, [loop, stop]);

  useEffect(() => {
    if (autoStart && !autoStartedRef.current && !active && !disabled) {
      // 只在掛載時自動開一次；之後使用者手動關閉就不再自動重開。
      autoStartedRef.current = true;
      void start();
    }
  }, [autoStart, active, disabled, start]);

  useEffect(() => {
    if (disabled && active) stop();
  }, [disabled, active, stop]);

  // 卸載時釋放相機，避免手機持續佔用鏡頭。
  useEffect(() => () => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }, []);

  return (
    <>
      <div className={`ui-reticle ${tall ? "tall" : ""}`}>
        <video ref={videoRef} playsInline muted autoPlay aria-label="相機掃描預覽" />
        <canvas ref={canvasRef} hidden />
        <div className="ui-reticle-frame" />
        {active ? (
          <div className="ui-reticle-hint">{paused ? "處理中…（相機保持開啟）" : "連續掃描中（" + (engine === "detector" ? "BarcodeDetector" : "jsQR") + "）"}</div>
        ) : (
          <div className="ui-reticle-hint">{error || "尚未開啟相機"}</div>
        )}
      </div>
      <Button variant="outline" className="min-h-11 w-full" type="button" onClick={active ? stop : start} disabled={disabled}>
        {active ? "關閉相機" : (label ?? "開啟相機連續掃描")}
      </Button>
      {error ? <Alert variant="error"><AlertDescription>{error}</AlertDescription></Alert> : null}
    </>
  );
}
