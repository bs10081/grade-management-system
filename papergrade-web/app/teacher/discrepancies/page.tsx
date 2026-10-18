import type { Metadata } from "next";
import Link from "next/link";
import { DiscrepancyManager } from "@/components/discrepancy-manager";
import { ConsoleShell } from "@/components/console-shell";
import { Button } from "@/components/ui/button";
import { currentRole } from "@/lib/auth/page-guard";

export const metadata: Metadata = { title: "成績差異回報" };

export default async function DiscrepanciesPage() {
  const role = await currentRole();
  return (
    <ConsoleShell
      role={role}
      eyebrow="GRADE RECONCILIATION"
      title="成績差異回報"
    >
      <div className="page-width grid content-start gap-4">
        <DiscrepancyManager />
        <div className="ui-acc">
          <details>
            <summary>處理流程與相關動作</summary>
            <div className="ui-acc-body">
              <p className="m-0 text-muted-foreground">核對屬實時，正式改分請走改分審核佇列（版本鎖＋原因＋audit）；駁回請附說明，學生可見。</p>
              <div className="flex flex-wrap gap-2.5">
                <Button variant="ghost" render={<Link href="/teacher/governance" />}>改分審核</Button>
                <Button variant="ghost" render={<Link href="/audit" />}>稽核紀錄</Button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}
