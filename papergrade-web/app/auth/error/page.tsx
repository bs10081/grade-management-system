import Link from "next/link";
import { Button } from "@/components/ui/button";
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
    <section className="page-width grid min-h-[520px] items-center gap-10 py-16 max-[1000px]:grid-cols-1">
      <div>
        <p className="eyebrow">AUTHENTICATION</p>
        <h1 className="mt-2.5 mb-6 font-heading text-[clamp(34px,4.4vw,50px)] font-medium leading-tight tracking-[-.04em]">無法進入</h1>
        <p className="max-w-[650px] text-[17px] leading-[1.85] text-muted-foreground">{message}</p>
        <div className="mt-8 flex flex-wrap gap-2.5">
          <Button size="lg" render={<Link href={target} />}>前往我的主頁</Button>
          <Button variant="outline" size="lg" render={<Link href="/" />}>返回首頁</Button>
        </div>
      </div>
    </section>
  );
}
