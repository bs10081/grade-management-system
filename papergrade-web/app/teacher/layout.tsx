import type { ReactNode } from "react";
import { requireRoles, STAFF_ROLES } from "@/lib/auth/page-guard";

/** 成績管理區段助教與老師同權；政策動作由服務端 requireTeacher 把關。 */
export default async function TeacherLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireRoles(STAFF_ROLES, "/teacher");
  return children;
}

export const dynamic = "force-dynamic";
