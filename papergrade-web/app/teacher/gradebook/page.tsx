import type { Metadata } from "next";
import Link from "next/link";
import { GradebookManager } from "@/components/gradebook-manager";
import { ConsoleShell } from "@/components/console-shell";
import { currentRole } from "@/lib/auth/page-guard";

export const metadata: Metadata = { title: "成績簿設定與匯出" };

export default async function GradebookPage() {
  const role = await currentRole();
  return (
    <ConsoleShell
      role={role}
      eyebrow="GRADEBOOK GOVERNANCE"
      title="成績簿設定與匯出"
      description="保留舊版分類計算語意，並以版本與 checksum 建立可追溯的教師匯出。"
    >
      <div className="page-width" style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <GradebookManager />
        <div className="ui-acc">
          <details>
            <summary>相關動作</summary>
            <div className="ui-acc-body">
              <div className="button-row">
                <Link href="/audit" className="button ghost">稽核紀錄</Link>
                <Link href="/teacher/academic-operations" className="button ghost">公布・撤回</Link>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}