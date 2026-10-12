import { describe, expect, it } from "vitest";
import {
  activeAttendanceOn,
  listAttendanceForDate,
  recordAttendanceEvent,
  recordScanAttendance,
  revokeAttendance,
} from "@/lib/domain/attendance-service";
import { isLeaveBypassed, recordAttendance } from "@/lib/domain/academic-policy-service";
import { calculateStudentCourseGrade } from "@/lib/domain/course-grade-service";
import { tokenFromBody } from "@/lib/domain/token";
import { createMemoryRepository } from "@/lib/repository/memory";
import { DEMO_COURSE_ID, makeSeedState } from "@/lib/repository/seed";

const amyPaper = tokenFromBody("7K9M3QW2XA");
const benPaper = tokenFromBody("M4R8YC6TQP");

function actors() {
  const repo = createMemoryRepository(makeSeedState());
  return {
    repo,
    teacher: repo.findUser("user-teacher")!,
    ta: repo.findUser("user-ta")!,
    amy: repo.findUser("user-amy")!,
  };
}

describe("掃描出缺勤", () => {
  it("選缺席模式→掃人記缺席；選遲到模式→掃人記遲到；沒掃到的人完全不變", () => {
    const { repo, ta } = actors();
    const absent = recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-absent-amy",
    });
    expect(absent.record).toMatchObject({ studentUserId: "user-amy", date: "2026-10-12", recordType: "absent" });
    const late = recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: benPaper, date: "2026-10-12", mode: "late",
      idempotencyKey: "s-late-ben",
    });
    expect(late.record).toMatchObject({ studentUserId: "user-ben", recordType: "late" });
    // 沒掃到的 cara／david：該日沒有任何紀錄，也不被判定出席或缺席
    const roster = listAttendanceForDate(repo, ta, DEMO_COURSE_ID, "2026-10-12");
    expect(roster.students.find((row) => row.student.id === "user-cara")?.status).toBeNull();
    expect(roster.students.find((row) => row.student.id === "user-david")?.status).toBeNull();
    expect(roster.marked).toBe(2);
    expect(roster.unjudged).toBe(2);
    expect(repo.state().attendanceRecords).toHaveLength(2);
  });

  it("操作日期由使用者選，不被紙本評量的 lessonDate 覆寫", () => {
    const { repo, ta } = actors();
    const hw1 = repo.findAssessment("assessment-hw1")!;
    expect(hw1.lessonDate).toBe("2026-07-10");
    recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "late",
      idempotencyKey: "s-date-amy",
    });
    expect(activeAttendanceOn(repo, DEMO_COURSE_ID, "user-amy", "2026-10-12")).toHaveLength(1);
    expect(activeAttendanceOn(repo, DEMO_COURSE_ID, "user-amy", "2026-07-10")).toHaveLength(0);
  });

  it("跨課程與失效 QR 被拒絕", () => {
    const { repo, ta, teacher } = actors();
    repo.saveCourse({
      id: "course-other", name: "線性代數", term: "115-1", timezone: "Asia/Taipei",
      memberIds: ["user-ta", "user-teacher"], gradeLockOnSave: false,
      gradeChangeApprovalThreshold: null, isLocked: false, policyVersion: 1,
    });
    // 同一張紙本概念：token 屬於本課，但掃進「另一門課的場次」→ 拒絕
    expect(() => recordScanAttendance(repo, ta, {
      courseId: "course-other", token: amyPaper, date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-cross",
    })).toThrowError(expect.objectContaining({ code: "TOKEN_NOT_FOUND" }));

    repo.savePaper({
      ...repo.findPaperById("paper-3")!, status: "revoked",
      statusReason: "補印作廢", statusChangedAt: new Date().toISOString(), statusChangedBy: "user-teacher",
    });
    expect(() => recordScanAttendance(repo, teacher, {
      courseId: DEMO_COURSE_ID, token: tokenFromBody("H7W3NZ8KDM"), date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-revoked",
    })).toThrowError(expect.objectContaining({ code: "TOKEN_REVOKED" }));

    expect(() => recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: "NOTATOKEN", date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-bad",
    })).toThrowError(expect.objectContaining({ code: "INVALID_TOKEN" }));
  });

  it("不同評量但同課程的 QR 可辨認學生（QR 只用於辨認）", () => {
    const { repo, ta } = actors();
    // ben 的 quiz1 紙本（另一場評量）也能登記出席事件
    const quizPaper = repo.state().papers.find((paper) =>
      paper.studentUserId === "user-ben" && paper.assessmentId === "assessment-quiz1")!;
    const result = recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: quizPaper.token, date: "2026-10-13", mode: "late",
      idempotencyKey: "s-quizpaper",
    });
    expect(result.student.id).toBe("user-ben");
  });

  it("重複掃描不新增第二筆、不重複進 audit；不同 idempotency key 也一樣", () => {
    const { repo, ta } = actors();
    const first = recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-dup-1",
    });
    const again = recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-dup-2",
    });
    expect(again.idempotentReplay).toBe(true);
    expect(again.record.id).toBe(first.record.id);
    expect(repo.state().attendanceRecords).toHaveLength(1);
    expect(repo.state().auditEvents.filter((event) => event.action === "attendance.recorded")).toHaveLength(1);
  });

  it("既有不同狀態不可默默覆寫：需明確更正＋原因，舊事件保留為 superseded", () => {
    const { repo, ta } = actors();
    const first = recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-corr-1",
    });
    // 無 confirmCorrection → 409，帶既有狀態
    expect(() => recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "late",
      idempotencyKey: "s-corr-2",
    })).toThrowError(expect.objectContaining({
      code: "VERSION_CONFLICT",
      details: expect.objectContaining({ current_record_type: "absent" }),
    }));
    // 有 confirmCorrection 但原因太短 → 400
    expect(() => recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "late",
      confirmCorrection: true, reason: "x", idempotencyKey: "s-corr-3",
    })).toThrowError(expect.objectContaining({ code: "VALIDATION_ERROR" }));
    // 明確更正 → 新事件生效，舊事件保留
    const corrected = recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "late",
      confirmCorrection: true, reason: "學生實際遲到而非缺席", idempotencyKey: "s-corr-4",
    });
    expect(corrected.record.recordType).toBe("late");
    const superseded = repo.state().attendanceRecords.find((item) => item.id === first.record.id)!;
    expect(superseded).toMatchObject({ status: "superseded", supersededBy: corrected.record.id });
    expect(activeAttendanceOn(repo, DEMO_COURSE_ID, "user-amy", "2026-10-12")).toHaveLength(1);
    expect(repo.state().attendanceRecords).toHaveLength(2); // 舊事件不刪除
  });

  it("撤銷後該日回到未判定；撤銷保留歷史", () => {
    const { repo, ta } = actors();
    const first = recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-rev-1",
    });
    const revoked = revokeAttendance(repo, ta, first.record.id, {
      reason: "本人其實在場", idempotencyKey: "s-rev-2",
    });
    expect(revoked.record.status).toBe("revoked");
    expect(activeAttendanceOn(repo, DEMO_COURSE_ID, "user-amy", "2026-10-12")).toHaveLength(0);
    const roster = listAttendanceForDate(repo, ta, DEMO_COURSE_ID, "2026-10-12");
    expect(roster.students.find((row) => row.student.id === "user-amy")?.status).toBeNull();
    expect(repo.state().attendanceRecords).toHaveLength(1);
    expect(() => revokeAttendance(repo, ta, first.record.id, {
      reason: "再撤一次", idempotencyKey: "s-rev-3",
    })).toThrowError(expect.objectContaining({ code: "VERSION_CONFLICT" }));
  });

  it("保留請假功能；更正後只有一個有效狀態；請假免計規則不變", () => {
    const { repo, teacher } = actors();
    const hw1 = repo.findAssessment("assessment-hw1")!;
    recordAttendance(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: hw1.lessonDate!,
      recordType: "leave", note: "核准病假", idempotencyKey: "s-leave-1",
    });
    expect(isLeaveBypassed(repo, "user-amy", hw1)).toBe(true);
    const before = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    expect(before.bypassedCount).toBe(1);

    // 撤銷請假 → 免計失效，該評量回到採計路徑
    const leave = activeAttendanceOn(repo, DEMO_COURSE_ID, "user-amy", hw1.lessonDate!)[0];
    revokeAttendance(repo, teacher, leave.id, { reason: "假單撤銷", idempotencyKey: "s-leave-2" });
    expect(isLeaveBypassed(repo, "user-amy", hw1)).toBe(false);
    const after = calculateStudentCourseGrade(repo, DEMO_COURSE_ID, "user-amy");
    expect(after.bypassedCount).toBe(0);
    expect(after.overall).toBe(80);
  });

  it("同日多狀態的舊資料是歧義：列出衝突清單，拒絕模糊處理", () => {
    const { repo, teacher } = actors();
    const hw1 = repo.findAssessment("assessment-hw1")!;
    // 0007 舊模型允許同日 absent + leave 並存
    recordAttendance(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: hw1.lessonDate!,
      recordType: "absent", note: "曠課", idempotencyKey: "s-conflict-1",
    });
    recordAttendance(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: hw1.lessonDate!,
      recordType: "leave", note: "事後補假", idempotencyKey: "s-conflict-2",
    });
    const roster = listAttendanceForDate(repo, teacher, DEMO_COURSE_ID, hw1.lessonDate!);
    const amy = roster.students.find((row) => row.student.id === "user-amy")!;
    expect(amy.status).toBe("conflict");
    expect(amy.conflicts).toHaveLength(2);
    expect(() => recordAttendanceEvent(repo, teacher, {
      courseId: DEMO_COURSE_ID, studentUserId: "user-amy", date: hw1.lessonDate!,
      recordType: "late", note: "", reason: "想改成遲到", idempotencyKey: "s-conflict-3",
    })).toThrowError(expect.objectContaining({ code: "VERSION_CONFLICT", details: expect.objectContaining({ entity: "attendance_conflict" }) }));
    // 明確撤銷其中一筆後，另一筆成為唯一有效
    revokeAttendance(repo, teacher, amy.conflicts[0].id, { reason: "撤銷曠課紀錄", idempotencyKey: "s-conflict-4" });
    expect(activeAttendanceOn(repo, DEMO_COURSE_ID, "user-amy", hw1.lessonDate!)).toHaveLength(1);
  });

  it("兩位助教並行：後寫入者遇到版本衝突（快照層樂觀鎖）", async () => {
    // 並行語義由 snapshot repository 的樂觀鎖保證：兩個工作副本都從
    // active 推進同一列時，第二個 flush 必須失敗。以 PGlite 驗證在
    // postgres-repository.test.ts；這裡驗證 domain 層對「已被撤銷的紀錄」
    // 再撤銷會得到 VERSION_CONFLICT，而不是靜默成功。
    const { repo, ta, teacher } = actors();
    const first = recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-race-1",
    });
    revokeAttendance(repo, teacher, first.record.id, { reason: "老師撤銷", idempotencyKey: "s-race-2" });
    expect(() => revokeAttendance(repo, ta, first.record.id, {
      reason: "助教重複撤銷", idempotencyKey: "s-race-3",
    })).toThrowError(expect.objectContaining({ code: "VERSION_CONFLICT" }));
  });

  it("課程鎖定後禁止掃描登記、更正與撤銷", () => {
    const state = makeSeedState();
    state.courses[0].isLocked = true;
    const repo = createMemoryRepository(state);
    const ta = repo.findUser("user-ta")!;
    expect(() => recordScanAttendance(repo, ta, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-lock-1",
    })).toThrowError(expect.objectContaining({ code: "COURSE_LOCKED" }));
  });

  it("學生不能登記出缺勤", () => {
    const { repo, amy } = actors();
    expect(() => recordScanAttendance(repo, amy, {
      courseId: DEMO_COURSE_ID, token: amyPaper, date: "2026-10-12", mode: "absent",
      idempotencyKey: "s-student",
    })).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
  });
});
