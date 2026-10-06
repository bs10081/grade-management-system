import Link from "next/link";
import { safeReturnPath } from "@/lib/auth/config";

export default async function AuthErrorPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string; returnTo?: string }>;
}) {
  const { code, returnTo } = await searchParams;
  const target = safeReturnPath(returnTo);
  const message = code === "IDENTITY_NOT_LINKED"
    ? "學校帳號已通過驗證，但尚未綁定 PaperGrade 使用者。請聯絡課程管理者。"
    : code === "FORBIDDEN"
      ? "這個頁面屬於其他身分（學生／助教／老師）。你的登入身分沒有進入權限。"
      : "登入流程未完成，請重新嘗試。";
  return (
    <section className="hero compact">
      <div className="hero-copy">
        <p className="eyebrow">AUTHENTICATION</p>
        <h1>無法進入</h1>
        <p>{message}</p>
        <div className="button-row">
          <Link className="button primary" href={target}>前往我的主頁</Link>
          <Link className="button secondary" href="/">返回首頁</Link>
        </div>
      </div>
    </section>
  );
}

