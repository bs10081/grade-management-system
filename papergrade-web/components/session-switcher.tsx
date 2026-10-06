"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { apiFetch } from "@/lib/client-api";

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

  return (
    <div className="session-switcher">
      <span className="session-label">
        <span className={`status-dot ${signedIn ? "online" : ""}`} />
        {data?.current ? `${data.current.displayName} · ${roleNames[data.current.role]}` : "尚未登入"}
      </span>
      {data?.mode === "demo" && (
        <label>
          <span className="sr-only">切換 Demo 身分</span>
          <select
            aria-label="切換 Demo 身分"
            disabled={busy}
            value={data.options.find((option) => option.displayName === data.current?.displayName)?.sessionId ?? ""}
            onChange={(event) => switchSession(event.target.value || null)}
          >
            <option value="">選擇 Demo 身分</option>
            {data.options.map((option) => (
              <option key={option.sessionId} value={option.sessionId}>
                {roleNames[option.role]}｜{option.displayName}
              </option>
            ))}
          </select>
        </label>
      )}
      {mode && mode !== "demo" && !signedIn && loginUrl && (
        <a className="button secondary" href={`${loginUrl}?returnTo=${encodeURIComponent(pathname)}`}>
          {mode === "oidc" ? "學校帳號登入" : "登入"}
        </a>
      )}
      {mode && mode !== "demo" && signedIn && logoutUrl && (
        <form action={logoutUrl} method="post">
          <button className="button ghost" type="submit">登出</button>
        </form>
      )}
    </div>
  );
}
