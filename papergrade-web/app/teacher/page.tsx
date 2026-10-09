import type { Metadata } from "next";
import Link from "next/link";
import { TeacherDashboard } from "@/components/teacher-dashboard";
import { ConsoleShell } from "@/components/console-shell";
import { Button } from "@/components/ui/button";
import { currentRole } from "@/lib/auth/page-guard";

export const metadata: Metadata = { title: "老師風險總覽" };

export default async function TeacherPage() {
  const role = await currentRole();
  return (
    <ConsoleShell
      role={role}
      eyebrow="COURSE INTELLIGENCE"
      title="管理學 · 學習風險總覽"
      description="即時加總每位學生的權重成績、缺漏與風險分級；所有異動皆有 audit，差異回報請至對應頁面逐件核對。"
      actions={
        <>
          <Button variant="outline" render={<Link href="/audit" />}>稽核紀錄</Button>
          <Button variant="outline" render={<Link href="/teacher/gradebook" />}>匯出成績簿</Button>
        </>
      }
    >
      <div className="page-width grid content-start gap-4">
        <TeacherDashboard />
        <div className="ui-acc">
          <details>
            <summary>資料品質跟進</summary>
            <div className="ui-acc-body">
              <div className="flex flex-wrap gap-2.5">
                <Button variant="ghost" render={<Link href="/teacher/discrepancies" />}>學生差異回報</Button>
                <Button variant="ghost" render={<Link href="/teacher/governance" />}>改分審核</Button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}
