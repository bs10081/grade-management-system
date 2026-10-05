"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";

type SessionData = {
  mode: "demo" | "oidc";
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

export function SessionSwitcher() {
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
      window.location.href = sessionId ? "/" : "/";
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="session-switcher">
      <span className="session-label">
        <span className={`status-dot ${data?.current ? "online" : ""}`} />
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
      {data?.mode === "oidc" && !data.current && <a className="button secondary" href={`${data.loginUrl}?returnTo=/`}>學校帳號登入</a>}
      {data?.mode === "oidc" && data.current && (
        <form action={data.logoutUrl} method="post"><button className="button ghost" type="submit">登出</button></form>
      )}
    </div>
  );
}
