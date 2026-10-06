import type { ReactNode } from "react";
import { requireRoles } from "@/lib/auth/page-guard";

/** 老師端儀表板、治理、稽核全部 teacher-only（與 API 的 requireTeacher 一致）。 */
export default async function TeacherLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireRoles(["teacher"], "/teacher");
  return children;
}

export const dynamic = "force-dynamic";
