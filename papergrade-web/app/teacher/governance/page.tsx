import type { Metadata } from "next";
import Link from "next/link";
import { GradeGovernanceManager } from "@/components/grade-governance-manager";
import { ConsoleShell } from "@/components/console-shell";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "成績治理與改分審核（老師）" };

export default function GradeGovernancePage() {
  return (
    <ConsoleShell
      role="teacher"
      eyebrow="GRADE GOVERNANCE"
      title="成績治理與改分審核"
      description="以課程鎖、寫入後鎖定、差額送審、樂觀版本與完整 audit 控制高風險改分。"
    >
      <div className="page-width">
        <GradeGovernanceManager />
        <div className="ui-acc">
          <details>
            <summary>相關動作</summary>
            <div className="ui-acc-body">
              <div className="flex flex-wrap gap-2.5">
                <Button variant="ghost" size="sm" render={<Link href="/audit" />}>稽核紀錄</Button>
                <Button variant="ghost" size="sm" render={<Link href="/teacher/gradebook" />}>成績簿權重</Button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}
