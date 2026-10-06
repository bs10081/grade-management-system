import type { ReactNode } from "react";
import { requireRoles } from "@/lib/auth/page-guard";

/** 學生端只開給學生；助教／老師請走登分與治理區。 */
export default async function StudentLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireRoles(["student"], "/student");
  return children;
}

export const dynamic = "force-dynamic";
