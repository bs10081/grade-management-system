import type { ReactNode } from "react";
import { requireRoles } from "@/lib/auth/page-guard";

/** 稽核紀錄是老師專屬。 */
export default async function AuditLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireRoles(["teacher"], "/audit");
  return children;
}

export const dynamic = "force-dynamic";
