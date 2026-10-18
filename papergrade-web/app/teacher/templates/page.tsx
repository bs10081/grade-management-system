import type { Metadata } from "next";
import Link from "next/link";
import { TemplateStudio } from "@/components/template-studio";
import { ConsoleShell } from "@/components/console-shell";
import { Button } from "@/components/ui/button";
import { currentRole } from "@/lib/auth/page-guard";

export const metadata: Metadata = { title: "課程範本" };

export default async function TemplatesPage() {
  const role = await currentRole();
  return (
    <ConsoleShell
      role={role}
      eyebrow="COURSE MODULES"
      title="課程評量範本"
    >
      <div className="page-width grid content-start gap-4">
        <TemplateStudio />
        <div className="ui-acc">
          <details>
            <summary>相關動作</summary>
            <div className="ui-acc-body">
              <div className="flex flex-wrap gap-2.5">
                <Button variant="ghost" size="sm" render={<Link href="/teacher/papers" />}>補印與作廢</Button>
                <Button variant="ghost" size="sm" render={<Link href="/audit" />}>稽核紀錄</Button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </ConsoleShell>
  );
}