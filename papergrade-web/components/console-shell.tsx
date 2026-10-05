"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { ConsoleNav } from "./console-nav";
import type { Role } from "@/lib/domain/types";

/**
 * 桌面控制台殼：左側欄（樹狀導覽）+ 主區。
 *
 * 取代「一頁塞 7 個平鋪按鈕當導覽」的寫法：導覽只在側欄出現一次，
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
            {description ? <p className="muted" style={{ maxWidth: 520, margin: "6px 0 0" }}>{description}</p> : null}
          </div>
          {actions ? <div className="ui-topbar-right">{actions}</div> : null}
        </header>
        {children}
      </div>
    </div>
  );
}
