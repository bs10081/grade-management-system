export interface ApiFailure {
  error: { code: string; message: string; details: Record<string, unknown> };
}

export async function apiFetch<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });
  const payload = await response.json();
  if (!response.ok) {
    const failure = payload as ApiFailure;
    const error = new Error(failure.error?.message ?? "請求失敗") as Error & { code?: string; details?: Record<string, unknown> };
    error.code = failure.error?.code;
    error.details = failure.error?.details;
    throw error;
  }
  return payload.data as T;
}
