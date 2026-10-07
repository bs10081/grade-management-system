"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import type { Role } from "@/lib/domain/types";

type NavItem = { href: string; label: string; badge?: number };
type NavGroup = { id: string; label: string; roles: Role[]; items: NavItem[] };

/**
 * 桌面控制台導覽樹。
 *
 * 取代 `components/header.tsx` 的 9 個平鋪連結：角色決定可見群組
 * （助教只看登分與輸出，老師看全部，學生只看自己的紙本），
 * 待審／差異數量直接掛在節點上，不必先进儀表板才看得到。
 */
const NAV_GROUPS: NavGroup[] = [
  {
    id: "grade",
    label: "登分",
    roles: ["assistant", "teacher"],
    items: [
      { href: "/ta/scan", label: "掃描登分" },
      { href: "/ta/score-sheet", label: "Code128 分數表" },
      { href: "/m/list", label: "登分清單" },
    ],
  },
  {
    id: "grades",
    label: "成績管理",
    roles: ["assistant", "teacher"],
    items: [
      { href: "/teacher", label: "學習風險總覽" },
      { href: "/teacher/discrepancies", label: "差異回報" },
      { href: "/teacher/gradebook", label: "成績簿與匯出" },
      { href: "/teacher/academic-operations", label: "公布・出席・補考" },
    ],
  },
  {
    id: "papers",
    label: "紙本",
    roles: ["assistant", "teacher"],
    items: [
      { href: "/teacher/templates", label: "評量範本" },
      { href: "/teacher/papers", label: "補印與作廢" },
    ],
  },
  { id: "audit", label: "稽核", roles: ["assistant", "teacher"], items: [{ href: "/audit", label: "操作稽核紀錄" }] },
  {
    id: "governance",
    label: "治理",
    roles: ["teacher"],
    items: [
      { href: "/teacher/governance", label: "政策與改分審核" },
    ],
  },
  { id: "me", label: "我的", roles: ["student"], items: [{ href: "/student", label: "我的紙本成績" }] },
];

type Badges = { pendingGradeChanges: number; openDiscrepancies: number };

export function ConsoleNav({ role }: { role: Role }) {
  const pathname = usePathname();
  const [badges, setBadges] = useState<Badges | null>(null);

  useEffect(() => {
    if (role !== "teacher" && role !== "assistant") return;
    apiFetch<{ id: string; name: string; term: string; role: string }[]>("/api/courses")
      .then((courses) => {
        if (!courses.length) return undefined;
        return apiFetch<{ summary: Badges }>(`/api/teacher/dashboard?courseId=${encodeURIComponent(courses[0].id)}`);
      })
      .then((dashboard) => {
        if (dashboard) setBadges({ pendingGradeChanges: dashboard.summary.pendingGradeChanges, openDiscrepancies: dashboard.summary.openDiscrepancies });
      })
      .catch(() => setBadges(null));
  }, [role]);

  const badgeFor = (href: string) =>
    href === "/teacher/governance" ? badges?.pendingGradeChanges : href === "/teacher/discrepancies" ? badges?.openDiscrepancies : undefined;

  return (
    <nav className="ui-side" aria-label="控制台導覽">
      <div className="ui-brand">
        <span className="ui-brand-mark">PG</span>
        <span>
          <strong>PaperGrade</strong>
          <small>控制台</small>
        </span>
      </div>
      {NAV_GROUPS.filter((group) => group.roles.includes(role)).map((group) => (
        <details className="ui-navgroup" key={group.id} open>
          <summary>{group.label}</summary>
          {/* `<details>` 的內容在 shadow slot 裡：容器排 flex/grid 只看到 `summary`
           *  與 slot 兩個盒子，連結無法被排進同一列。手機導覽列需要一個可排的盒子。 */}
          <div className="ui-navgroup-items">
            {group.items.map((item) => {
              const badge = badgeFor(item.href);
              return (
                <Link key={item.href} href={item.href} aria-current={pathname === item.href ? "page" : undefined}>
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
