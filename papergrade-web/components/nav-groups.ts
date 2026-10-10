"use client";

import {
  AlertCircle,
  CalendarCheck,
  FileSpreadsheet,
  FileText,
  Gauge,
  GraduationCap,
  Keyboard,
  ListChecks,
  Printer,
  Scale,
  ScanLine,
  Settings,
  ShieldCheck,
  Smartphone,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import type { Role } from "@/lib/domain/types";

export type NavItem = {
  href: string;
  /** 手機 drawer 改用此路由（例：掃描登分 → /m/scan 相機版）。 */
  mobileHref?: string;
  label: string;
  icon: LucideIcon;
  /** 只在手機 drawer 出現。 */
  mobileOnly?: boolean;
  /** 只在桌面側欄出現。 */
  desktopOnly?: boolean;
};
export type NavGroup = {
  id: string;
  label: string;
  roles: Role[];
  items: NavItem[];
  mobileOnly?: boolean;
};

/**
 * 導覽樹單一來源：桌面側欄（console-nav）與手機 drawer（nav-drawer）共用。
 *
 * 角色決定可見群組；`mobileHref` 讓手機把桌面掃描槍入口換成相機版，
 * 掃描槍（/ta/scan）在手機上收進「進階」群——點得到，但不是主路徑。
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: "grade",
    label: "登分",
    roles: ["assistant", "teacher"],
    items: [
      { href: "/ta/scan", mobileHref: "/m/scan", label: "掃描登分", icon: ScanLine },
      { href: "/m", label: "鎖定評量", icon: Smartphone, mobileOnly: true },
      { href: "/m/list", label: "登分清單", icon: ListChecks },
      { href: "/m/pack", label: "輸出・設定", icon: Settings, mobileOnly: true },
      { href: "/ta/score-sheet", label: "Code128 分數表", icon: FileText, desktopOnly: true },
    ],
  },
  {
    id: "advanced",
    label: "進階",
    roles: ["assistant", "teacher"],
    mobileOnly: true,
    items: [
      { href: "/ta/scan", label: "掃描槍模式", icon: Keyboard },
      { href: "/ta/score-sheet", label: "Code128 分數表", icon: FileText },
    ],
  },
  {
    id: "grades",
    label: "成績管理",
    roles: ["assistant", "teacher"],
    items: [
      { href: "/teacher", label: "學習風險總覽", icon: Gauge },
      { href: "/teacher/discrepancies", label: "差異回報", icon: AlertCircle },
      { href: "/teacher/gradebook", label: "成績簿與匯出", icon: FileSpreadsheet },
      { href: "/teacher/academic-operations", label: "公布・出席・補考", icon: CalendarCheck },
    ],
  },
  {
    id: "papers",
    label: "紙本",
    roles: ["assistant", "teacher"],
    items: [
      { href: "/teacher/templates", label: "評量範本", icon: FileText },
      { href: "/teacher/papers", label: "補印與作廢", icon: Printer },
    ],
  },
  { id: "audit", label: "稽核", roles: ["assistant", "teacher"], items: [{ href: "/audit", label: "操作稽核紀錄", icon: ShieldCheck }] },
  {
    id: "governance",
    label: "治理",
    roles: ["teacher"],
    items: [
      { href: "/teacher/governance", label: "政策與改分審核", icon: Scale },
    ],
  },
  { id: "me", label: "我的", roles: ["student"], items: [{ href: "/student", label: "我的紙本成績", icon: GraduationCap }] },
];

/** 依裝置解析實際連結：手機優先 mobileHref。 */
export function resolveHref(item: NavItem, mobile: boolean): string {
  return mobile ? item.mobileHref ?? item.href : item.href;
}

export type Badges = { pendingGradeChanges: number; openDiscrepancies: number };

/** 待審／差異徽章：側欄與 drawer 共用（第一門課的摘要）。 */
export function useNavBadges(role: Role): Badges | null {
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

  return badges;
}

export function badgeFor(badges: Badges | null, href: string): number | undefined {
  return href === "/teacher/governance" ? badges?.pendingGradeChanges : href === "/teacher/discrepancies" ? badges?.openDiscrepancies : undefined;
}
