"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { SessionSwitcher } from "./session-switcher";
import type { Role } from "@/lib/domain/types";

type Session = { mode: "demo" | "oidc" | "local"; current: { displayName: string; role: string } | null };

type NavEntry = { href: string; label: string; roles: Role[] };

/**
 * 導覽策略：
 * - 手機 App（`/m/*`）與桌面控制台（`/ta/*`、`/teacher/*`、`/audit`）由各自的殼
 *   提供導覽，這裡只留品牌與身分切換，不再平鋪 9 個連結。
 * - 其餘頁面（首頁、學生端、紙本查詢）維持精簡列，且**只列該角色用得到的項目**：
 *   學生不會看到「成績管理／稽核」，助教看得到成績管理與稽核、看不到治理頁。權限由 API 把關，
 *   導覽不該把用不到的入口擺在學生眼前。
 * - 未登入時不列任何角色入口（點了也只會被路由守門導向登入頁），只給登入。
 */
const SHELL_ROUTES = ["/m", "/ta", "/teacher", "/audit"];

const NAV: NavEntry[] = [
  { href: "/student", label: "學生", roles: ["student"] },
  { href: "/m", label: "手機登分", roles: ["assistant", "teacher"] },
  { href: "/ta/scan", label: "快速登分", roles: ["assistant", "teacher"] },
  { href: "/teacher", label: "成績總覽", roles: ["assistant", "teacher"] },
  { href: "/audit", label: "稽核", roles: ["assistant", "teacher"] },
];

export function Header() {
  const pathname = usePathname();
  const [session, setSession] = useState<Session | null>(null);
  const inShell = SHELL_ROUTES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

  useEffect(() => {
    apiFetch<Session>("/api/session").then(setSession).catch(() => setSession(null));
  }, []);

  const role = session?.current?.role as Role | undefined;
  const items = NAV.filter((item) => (role ? item.roles.includes(role) : false));

  return (
    <header className="sticky top-0 z-50 border-b border-border/80 bg-background/90 backdrop-blur-xl">
      <div className="mx-auto flex min-h-[76px] w-full max-w-[1280px] flex-wrap items-center gap-x-7 gap-y-2 px-6 py-2.5 max-[1000px]:gap-x-[18px]">
        <Link href="/" className="mr-auto flex items-center gap-2.5" aria-label="PaperGrade 首頁">
          <span className="grid size-9 place-items-center rounded-[11px] bg-foreground text-[11px] font-black tracking-[-.04em] text-background [transform:rotate(-4deg)]">PG</span>
          <span className="flex flex-col leading-tight">
            <strong className="font-heading text-lg">PaperGrade</strong>
            <small className="text-[11px] tracking-[.08em] text-muted-foreground max-[680px]:hidden">紙本成績協作平台</small>
          </span>
        </Link>
        {inShell ? null : (
          <nav aria-label="主要導覽" className="flex max-w-full gap-1.5 overflow-x-auto max-[1000px]:w-full max-[1000px]:order-3 max-[1000px]:pt-[3px]">
            {items.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={pathname === item.href ? "page" : undefined}
                className="rounded-lg px-2.5 py-[7px] text-[13px] font-semibold whitespace-nowrap text-foreground/75 transition-colors hover:bg-card/70 hover:text-primary"
              >
                {item.label}
              </Link>
            ))}
            {!role && session && (
              <Link href="/login" className="rounded-lg px-2.5 py-[7px] text-[13px] font-semibold whitespace-nowrap text-foreground/75 transition-colors hover:bg-card/70 hover:text-primary">
                登入
              </Link>
            )}
          </nav>
        )}
        <SessionSwitcher />
      </div>
    </header>
  );
}
