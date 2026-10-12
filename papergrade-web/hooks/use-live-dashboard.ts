"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/client-api";

/**
 * 全班即時 Dashboard 的刷新核心（框架無關，可直接測）。
 *
 * 規則（已定案）：
 * - 可見且在線才每 `intervalMs`（預設 5 秒）刷新；背景頁暫停，重回聚焦立即刷新。
 * - 請求不重疊：上一筆還沒回來就不發下一筆。
 * - 換 url（切課程）／卸載取消舊請求；舊請求的回覆不能寫入狀態。
 * - 失敗退避：連續失敗把下次間隔加倍（最多 5 倍），成功即回到正常間隔；
 *   失敗不冒充即時——保留最後成功時間並標記 stale。
 * - 寫入成功後呼叫 refresh() 立即更新。
 */
export type PollerResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string; aborted: boolean };

export type LivePollerOptions<T> = {
  fetcher: (signal: AbortSignal) => Promise<T>;
  onData: (data: T) => void;
  onError: (message: string) => void;
  intervalMs?: number;
  isVisible?: () => boolean;
  isOnline?: () => boolean;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

export class LivePoller<T> {
  private readonly options: Required<Pick<LivePollerOptions<T>, "intervalMs">> & LivePollerOptions<T>;
  private timer: unknown = null;
  private controller: AbortController | null = null;
  private failures = 0;
  private generation = 0;
  private stopped = false

  constructor(options: LivePollerOptions<T>) {
    this.options = { intervalMs: 5000, ...options };
  }

  private get visible(): boolean {
    return this.options.isVisible ? this.options.isVisible() : true;
  }

  private get online(): boolean {
    return this.options.isOnline ? this.options.isOnline() : true;
  }

  /** 一次抓取。回傳 false 代表這次回覆已過期（切課程／卸載），呼叫端不能排下一次。 */
  async poll(): Promise<boolean> {
    if (this.stopped || this.controller) return true; // 不重疊請求
    const gen = ++this.generation;
    const controller = new AbortController();
    this.controller = controller;
    try {
      const data = await this.options.fetcher(controller.signal);
      if (gen !== this.generation || this.stopped) return false;
      this.failures = 0;
      this.options.onData(data);
      return true;
    } catch (reason) {
      if (gen !== this.generation || this.stopped) return false;
      if (controller.signal.aborted) return false;
      this.failures += 1;
      this.options.onError((reason as Error).message);
      return true;
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }

  /** 排下一次刷新；背景頁／離線時不排（由 visibility/online 事件重啟）。 */
  schedule(): void {
    this.cancelTimer();
    if (this.stopped || !this.visible || !this.online) return;
    const backoff = Math.min(this.failures, 4);
    const delay = this.options.intervalMs * (backoff > 0 ? backoff + 1 : 1);
    const setTimer = this.options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.timer = setTimer(() => {
      this.timer = null;
      void this.poll().then((fresh) => { if (fresh) this.schedule(); });
    }, delay);
  }

  /** 寫入成功／重回聚焦／重新上線：立即刷新並重排。 */
  refresh(): void {
    this.cancelTimer();
    void this.poll().then((fresh) => { if (fresh) this.schedule(); });
  }

  /** 背景頁／離線：停止排程（不打斷進行中的請求，但結果仍會標記）。 */
  pause(): void {
    this.cancelTimer();
  }

  private cancelTimer(): void {
    if (this.timer === null) return;
    const clearTimer = this.options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    clearTimer(this.timer);
    this.timer = null;
  }

  /** 卸載／換 url：取消進行中請求並停止排程；舊回覆一律丟棄。 */
  dispose(): void {
    this.stopped = true;
    this.generation += 1;
    this.cancelTimer();
    this.controller?.abort();
    this.controller = null;
  }

  get scheduled(): boolean { return this.timer !== null; }
  get inFlight(): boolean { return this.controller !== null; }
  get backoffFailures(): number { return this.failures; }
}

export type LiveDashboardState<T> = {
  data: T | null;
  /** 最後一次「成功」取得資料的時間（ISO）。失敗不會更新它。 */
  fetchedAt: string | null;
  error: string | null;
  /** 有資料但最近一次刷新失敗 → 畫面要標示資料可能過期。 */
  stale: boolean;
  loading: boolean;
  /** 目前是否在自動刷新（背景頁／離線時為 false）。 */
  live: boolean;
  refresh: () => void;
};

/**
 * React 包裝：url 為 null 時不刷新；url 變化（切課程）會 dispose 舊 poller
 * 並建立新的——舊課程的請求被 abort，回覆也不會蓋掉新課程。
 */
export function useLiveDashboard<T>(
  url: string | null,
  { intervalMs = 5000 }: { intervalMs?: number } = {},
): LiveDashboardState<T> {
  const [data, setData] = useState<T | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState(true);
  const [, setTick] = useState(0);
  const pollerRef = useRef<LivePoller<T> | null>(null);

  useEffect(() => {
    setData(null);
    setFetchedAt(null);
    setError(null);
    setStale(false);
    setLoading(Boolean(url));
    if (!url) return;
    const poller = new LivePoller<T>({
      intervalMs,
      fetcher: (signal) => apiFetch<T>(url, { signal }),
      isVisible: () => document.visibilityState === "visible",
      isOnline: () => navigator.onLine !== false,
      onData: (payload) => {
        setData(payload);
        setFetchedAt(new Date().toISOString());
        setError(null);
        setStale(false);
        setLoading(false);
      },
      onError: (message) => {
        setError(message);
        setStale(true);
        setLoading(false);
      },
    });
    pollerRef.current = poller;
    poller.refresh();

    const onVisibility = () => {
      if (document.visibilityState === "visible") { setLive(true); poller.refresh(); }
      else { setLive(false); poller.pause(); }
    };
    const onOnline = () => { setLive(true); poller.refresh(); };
    const onOffline = () => { setLive(false); poller.pause(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      poller.dispose();
      pollerRef.current = null;
      setTick((t) => t + 1);
    };
  }, [url, intervalMs]);

  return {
    data, fetchedAt, error, stale, loading,
    live: live && Boolean(url),
    refresh: () => pollerRef.current?.refresh(),
  };
}
