import type { ReactNode } from "react";
import { requireRoles, ALL_ROLES } from "@/lib/auth/page-guard";

/**
 * 紙本核對頁 `/p/<token>`：任何登入身分都能開，但一定要登入。
 * ownership 由 API 把關（他人的 token 一律 404），這裡只擋未登入的直接存取。
 */
export default async function PaperLayout({ children }: Readonly<{ children: ReactNode }>) {
  await requireRoles(ALL_ROLES, "/student");
  return children;
}

export const dynamic = "force-dynamic";
