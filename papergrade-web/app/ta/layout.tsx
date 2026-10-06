import type { ReactNode } from "react";
import { requireRoles, STAFF_ROLES } from "@/lib/auth/page-guard";

/** 助教桌面控制台（快速登分／分數表）只開給助教與老師。 */
export default async function TaLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireRoles(STAFF_ROLES, "/ta/scan");
  return children;
}

export const dynamic = "force-dynamic";
