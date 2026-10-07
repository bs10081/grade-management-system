import type { Metadata } from "next";
import Link from "next/link";
import { TeacherDashboard } from "@/components/teacher-dashboard";
import { ConsoleShell } from "@/components/console-shell";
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
          <Link href="/audit" className="button secondary">稽核紀錄</Link>
          <Link href="/teacher/gradebook" className="button secondary">匯出成績簿</Link>
        </>
      }
    >
      <div className="page-width" style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <TeacherDashboard />
        <div className="ui-acc">
          <details>
            <summary>資料品質跟進</summary>
            <div className="ui-acc-body">
              <div className="button-row">
                <Link href="/teacher/discrepancies" className="button ghost">學生差異回報</Link>
                <Link href="/teacher/governance" className="button ghost">改分審核</Link>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}