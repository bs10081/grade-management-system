import type { ReactNode } from "react";
import { requireRoles } from "@/lib/auth/page-guard";

/** 政策槓桿（課程鎖、門檻、權重審核）與改分審核是老師專屬；助教由服務端 requireTeacher 擋寫入。 */
export default async function GradeGovernanceLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireRoles(["teacher"], "/teacher/governance");
  return children;
}

export const dynamic = "force-dynamic";
