"use client";

import { useState } from "react";
import { ScanEngine } from "./scan-engine";
import { Alert, AlertDescription } from "@/components/ui/alert";

/**
 * 桌面兩階段掃描的相機元件。
 *
 * 舊實作只走 `BarcodeDetector`，Safari（macOS/iOS）沒有實作它，所以「開啟相機」
 * 在 Safari 上一律失敗。這裡改成委派給 `ScanEngine`：有 BarcodeDetector 就用，
 * 沒有就退回 vendored jsQR 逐格解碼，格式仍依階段限定（紙本 QR / 成績 Code128）。
 */
export function CameraScanner({
  mode,
  disabled,
  onScan,
}: {
  mode: "paper" | "score";
  disabled: boolean;
  onScan: (value: string) => Promise<void>;
}) {
  const [multi, setMulti] = useState(false);
  return (
    <>
      <ScanEngine
        disabled={disabled}
        formats={mode === "paper" ? ["qr_code"] : ["code_128"]}
        label={`開啟相機掃${mode === "paper" ? "紙本 QR" : "成績條碼"}`}
        accept={() => !disabled}
        onCount={(count) => setMulti(count > 1)}
        onScan={(value) => { void onScan(value.trim()); }}
      />
      {multi ? <Alert variant="default"><AlertDescription>畫面中偵測到多個條碼，請只保留要掃描的一個。</AlertDescription></Alert> : null}
    </>
  );
}
