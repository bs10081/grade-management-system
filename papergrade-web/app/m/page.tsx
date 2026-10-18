"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BrandButton } from "@/components/brand-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * 手機首頁。QR 自帶課程／評量／學生資訊，所以**預設直接掃描**（自動定位）。
 * 要切場、看進度、匯出，都到「評量清單」hub；這裡只留掃描與沒有相機時的短碼。
 */
export default function MobileEntryPage() {
  const router = useRouter();
  const [tokenInput, setTokenInput] = useState("");

  function onTokenForm(event: FormEvent) {
    event.preventDefault();
    const token = tokenInput.trim().toUpperCase().replace(/-/g, "");
    if (!token) return;
    router.push(`/m/scan?token=${encodeURIComponent(token)}`);
  }

  return (
    <div className="ui-pick px-0.5 py-1">
      <p className="eyebrow">TA · 手機登分</p>
      <h1 className="mb-1.5 font-heading text-[var(--ui-h1)]">掃描登分</h1>
      <p className="mb-4 text-[var(--ui-meta)] text-muted-foreground">
        紙本 QR 自帶課程、評量與學生資訊——直接掃就會自動定位，不必先選場。
      </p>

      <BrandButton size="lg" className="mb-3 w-full" onClick={() => router.push("/m/scan")}>
        直接掃描
      </BrandButton>

      <Button variant="outline" className="mb-6 w-full" render={<Link href="/m/list" />}>
        評量清單（切場・看進度・匯出）
      </Button>

      <div className="ui-acc">
        <details>
          <summary>沒有相機：輸入紙本短碼</summary>
          <form className="ui-acc-body" onSubmit={onTokenForm}>
            <p className="m-0 text-[var(--ui-meta)] text-muted-foreground">
              直接輸入紙本短碼（7–16 字元，可含中線），掃描器會自己定位到該場。
            </p>
            <div className="flex items-center gap-2">
              <Input
                className="flex-1 font-mono"
                value={tokenInput}
                onChange={(event) => setTokenInput(event.target.value)}
                placeholder="例：Q5X-9CV-2JRLW"
                autoCapitalize="characters"
                autoCorrect="off"
              />
              <Button variant="outline" type="submit">帶入</Button>
            </div>
          </form>
        </details>
      </div>
    </div>
  );
}
