import Link from "next/link";

export default async function AuthErrorPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const { code } = await searchParams;
  const message = code === "IDENTITY_NOT_LINKED"
    ? "學校帳號已通過驗證，但尚未綁定 PaperGrade 使用者。請聯絡課程管理者。"
    : "登入流程未完成，請重新嘗試。";
  return (
    <section className="hero compact">
      <div className="hero-copy">
        <p className="eyebrow">AUTHENTICATION</p>
        <h1>無法登入</h1>
        <p>{message}</p>
        <Link className="button primary" href="/">返回首頁</Link>
      </div>
    </section>
  );
}

