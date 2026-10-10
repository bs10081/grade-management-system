"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { ConsoleNav } from "./console-nav";
import { MobileTopBar } from "./mobile-top-bar";
import type { Role } from "@/lib/domain/types";

/**
 * 控制台殼：桌面 = 左側欄（樹狀導覽）+ 主區；手機（≤680px）= 共用
 * `MobileTopBar`（hamburger → 左側 drawer），與手機 App 殼同一套導覽語言。
 *
 * 取代「一頁塞 7 個平鋪按鈕當導覽」的寫法：導覽只在側欄/drawer 出現一次，
 * 每頁只呈現該頁自己的東西。`actions` 放該頁的高頻動作（匯出、新增），
 * 低頻動作交給頁內 `<details>` 收纳。
 */
export function ConsoleShell({
  role,
  eyebrow,
  title,
  description,
  actions,
  children,
}: {
  role: Role;
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const crumbs = pathname.split("/").filter(Boolean);

  return (
    <div className="ui-shell">
      <ConsoleNav role={role} />
      <div className="ui-main">
        {/* 手機專用頂部列：網站 Header 在 ≤680px 被收掉後，這是全站唯一的
         *  頂部列，與手機 App 殼共用同一個元件（hamburger 位置永遠一致）。 */}
        <div className="ui-mobile-only">
          <MobileTopBar fallbackRole={role} />
        </div>
        <header className="ui-topbar">
          <div>
            {crumbs.length > 1 ? (
              <p className="eyebrow">
                <Link href="/teacher">{crumbs[0]}</Link>
                {" › "}
                {crumbs.slice(1).join(" › ")}
              </p>
            ) : null}
            {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
            <h1>{title}</h1>
            {description ? <p className="mt-1.5 max-w-[520px] text-muted-foreground">{description}</p> : null}
          </div>
          {actions ? <div className="ui-topbar-right">{actions}</div> : null}
        </header>
        {children}
      </div>
    </div>
  );
}
