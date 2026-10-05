import { Suspense } from "react";
import { MobileScan } from "@/components/mobile/mobile-scan";

export const metadata = { title: "掃描登分" };

export default function Page() {
  // useSearchParams 的客戶端元件必須包在 Suspense 裡（Next.js 預渲染要求）。
  return (
    <Suspense fallback={<p className="muted" style={{ padding: 14 }}>載入中…</p>}>
      <MobileScan />
    </Suspense>
  );
}
