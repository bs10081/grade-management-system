// 掃描相關瀏覽器 API 的型別補充。
//
// - BarcodeDetector：TS 5.9 的 lib.dom 尚未收錄（Safari/iOS 也沒有實作）。
// - jsQR：vendored UMD 檔 `public/vendor/jsQR.js` 載入後成為全域。
// - webkitAudioContext：舊版 Safari 的 AudioContext 前綴名稱。

interface BarcodeDetectorOptions {
  formats: string[];
}

interface DetectedBarcode {
  rawValue: string;
  format: string;
}

interface BarcodeDetector {
  detect(source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement): Promise<DetectedBarcode[]>;
  getSupportedFormats(): Promise<string[]>;
}

declare var BarcodeDetector: {
  prototype: BarcodeDetector;
  new (options: BarcodeDetectorOptions): BarcodeDetector;
};

interface JsQROptions {
  inversionAttempts?: "dontInvert" | "onlyInvert" | "attemptBoth" | "invertFirst";
}

interface JsQRResult {
  data: string;
  binaryData: number[];
  inversionAttempts: string;
}

declare var jsQR: ((
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: JsQROptions,
) => JsQRResult | null) | undefined;

interface Window {
  webkitAudioContext?: typeof AudioContext;
}
