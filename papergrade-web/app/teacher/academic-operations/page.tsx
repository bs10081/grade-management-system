import type { Metadata } from "next";
import Link from "next/link";
import { AcademicOperationsManager } from "@/components/academic-operations-manager";
import { ConsoleShell } from "@/components/console-shell";
import { currentRole } from "@/lib/auth/page-guard";

export const metadata: Metadata = { title: "公布、出席與補考" };

export default async function AcademicOperationsPage() {
  const role = await currentRole();
  return (
    <ConsoleShell
      role={role}
      eyebrow="ACADEMIC OPERATIONS"
      title="公布、出席與補考"
      description="未公布成績對學生完全隱藏；請假在計算時回溯 bypass，補考以獨立 assessment 與採計政策保留來源。"
    >
      <div className="page-width" style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <AcademicOperationsManager />
        <div className="ui-acc">
          <details>
            <summary>相關動作</summary>
            <div className="ui-acc-body">
              <p className="muted" style={{ margin: 0 }}>沒有可補的主考時，請先從評量範本建立 midterm／final／workshop 主考。</p>
              <div className="button-row">
                <Link href="/teacher/templates" className="button ghost">評量範本</Link>
                <Link href="/audit" className="button ghost">稽核紀錄</Link>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}