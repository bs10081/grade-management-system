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
  if (!events) return <div className="lookup-loading">正在載入 append-only audit trail…</div>;
  if (!events.length) return <EmptyState title="目前沒有操作紀錄" message="請先以助教登分或老師建立／套用範本，再回到此頁查看。" />;
  return (
    <section className="panel audit-list">
      {events.map((event) => (
        <article key={event.id}>
          <div className="audit-dot" /><div><div><strong>{event.action}</strong><span>{new Date(event.createdAt).toLocaleString("zh-TW")}</span></div><p>{event.actorName} · {event.note}</p><details><summary>查看前後值</summary><pre>{JSON.stringify({ old: event.oldValue, new: event.newValue }, null, 2)}</pre></details></div>
        </article>
      ))}
    </section>
  );
}
