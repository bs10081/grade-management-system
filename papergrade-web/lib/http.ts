import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { DomainError } from "@/lib/domain/errors";

export function ok<T>(data: T, init?: ResponseInit) {
  return NextResponse.json({ data }, init);
}

export function privateNoStore<T extends NextResponse>(response: T): T {
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("pragma", "no-cache");
  return response;
}

export function apiError(error: unknown) {
  if (error instanceof DomainError) {
    const headers = error.code === "RATE_LIMITED"
      ? { "retry-after": String(error.details.retryAfter ?? 60) }
      : undefined;
    return NextResponse.json(
      { error: { code: error.code, message: error.message, details: error.details } },
      { status: error.status, headers },
    );
  }
  if (error instanceof ZodError) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "輸入資料格式錯誤。", details: error.flatten() } },
      { status: 400 },
    );
  }
  console.error(error);
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "伺服器發生未預期錯誤。", details: {} } },
    { status: 500 },
  );
}
