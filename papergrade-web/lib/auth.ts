import type { Repository } from "@/lib/repository/repository";
import type { Course, Paper, User } from "./domain/types";
import { errors } from "./domain/errors";

export function requireUser(user: User | undefined): User {
  if (!user) throw errors.unauthenticated();
  return user;
}

export function requireTeacher(user: User): void {
  if (user.role !== "teacher") throw errors.forbidden();
}

export function requireStaff(user: User): void {
  if (user.role !== "assistant" && user.role !== "teacher") throw errors.forbidden();
}

export function assertCourseMember(course: Course, user: User): void {
  if (!course.memberIds.includes(user.id)) throw errors.tokenNotFound();
}

export function authorizePaperRead(repo: Repository, user: User, paper: Paper): void {
  const course = repo.findCourse(paper.courseId);
  if (!course) throw errors.tokenNotFound();
  assertCourseMember(course, user);

  if (user.role === "student" && paper.studentUserId !== user.id) {
    // Ownership failures deliberately match nonexistent-token responses.
    throw errors.tokenNotFound();
  }
}

export function authorizePaperWrite(repo: Repository, user: User, paper: Paper): void {
  authorizePaperRead(repo, user, paper);
  requireStaff(user);
}
