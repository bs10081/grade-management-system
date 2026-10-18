import { redirect } from "next/navigation";
import { configuredAuthenticationMode } from "@/lib/auth/config";
import { getCurrentUser } from "@/lib/session";
import type { Role } from "@/lib/domain/types";

/**
 * 頁面層的路由守門（各區段的 server layout 呼叫）。
 *
 * API 端點本來就各自 `requireUser` / `requireTeacher`，這裡補的是「頁面」：
 * 沒有 session 就導向登入頁（帶回该区段的首頁）；身分不符就導向「無法進入」頁，
 * 而不是讓助教看到老師儀表板、學生看到别人的 QR 結果。
 *
 * 為什麼放在 layout 而不是根 layout：Next 16 的根 layout 拿不到 pathname
 * （`useSelectedLayoutSegments` 在根 layout 是 build 錯誤），而每個區段的 layout
 * 本來就知道自己守的是哪一段，直接把它當成 `returnTo` 最準確。
 *
 * Demo 展示模式刻意跳過：它的機制就是右上角切換身分（lib/session.ts 的
 * DEMO_SESSIONS），正式模式（oidc / local）才套用这套守門。
 */
export const STAFF_ROLES: Role[] = ["assistant", "teacher"];
export const ALL_ROLES: Role[] = ["student", "assistant", "teacher"];

export const HOME_BY_ROLE: Record<Role, string> = {
  student: "/student",
  assistant: "/ta/scan",
  teacher: "/teacher",
};

/** 頁面殼層需要實際身分（layout 已守門，這裡只供導覽/動作顯示）。 */
export async function currentRole(): Promise<Role> {
  const user = await getCurrentUser();
  return user?.role ?? "student";
}

export async function requireRoles(roles: Role[], returnTo: string): Promise<void> {
  if (configuredAuthenticationMode() === "demo") return;

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`);
  }
  if (!roles.includes(user.role)) {
    redirect(`/auth/error?code=FORBIDDEN&returnTo=${encodeURIComponent(HOME_BY_ROLE[user.role])}`);
  }
}
