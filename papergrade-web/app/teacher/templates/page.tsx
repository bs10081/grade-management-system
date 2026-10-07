import type { Metadata } from "next";
import Link from "next/link";
import { TemplateStudio } from "@/components/template-studio";
import { ConsoleShell } from "@/components/console-shell";
import { currentRole } from "@/lib/auth/page-guard";

export const metadata: Metadata = { title: "課程範本" };

export default async function TemplatesPage() {
  const role = await currentRole();
  return (
    <ConsoleShell
      role={role}
      eyebrow="COURSE MODULES"
      title="課程評量範本"
      description="封裝滿分、權重、預警線與登分類別；套用時自動建立評量與每位學生的 opaque paper token。"
    >
      <div className="page-width" style={{ display: "grid", gap: 16, alignContent: "start" }}>
        <TemplateStudio />
        <div className="ui-acc">
          <details>
            <summary>相關動作</summary>
            <div className="ui-acc-body">
              <div className="button-row">
                <Link href="/teacher/papers" className="button ghost">補印與作廢</Link>
                <Link href="/audit" className="button ghost">稽核紀錄</Link>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}