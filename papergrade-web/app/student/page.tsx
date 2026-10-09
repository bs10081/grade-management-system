import type { Metadata } from "next";
import { StudentPortal } from "@/components/student-portal";

export const metadata: Metadata = { title: "我的紙本成績" };

export default function StudentPage() {
  return (
    <div className="page-width page-shell">
      <header className="mb-9 flex items-end justify-between gap-[30px] border-b border-border pb-6 max-[1000px]:flex-col max-[1000px]:items-start">
        <div><p className="eyebrow">STUDENT PORTAL</p><h1 className="m-0 font-heading text-[clamp(34px,4.4vw,50px)] font-medium tracking-[-.04em]">我的紙本成績</h1></div>
        <p className="m-0 max-w-[440px] text-[13px] text-muted-foreground max-[1000px]:w-auto">掃描紙本 QR 後，系統先驗證登入身分與紙本 ownership，再回傳成績。</p>
      </header>
      <StudentPortal />
    </div>
  );
}
