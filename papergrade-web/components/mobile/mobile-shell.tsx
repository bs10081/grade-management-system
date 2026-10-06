"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * 手機 App 殼（方案 A「掃描儀表」）：內容區 + 底部三頁導覽。
 *
 * 桌面控制台走 `/ta`、`/teacher`、`/audit`，這裡只服務手機 TA 流程；
 * `components/header.tsx` 已對 `/m/*` 收掉平鋪導覽，只剩品牌與身分切換。
 * 身分守門在 `app/m/layout.tsx`（server），這裡只負責殼。
 */
const TABS = [
  { href: "/m/scan", label: "掃", sub: "掃描登分" },
  { href: "/m/list", label: "單", sub: "登分清單" },
  { href: "/m/pack", label: "包", sub: "輸出・設定" },
];

export function MobileShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="ui-app">
      <div className="ui-app-body scroll">{children}</div>
      <nav className="ui-tabbar" aria-label="手機導覽">
        {TABS.map((tab) => (
          <Link key={tab.href} href={tab.href} aria-current={pathname === tab.href || pathname.startsWith(`${tab.href}/`) ? "page" : undefined}>
            {tab.label}
            <small>{tab.sub}</small>
          </Link>
        ))}
      </nav>
    </div>
  );
}
