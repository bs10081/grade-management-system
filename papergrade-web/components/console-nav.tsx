"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { badgeFor, resolveHref, useNavBadges, NAV_GROUPS } from "./nav-groups";
import type { Role } from "@/lib/domain/types";

/**
 * 桌面控制台導覽樹（左側欄）。
 *
 * 導覽樹的單一來源是 `nav-groups.ts`：手機 drawer 與這裡共用同一棵樹，
 * 角色決定可見群組（助教只看登分與輸出，老師看全部，學生只看自己的紙本），
 * 待審／差異數量直接掛在節點上，不必先进儀表板才看得到。
 * 手機（≤680px）由 CSS 收掉側欄，導覽交給 `nav-drawer.tsx`。
 */
export function ConsoleNav({ role }: { role: Role }) {
  const pathname = usePathname();
  const badges = useNavBadges(role);

  return (
    <nav className="ui-side" aria-label="控制台導覽">
      <div className="ui-brand">
        <span className="ui-brand-mark">PG</span>
        <span>
          <strong>PaperGrade</strong>
          <small>控制台</small>
        </span>
      </div>
      {NAV_GROUPS.filter((group) => group.roles.includes(role) && !group.mobileOnly).map((group) => (
        <details className="ui-navgroup" key={group.id} open>
          <summary>{group.label}</summary>
          {/* `<details>` 的內容在 shadow slot 裡：容器排 flex/grid 只看到 `summary`
           *  與 slot 兩個盒子，連結無法被排進同一列。需要一個可排的盒子。 */}
          <div className="ui-navgroup-items">
            {group.items.filter((item) => !item.mobileOnly).map((item) => {
              const badge = badgeFor(badges, item.href);
              const Icon = item.icon;
              return (
                <Link key={item.href} href={resolveHref(item, false)} aria-current={pathname === item.href ? "page" : undefined}>
                  <Icon size={15} aria-hidden />
                  {item.label}
                  {badge ? <span className="ui-badge">{badge}</span> : null}
                </Link>
              );
            })}
          </div>
        </details>
      ))}
    </nav>
  );
}
