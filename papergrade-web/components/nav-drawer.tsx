"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { Sheet, SheetPopup } from "@/components/ui/sheet";
import { SessionSwitcher } from "./session-switcher";
import { NAV_GROUPS, badgeFor, resolveHref, type Badges } from "./nav-groups";
import type { Role } from "@/lib/domain/types";

/**
 * 手機左側導覽 drawer（MOLi 式設計語言）：`/m` App 殼與控制台殼共用。
 *
 * 取代「`/m` 底部 tab bar、`/ta` 頂部橫列」兩種不一致的導覽：手機上一律
 * 頂部列 hamburger → 這個 drawer。內容與桌面側欄同一棵樹（nav-groups），
 * 只差手機把掃描登分指向相機版 `/m/scan`、掃描槍收進「進階」群。
 */
export type Session = {
  mode: "demo" | "oidc" | "local";
  current: { displayName: string; role: string } | null;
  logoutUrl: string;
};

const roleNames: Record<string, string> = { student: "學生", assistant: "助教", teacher: "老師" };

export function NavDrawer({
  open,
  onOpenChange,
  role,
  badges,
  session,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  role: Role;
  badges: Badges | null;
  session: Session | null;
}) {
  const pathname = usePathname();

  // 路由切換後自動收合（drawer 內每個連結都導向新頁）。
  useEffect(() => { onOpenChange(false); }, [pathname, onOpenChange]);

  const identity = session?.current;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup side="left" className="w-[82vw] max-w-[330px]">
        <div className="flex flex-1 flex-col overflow-y-auto">
          <Link href="/" className="flex items-center gap-3 px-5 pt-6 pb-4" aria-label="PaperGrade 首頁">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-foreground text-[12px] font-black tracking-[-.04em] text-background [transform:rotate(-4deg)]">PG</span>
            <span className="flex flex-col leading-tight">
              <strong className="font-heading text-lg">PaperGrade</strong>
              <small className="text-[11px] tracking-[.08em] text-muted-foreground">紙本成績協作平台</small>
            </span>
          </Link>

          <div className="mx-4 mb-4 flex items-center gap-3 rounded-xl bg-secondary px-3.5 py-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-sm font-black text-primary-foreground">
              {(identity?.displayName ?? "?").slice(0, 1)}
            </span>
            <span className="flex min-w-0 flex-col leading-tight">
              <strong className="truncate text-sm">{identity?.displayName ?? "尚未登入"}</strong>
              <small className="text-[11px] text-muted-foreground">
                {identity ? `${roleNames[identity.role] ?? identity.role}${session?.mode === "demo" ? "・展示模式" : ""}` : ""}
              </small>
            </span>
            {session && session.mode !== "demo" && identity ? (
              <form action={session.logoutUrl} method="post" className="ml-auto shrink-0">
                <button type="submit" className="min-h-8 rounded-full border border-border bg-background px-3 py-1 text-[11px] font-bold">
                  登出
                </button>
              </form>
            ) : null}
          </div>

          {session?.mode === "demo" ? (
            <div className="mx-4 mb-4 flex items-center justify-between gap-2 rounded-xl border border-border px-3.5 py-2.5">
              <span className="text-[11px] font-bold text-muted-foreground">展示模式</span>
              <SessionSwitcher />
            </div>
          ) : null}

          <nav aria-label="手機導覽" className="grid gap-4 px-3 pb-4">
            {NAV_GROUPS.filter((group) => group.roles.includes(role)).map((group) => (
              <div key={group.id} className="grid gap-0.5">
                <p className="m-0 px-2.5 pt-1 pb-1 text-[10px] font-extrabold uppercase tracking-[.14em] text-muted-foreground">{group.label}</p>
                {group.items.filter((item) => !item.desktopOnly).map((item) => {
                  const href = resolveHref(item, true);
                  const active = pathname === href;
                  const badge = badgeFor(badges, item.href);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href + item.label}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={`flex min-h-11 items-center gap-3 rounded-full px-3.5 text-sm font-semibold transition-colors ${
                        active ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-accent"
                      }`}
                    >
                      <Icon size={17} aria-hidden />
                      {item.label}
                      {badge ? <span className="ml-auto min-w-5 rounded-full bg-warning px-1.5 py-0.5 text-center text-[10px] font-extrabold text-white">{badge}</span> : null}
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>

          <p className="mt-auto border-t border-border px-5 py-4 text-[11px] leading-relaxed text-muted-foreground">
            PaperGrade・紙本 QR 掃描登分與成績治理
          </p>
        </div>
      </SheetPopup>
    </Sheet>
  );
}
