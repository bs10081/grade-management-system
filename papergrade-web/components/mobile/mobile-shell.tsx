"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";

/**
 * 手機 App 殼（方案 A「掃描儀表」）：頂部列 + 內容區 + 底部三頁導覽。
 *
 * 桌面控制台走 `/ta`、`/teacher`、`/audit`，這裡只服務手機 TA 流程；
 * `components/app-chrome.tsx` 對 `/m/*` 收掉網站頁首/頁尾，所以**離開手機 App 的
 * 出口（首頁）、身分顯示與登出只能由這個殼提供**，否則助教在掃描頁上無路可退。
 * 身分守門在 `app/m/layout.tsx`（server），這裡只負責殼。
 */
const TABS = [
  { href: "/m/scan", label: "掃", sub: "掃描登分" },
  { href: "/m/list", label: "單", sub: "登分清單" },
  { href: "/m", label: "選", sub: "選評量" },
  { href: "/m/pack", label: "包", sub: "輸出・設定" },
];

type Session = {
  mode: "demo" | "oidc" | "local";
  current: { displayName: string; role: string } | null;
  logoutUrl: string;
};

const roleNames: Record<string, string> = { student: "學生", assistant: "助教", teacher: "老師" };

export function MobileShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [session, setSession] = useState<Session | null>(null);

  useEffect(() => {
    apiFetch<Session>("/api/session").then(setSession).catch(() => setSession(null));
  }, []);

  const identity = session?.current;

  return (
    <div className="ui-app">
      <div className="ui-appbar">
        <Link href="/" className="ui-appbar-brand" aria-label="PaperGrade 首頁">
          <span className="ui-appbar-mark">PG</span>
          <span>首頁</span>
        </Link>
        <span className="ui-appbar-id">
          <span className={`ui-dot ${identity ? "" : "warn"}`} />
          {identity ? `${identity.displayName}・${roleNames[identity.role] ?? identity.role}` : "尚未登入"}
        </span>
        {session && session.mode !== "demo" && identity ? (
          <form action={session.logoutUrl} method="post" className="ui-appbar-logout">
            <button type="submit">登出</button>
          </form>
        ) : null}
      </div>
      <div className="ui-app-body scroll">{children}</div>
      {/* 分頁是扁平路由，用完全比對：`/m`（選評量）是 `/m/scan` 的前綴，
       *  前綴比對會讓掃描頁同時亮起兩個分頁。 */}
      <nav className="ui-tabbar" aria-label="手機導覽">
        {TABS.map((tab) => (
          <Link key={tab.href} href={tab.href} aria-current={pathname === tab.href ? "page" : undefined}>
            {tab.label}
            <small>{tab.sub}</small>
          </Link>
        ))}
      </nav>
    </div>
  );
}
