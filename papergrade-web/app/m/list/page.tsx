import { Suspense } from "react";
import { MobileList } from "@/components/mobile/mobile-list";

export const metadata = { title: "登分清單" };

export default function Page() {
  // useSearchParams 的客戶端元件必須包在 Suspense 裡（Next.js 預渲染要求）。
  return (
    <Suspense fallback={<p className="muted" style={{ padding: 14 }}>載入中…</p>}>
      <MobileList />
    </Suspense>
  );
}
