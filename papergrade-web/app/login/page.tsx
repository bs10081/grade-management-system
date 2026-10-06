import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/login-form";
import { assertAuthenticationConfiguration, safeReturnPath } from "@/lib/auth/config";
import { getCurrentUser } from "@/lib/session";

export const metadata: Metadata = { title: "登入" };

/**
 * 帳號密碼登入頁（`PAPERGRADE_AUTH_MODE=local`）。
 *
 * 已登入就直接回到 `returnTo`；demo／oidc 模式不提供本機表單，直接回首頁，
 * 避免同時存在兩條登入路徑。
 */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ returnTo?: string }> }) {
  const { returnTo } = await searchParams;
  if (assertAuthenticationConfiguration() !== "local") redirect("/");
  if (await getCurrentUser()) redirect(safeReturnPath(returnTo));
  const target = safeReturnPath(returnTo);

  return (
    <section className="hero compact page-width">
      <div className="hero-copy login-copy">
        <p className="eyebrow">SIGN IN</p>
        <h1>登入 PaperGrade</h1>
        <p className="hero-lede">
          學生以<strong>學號</strong>登入；助教與老師以<strong>帳號</strong>登入。
          系統只依伺服器端 session 決定身分與權限，登出會立即撤銷該 session。
        </p>
      </div>
      <LoginForm returnTo={target} />
    </section>
  );
}
