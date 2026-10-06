"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Header } from "./header";

/**
 * 依路由決定殼層。
 *
 * 手機 App（`/m/*`）是「一個 App」：不套網站頁首/頁尾，`main` 也不該被
 * `globals.css` 的 `min-height: calc(100vh - 150px)` 撐高（見 ui.css 的 `main:has(.ui-app)`）。
 * 桌面控制台（`/ta/*`、`/teacher/*`、`/audit`）保留頁首，導覽交給側欄。
 */
const APP_ROUTES = ["/m"];

export function AppChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isApp = APP_ROUTES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

  if (isApp) return <main>{children}</main>;

  return (
    <>
      <Header />
      <main>{children}</main>
      <footer>
        <span>PaperGrade Web</span>
        <span>帳號密碼／OIDC 登入 · PostgreSQL · Ownership · Audit · Optimistic lock</span>
      </footer>
    </>
  );
}
