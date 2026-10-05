import type { Metadata } from "next";
import Link from "next/link";
import { AuditTrail } from "@/components/audit-trail";
import { ConsoleShell } from "@/components/console-shell";

export const metadata: Metadata = { title: "稽核紀錄" };

export default function AuditPage() {
  return (
    <ConsoleShell
      role="teacher"
      eyebrow="APPEND-ONLY HISTORY"
      title="操作稽核紀錄"
      description="老師可追溯每次成績與範本變更的操作者、時間、原因與前後值。"
    >
      <div className="page-width" style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <AuditTrail />
        <div className="ui-acc">
          <details>
            <summary>快速跳轉</summary>
            <div className="ui-acc-body">
              <div className="button-row">
                <Link href="/teacher/governance" className="button ghost">改分審核</Link>
                <Link href="/teacher/discrepancies" className="button ghost">差異回報</Link>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}