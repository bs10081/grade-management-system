"use client";

import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Menu } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { NavDrawer } from "../nav-drawer";
import { useNavBadges } from "../nav-groups";
import type { Role } from "@/lib/domain/types";

/**
 * 手機 App 殼：頂部列（hamburger → 左側 drawer）＋ 內容區。
 *
 * 導覽不再用底部 tab bar：與桌面控制台（≤680px 同樣收側欄改 drawer）
 * 共用 `nav-drawer` 與同一棵導覽樹，手機上只有一種導覽模型。
 * 桌面控制台走 `/ta`、`/teacher`、`/audit`，這裡只服務手機 TA 流程；
 * `components/app-chrome.tsx` 對 `/m/*` 收掉網站頁首/頁尾，所以**離開 App
 * 的出口與身分顯示由 drawer 提供**（品牌連結在 drawer 頭部、登出在身分區）。
 * 身分守門在 `app/m/layout.tsx`（server），這裡只負責殼。
 */
type Session = {
  mode: "demo" | "oidc" | "local";
  current: { displayName: string; role: string } | null;
  logoutUrl: string;
};

export function MobileShell({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    apiFetch<Session>("/api/session").then(setSession).catch(() => setSession(null));
  }, []);

  const role = (session?.current?.role as Role | undefined) ?? "assistant";
  const badges = useNavBadges(role);

  return (
    <div className="ui-app">
      <div className="ui-appbar">
        <button type="button" className="ui-appbar-menu" aria-label="開啟導覽" onClick={() => setDrawerOpen(true)}>
          <Menu size={19} aria-hidden />
        </button>
        <NavDrawer open={drawerOpen} onOpenChange={setDrawerOpen} role={role} badges={badges} />
        <span className="ui-appbar-id">
          <span className={`ui-dot ${session?.current ? "" : "warn"}`} />
          {session?.current ? session.current.displayName : "尚未登入"}
        </span>
      </div>
      <div className="ui-app-body scroll">{children}</div>
    </div>
  );
}
