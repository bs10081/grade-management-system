import type { ReactNode } from "react";
import { requireRoles, STAFF_ROLES } from "@/lib/auth/page-guard";

/** 操作稽核紀錄：助教要看得到自己留下的軌跡。 */
export default async function AuditLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireRoles(STAFF_ROLES, "/audit");
  return children;
}

export const dynamic = "force-dynamic";
