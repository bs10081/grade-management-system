"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/client-api";
import type { Role } from "@/lib/domain/types";

type Session = { current: { id: string; displayName: string; role: Role } | null };

/**
 * 客戶端需要知道「我是誰」才能隱藏政策動作按鈕（權重、門檻、審核、公布、補考）。
 * 真正的把關在服務端 requireTeacher；這裡只是不讓助教按到必然 403 的按鈕。
 */
export function useCurrentRole(): Role | null {
  const [role, setRole] = useState<Role | null>(null);
  useEffect(() => {
    apiFetch<Session>("/api/session")
      .then((session) => setRole(session.current?.role ?? null))
      .catch(() => setRole(null));
  }, []);
  return role;
}
