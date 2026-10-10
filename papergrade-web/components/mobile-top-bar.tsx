"use client";

import { useEffect, useState } from "react";
import { Menu } from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { NavDrawer, type Session } from "./nav-drawer";
import { useNavBadges } from "./nav-groups";
import type { Role } from "@/lib/domain/types";

/**
 * 手機頂部列（全站 staff 路由共用，MOLi 式極簡）：左 hamburger、右身分。
 *
 * `/m` App 殼與控制台殼（≤680px）都渲染這**同一條**列，hamburger 位置永遠
 * 在左上第一列；控制台在手機由 CSS 收掉網站 Header，避免「Header＋第二條
 * 導覽列」把 hamburger 推到下面。品牌、首頁出口、登出、身分切換都在 drawer。
 */
export function MobileTopBar({ fallbackRole = "assistant" }: { fallbackRole?: Role }) {
  const [session, setSession] = useState<Session | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    apiFetch<Session>("/api/session").then(setSession).catch(() => setSession(null));
  }, []);

  const role = (session?.current?.role as Role | undefined) ?? fallbackRole;
  const badges = useNavBadges(role);
  const identity = session?.current;

  return (
    <>
      <div className="ui-topbar-mobile">
        <button type="button" className="ui-topbar-mobile-menu" aria-label="開啟導覽" onClick={() => setDrawerOpen(true)}>
          <Menu size={19} aria-hidden />
        </button>
        <span className="ui-topbar-mobile-id">
          <span className={`ui-dot ${identity ? "" : "warn"}`} />
          {identity ? identity.displayName : "尚未登入"}
        </span>
      </div>
      <NavDrawer open={drawerOpen} onOpenChange={setDrawerOpen} role={role} badges={badges} session={session} />
    </>
  );
}
