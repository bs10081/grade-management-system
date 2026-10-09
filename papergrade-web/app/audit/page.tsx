import type { Metadata } from "next";
import Link from "next/link";
import { AuditTrail } from "@/components/audit-trail";
import { ConsoleShell } from "@/components/console-shell";
import { Button } from "@/components/ui/button";
import { currentRole } from "@/lib/auth/page-guard";

export const metadata: Metadata = { title: "稽核紀錄" };

export default async function AuditPage() {
  const role = await currentRole();
  return (
    <ConsoleShell
      role={role}
      eyebrow="APPEND-ONLY HISTORY"
      title="操作稽核紀錄"
      description="助教與老師都可追溯每次成績與範本變更的操作者、時間、原因與前後值。"
    >
      <div className="page-width grid content-start gap-4">
        <AuditTrail />
        <div className="ui-acc">
          <details>
            <summary>快速跳轉</summary>
            <div className="ui-acc-body">
              <div className="flex flex-wrap gap-2.5">
                <Button variant="ghost" render={<Link href="/teacher/governance" />}>改分審核</Button>
                <Button variant="ghost" render={<Link href="/teacher/discrepancies" />}>差異回報</Button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}