import { describe, expect, it, vi } from "vitest";
import { getTeacherDashboard } from "@/lib/domain/dashboard-service";
import { createBonus } from "@/lib/domain/bonus-service";
import { recordAttendanceEvent, revokeAttendance } from "@/lib/domain/attendance-service";
import { LivePoller } from "@/hooks/use-live-dashboard";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";

function repo() {
  return createMemoryRepository(makeSeedState());
}

describe("全班即時 Dashboard（server 端）", () => {
  it("回傳全班學生 + server-side calculatedAt", () => {
    const r = repo();
    const dashboard = getTeacherDashboard(r, r.findUser("user-teacher")!, DEMO_COURSE_ID);
    expect(dashboard.students).toHaveLength(4);
    const calculatedAt = Date.parse(dashboard.calculatedAt);
    expect(Number.isNaN(calculatedAt)).toBe(false);
    // 時間戳必須是当下時間附近（不是 seed 的固定時間）
    expect(Math.abs(Date.now() - calculatedAt)).toBeLessThan(60_000);
  });

  it("每列含加分摘要與出缺勤摘要；加分與出席寫入後下一抓即可見", () => {
    const r = repo();
    const teacher = r.findUser("user-teacher")!;
    createBonus(r, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: "2026-07-12",
      target: "semester", points: 1.5, reason: "即時刷新測試", idempotencyKey: "d-bonus",
    });
    recordAttendanceEvent(r, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-ben", date: "2026-07-13",
      recordType: "absent", note: "", reason: "掃描缺席", idempotencyKey: "d-att",
    });
    const dashboard = getTeacherDashboard(r, teacher, DEMO_COURSE_ID);
    const amy = dashboard.students.find((row) => row.student.id === "user-amy")!;
    const ben = dashboard.students.find((row) => row.student.id === "user-ben")!;
    expect(amy.bonusSummary.semester).toBe(1.5);
    expect(amy.attendance.absent).toBe(0);
    expect(ben.attendance.absent).toBe(1);
    expect(ben.attendance.lastDate).toBe("2026-07-13");
  });

  it("撤銷出缺勤後摘要回到 0；同日多筆 active 列為歧義日", () => {
    const r = repo();
    const teacher = r.findUser("user-teacher")!;
    const created = recordAttendanceEvent(r, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-cara", date: "2026-07-14",
      recordType: "late", note: "", reason: "遲到登記", idempotencyKey: "d-late",
    });
    revokeAttendance(r, teacher, created.record.id, { reason: "更正撤銷", idempotencyKey: "d-rev" });
    let dashboard = getTeacherDashboard(r, teacher, DEMO_COURSE_ID);
    expect(dashboard.students.find((row) => row.student.id === "user-cara")!.attendance.late).toBe(0);

    // 舊資料（0007 允許同日多狀態）直接寫入兩筆 active → 歧義清單
    recordAttendanceEvent(r, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-david", date: "2026-07-15",
      recordType: "absent", note: "", reason: "缺席", idempotencyKey: "d-a1",
    });
    r.saveAttendance({
      id: "legacy-dup", courseId: DEMO_COURSE_ID, studentUserId: "user-david",
      date: "2026-07-15", recordType: "leave", note: "舊資料", recordedBy: teacher.id,
      createdAt: new Date().toISOString(),
    });
    dashboard = getTeacherDashboard(r, teacher, DEMO_COURSE_ID);
    const david = dashboard.students.find((row) => row.student.id === "user-david")!;
    expect(david.attendance.ambiguousDates).toEqual(["2026-07-15"]);
  });

  it("學生不能讀全班 Dashboard", () => {
    const r = repo();
    expect(() => getTeacherDashboard(r, r.findUser("user-amy")!, DEMO_COURSE_ID))
      .toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
  });
});

describe("Dashboard 刷新 hook（LivePoller）", () => {
  it("不重疊請求：in-flight 時 poll() 不再發新請求", async () => {
    let resolveFirst: ((value: number) => void) | null = null;
    const fetcher = vi.fn((_signal: AbortSignal) => new Promise<number>((resolve) => { resolveFirst = resolve; }));
    const poller = new LivePoller<number>({ fetcher, onData: () => undefined, onError: () => undefined });
    const first = poller.poll();
    expect(poller.inFlight).toBe(true);
    await poller.poll(); // 應該直接略過
    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFirst!(1);
    await first;
    expect(poller.inFlight).toBe(false);
  });

  it("切課程：dispose 取消舊請求，舊回覆不寫入狀態", async () => {
    let resolveFirst: ((value: string) => void) | null = null;
    let aborted = false;
    const onData = vi.fn();
    const poller = new LivePoller<string>({
      fetcher: (signal) => {
        signal.addEventListener("abort", () => { aborted = true; });
        return new Promise<string>((resolve) => { resolveFirst = resolve; });
      },
      onData,
      onError: () => undefined,
    });
    const first = poller.poll();
    poller.dispose();
    expect(aborted).toBe(true);
    resolveFirst!("stale");
    const fresh = await first;
    expect(fresh).toBe(false);
    expect(onData).not.toHaveBeenCalled();
  });

  it("背景頁暫停排程；重回可見重新排程", () => {
    let visible = true;
    let timer: (() => void) | null = null;
    const poller = new LivePoller<number>({
      fetcher: async () => 1,
      onData: () => undefined,
      onError: () => undefined,
      isVisible: () => visible,
      setTimer: (fn) => { timer = fn; return fn; },
      clearTimer: () => { timer = null; },
    });
    poller.schedule();
    expect(poller.scheduled).toBe(true);
    visible = false;
    poller.pause();
    expect(poller.scheduled).toBe(false);
    poller.schedule(); // 背景時不排
    expect(poller.scheduled).toBe(false);
    visible = true;
    poller.schedule();
    expect(poller.scheduled).toBe(true);
  });

  it("失敗退避：連續失敗拉長下次間隔，成功後回到正常", async () => {
    const delays: number[] = [];
    let fail = true;
    const poller = new LivePoller<number>({
      intervalMs: 1000,
      fetcher: async () => { if (fail) throw new Error("boom"); return 1; },
      onData: () => undefined,
      onError: () => undefined,
      setTimer: (fn, ms) => { delays.push(ms); return fn; },
      clearTimer: () => undefined,
    });
    await poller.poll();
    poller.schedule();
    expect(delays.at(-1)).toBe(2000); // 1 次失敗 → 2 倍
    fail = false;
    await poller.poll();
    poller.schedule();
    expect(delays.at(-1)).toBe(1000);
    expect(poller.backoffFailures).toBe(0);
  });

  it("退避有上限：連續失敗最多 5 倍間隔", async () => {
    const delays: number[] = [];
    const poller = new LivePoller<number>({
      intervalMs: 1000,
      fetcher: async () => { throw new Error("down"); },
      onData: () => undefined,
      onError: () => undefined,
      setTimer: (fn, ms) => { delays.push(ms); return fn; },
      clearTimer: () => undefined,
    });
    for (let i = 0; i < 8; i++) { await poller.poll(); poller.schedule(); }
    expect(delays.at(-1)).toBe(5000);
  });
});
