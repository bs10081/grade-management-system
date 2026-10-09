import type { Metadata } from "next";
import Link from "next/link";
import { AcademicOperationsManager } from "@/components/academic-operations-manager";
import { ConsoleShell } from "@/components/console-shell";
import { Button } from "@/components/ui/button";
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
      <div className="page-width grid content-start gap-4">
        <AcademicOperationsManager />
        <div className="ui-acc">
          <details>
            <summary>相關動作</summary>
            <div className="ui-acc-body">
              <p className="m-0 text-muted-foreground">沒有可補的主考時，請先從評量範本建立 midterm／final／workshop 主考。</p>
              <div className="flex flex-wrap gap-2.5">
                <Button variant="ghost" size="sm" render={<Link href="/teacher/templates" />}>評量範本</Button>
                <Button variant="ghost" size="sm" render={<Link href="/audit" />}>稽核紀錄</Button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}