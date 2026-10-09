"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import { EmptyState } from "./empty-state";

type Event = {
  id: string; actorName: string; action: string; targetType: string; oldValue: unknown;
  newValue: unknown; note: string; createdAt: string;
};

export function AuditTrail() {
  const [events, setEvents] = useState<Event[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { apiFetch<Event[]>("/api/audit").then(setEvents).catch((reason: Error) => setError(reason.message)); }, []);
  if (error) return <EmptyState title="無法載入稽核紀錄" message={error} />;
  if (!events) return <div className="grid min-h-[350px] place-items-center text-muted-foreground">正在載入 append-only audit trail…</div>;
  if (!events.length) return <EmptyState title="目前沒有操作紀錄" message="請先以助教登分或老師建立／套用範本，再回到此頁查看。" />;
  return (
    <section className="rounded-xl border border-border bg-card p-6.5">
      {events.map((event) => (
        <article key={event.id} className="grid grid-cols-[15px_1fr] gap-3 pb-[25px] last:pb-0">
          <div className="mt-[7px] size-2.5 rounded-full bg-[var(--ring)] shadow-[0_0_0_5px_var(--accent)]" /><div className="border-b border-border pb-5 last:border-0 last:pb-0"><div className="flex justify-between"><strong>{event.action}</strong><span className="text-[10px] text-muted-foreground">{new Date(event.createdAt).toLocaleString("zh-TW")}</span></div><p className="my-[3px] text-[10px] text-muted-foreground">{event.actorName} · {event.note}</p><details className="text-[10px]"><summary>查看前後值</summary><pre className="overflow-auto rounded-lg bg-muted p-3 text-[11px]">{JSON.stringify({ old: event.oldValue, new: event.newValue }, null, 2)}</pre></details></div>
        </article>
      ))}
    </section>
  );
}
