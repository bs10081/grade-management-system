"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Header } from "./header";

/**
 * 依路由決定殼層。
 *
 * 手機 App（`/m/*`）是「一個 App」：不套網站頁首/頁尾，`main` 也不該被
 * 撐高（見 ui.css 的 `main:has(.ui-app)`）。
 * 桌面控制台（`/ta/*`、`/teacher/*`、`/audit`）保留頁首，導覽交給側欄。
 */
const APP_ROUTES = ["/m"];
const CONSOLE_ROUTES = ["/ta", "/teacher", "/audit"];

export function AppChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isApp = APP_ROUTES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

  if (isApp) return <main>{children}</main>;

  // 控制台在手機（≤680px）收掉網站頁首：導覽交給共用的 MobileTopBar，
  // 否則「網站頁首＋第二條導覽列」會把 hamburger 推到第二列，與 `/m` 不一致。
  const isConsole = CONSOLE_ROUTES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

  return (
    <>
      <div className={isConsole ? "site-header site-header--console" : "site-header"}>
        <Header />
      </div>
      <main className="min-h-[calc(100vh-150px)]">{children}</main>
      <footer className="mx-auto mt-0 flex w-full max-w-[1240px] items-center justify-between gap-5 border-t border-border px-6 pt-7 pb-[34px] text-xs tracking-[.04em] text-muted-foreground max-[680px]:flex-col">
        <span>PaperGrade</span>
      </footer>
    </>
  );
}
