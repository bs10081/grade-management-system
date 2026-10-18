import type { ReactNode } from "react";
import { requireRoles, STAFF_ROLES } from "@/lib/auth/page-guard";
import { MobileShell } from "@/components/mobile/mobile-shell";

/** 手機登分 App 是助教／老師工具：先過身分守門，再套 client 殼。 */
export default async function MobileLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireRoles(STAFF_ROLES, "/m/scan");
  return <MobileShell>{children}</MobileShell>;
}

export const dynamic = "force-dynamic";
