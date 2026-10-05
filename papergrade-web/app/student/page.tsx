import type { Metadata } from "next";
import { StudentPortal } from "@/components/student-portal";

export const metadata: Metadata = { title: "我的紙本成績" };

export default function StudentPage() {
  return (
    <div className="page-width page-shell">
      <header className="page-heading"><div><p className="eyebrow">STUDENT PORTAL</p><h1>我的紙本成績</h1></div><p>掃描紙本 QR 後，系統先驗證登入身分與紙本 ownership，再回傳成績。</p></header>
      <StudentPortal />
    </div>
  );
}
