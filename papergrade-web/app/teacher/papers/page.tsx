import type { Metadata } from "next";
import Link from "next/link";
import { PaperLifecycleManager } from "@/components/paper-lifecycle-manager";
import { ConsoleShell } from "@/components/console-shell";
import { currentRole } from "@/lib/auth/page-guard";

export const metadata: Metadata = { title: "紙本生命週期" };

export default async function PaperLifecyclePage() {
  const role = await currentRole();
  return (
    <ConsoleShell
      role={role}
      eyebrow="PAPER LIFECYCLE"
      title="紙本補印與作廢"
      description="補印會建立新版本與新 QR，舊 token 立即 superseded；所有操作均需原因、版本檢查與 audit。"
    >
      <div className="page-width" style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <PaperLifecycleManager />
        <div className="ui-acc">
          <details>
            <summary>相關動作</summary>
            <div className="ui-acc-body">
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