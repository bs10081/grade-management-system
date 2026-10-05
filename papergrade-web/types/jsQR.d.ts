// Ambient declaration for the vendored UMD build at `public/vendor/jsQR.js`,
// loaded with a plain <script> tag (same zero-build approach as papergrade-demo).
// jsQR is a global after the script loads; there is no module import.
interface JsQRResult {
  data: string;
  binaryData: number[];
  inversionAttempts: string;
}

interface JsQROptions {
  inversionAttempts?: "dontInvert" | "onlyInvert" | "attemptBoth" | "invertFirst";
}

declare function jsQR(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: JsQROptions,
): JsQRResult | null;
