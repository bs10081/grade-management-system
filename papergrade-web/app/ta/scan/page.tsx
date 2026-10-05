import type { Metadata } from "next";
import Link from "next/link";
import { TaScanner } from "@/components/ta-scanner";
import { ConsoleShell } from "@/components/console-shell";
import { tokenFromBody } from "@/lib/domain/token";

export const metadata: Metadata = { title: "助教快速登分" };

export default function ScanPage() {
  const demoToken = tokenFromBody("Q5X9CV2JRL");
  return (
    <ConsoleShell
      role="assistant"
      eyebrow="TWO-SCAN GRADE ENTRY"
      title="助教快速登分"
      description="鍵盤 wedge 模式支援一般 USB／藍牙掃描槍。第一掃定位紙本，第二掃寫入分數。"
    >
      <div className="page-width" style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <TaScanner demoToken={demoToken} />
        <div className="ui-acc">
          <details>
            <summary>說明與測試資料</summary>
            <div className="ui-acc-body">
              <p className="muted" style={{ margin: 0 }}>掃描槍請設定 Enter suffix；也可直接在輸入框鍵入 token 或完整網址。分數條碼格式固定為 <code className="mono">PGSCORE:分數</code>。</p>
              <p className="muted" style={{ margin: 0 }}>未登分紙本 token 與 1–10 分 A4 Code128 表列在右側掃描說明中；列印後即可逐張對照。</p>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}