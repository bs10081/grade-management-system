"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { apiFetch } from "@/lib/client-api";
import { Button } from "@/components/ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "@/components/ui/select";

type SessionData = {
  mode: "demo" | "oidc" | "local";
  current: { id: string; displayName: string; role: string } | null;
  options: { sessionId: string; displayName: string; role: string }[];
  loginUrl: string;
  logoutUrl: string;
};

const roleNames: Record<string, string> = {
  student: "學生",
  assistant: "助教",
  teacher: "老師",
};

/**
 * 右上角身分列。
 *
 * - demo：保留「選擇 Demo 身分」下拉（只在隔離展示站開放）。
 * - oidc / local：只有「登入」與「登出」；登出是 POST form，瀏覽器會帶
 *   `Origin`，由 `/api/auth/logout` 做 CSRF 檢查並撤銷伺服器端 session。
 */
export function SessionSwitcher() {
  const pathname = usePathname();
  const [data, setData] = useState<SessionData | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    async function loadSession() {
      const session = await apiFetch<Omit<SessionData, "options">>("/api/session");
      if (session.mode === "demo") {
        const demo = await apiFetch<Pick<SessionData, "current" | "options">>("/api/demo/session");
        setData({ ...session, current: demo.current, options: demo.options });
      } else {
        setData({ ...session, options: [] });
      }
    }
    loadSession().catch(() => setData(null));
  }, []);

  async function switchSession(sessionId: string | null) {
    setBusy(true);
    try {
      await apiFetch("/api/demo/session", { method: "POST", body: JSON.stringify({ sessionId }) });
      window.location.href = "/";
    } finally {
      setBusy(false);
    }
  }

  const signedIn = Boolean(data?.current);
  const mode = data?.mode;
  const loginUrl = data?.loginUrl;
  const logoutUrl = data?.logoutUrl;
  const demoItems: { label: string; value: string | null }[] = [
    { label: "選擇 Demo 身分", value: null },
    ...(data?.options ?? []).map((option) => ({
      label: `${roleNames[option.role]}｜${option.displayName}`,
      value: option.sessionId,
    })),
  ];

  return (
    <div className="flex items-center gap-2.5 border-l border-border pl-4 max-[680px]:border-0 max-[680px]:pl-0">
      <span className="flex items-center gap-[7px] text-[11px] whitespace-nowrap text-muted-foreground max-[1000px]:hidden">
        <span
          className={`size-[7px] rounded-full ${
            signedIn ? "bg-[#2a9a70] shadow-[0_0_0_3px_rgba(42,154,112,.15)]" : "bg-[#b7bdb9] shadow-[0_0_0_3px_rgba(170,180,173,.15)]"
          }`}
        />
        {data?.current ? `${data.current.displayName} · ${roleNames[data.current.role]}` : "尚未登入"}
      </span>
      {data?.mode === "demo" && (
        <Select
          aria-label="切換 Demo 身分"
          disabled={busy}
          items={demoItems}
          value={data.options.find((option) => option.displayName === data.current?.displayName)?.sessionId ?? null}
          onValueChange={(value) => switchSession(value ?? null)}
        >
          <SelectTrigger size="sm" className="max-w-[170px]">
            <SelectValue placeholder="選擇 Demo 身分" />
          </SelectTrigger>
          <SelectPopup>
            {demoItems.map((item) => (
              <SelectItem key={item.value ?? "__none"} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      )}
      {mode && mode !== "demo" && !signedIn && loginUrl && (
        <Button variant="outline" size="sm" render={<a href={`${loginUrl}?returnTo=${encodeURIComponent(pathname)}`} />}>
          {mode === "oidc" ? "學校帳號登入" : "登入"}
        </Button>
      )}
      {mode && mode !== "demo" && signedIn && logoutUrl && (
        <form action={logoutUrl} method="post">
          <Button variant="ghost" size="sm" type="submit">登出</Button>
        </form>
      )}
    </div>
  );
}
