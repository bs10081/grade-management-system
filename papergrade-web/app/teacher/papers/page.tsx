import type { Metadata } from "next";
import Link from "next/link";
import { PaperLifecycleManager } from "@/components/paper-lifecycle-manager";
import { ConsoleShell } from "@/components/console-shell";
import { Button } from "@/components/ui/button";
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
      <div className="page-width grid content-start gap-4">
        <PaperLifecycleManager />
        <div className="ui-acc">
          <details>
            <summary>相關動作</summary>
            <div className="ui-acc-body">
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