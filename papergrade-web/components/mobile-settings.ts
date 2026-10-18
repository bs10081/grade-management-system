/**
 * 手機 App 的裝置端設定與「目前評量」上下文。
 *
 * 只有 localStorage（TA 的相機設定、防重間隔、beep、隱私遮蔽、目前選定的
 * 評量）；成績與清單一律以伺服器為唯一真相。`app/m/*` 各頁共用這裡的
 * 型別與讀寫，避免三頁各寫一份 JSON.parse。
 */

export type MobileSettings = {
  /** 同一掃描值的最小間隔（ms）；ScanEngine 內建 1500ms，這裡是額外一層。 */
  debounceMs: number;
  /** 掃描結果的提示音。 */
  beep: boolean;
  /** 投影隱私：開啟後定位卡不顯示學生姓名（投影到教室大螢幕時用）。 */
  privacy: boolean;
};

export type MobileContext = {
  courseId: string;
  assessmentId: string;
  title: string;
};

const SETTINGS_KEY = "papergrade:mobile:settings";
const CONTEXT_KEY = "papergrade:mobile:context";

const DEFAULT_SETTINGS: MobileSettings = { debounceMs: 1500, beep: true, privacy: false };

function parseSettings(raw: unknown): MobileSettings {
  if (typeof raw !== "object" || raw === null) return DEFAULT_SETTINGS;
  const record = raw as Record<string, unknown>;
  const debounce = typeof record.debounceMs === "number" && Number.isFinite(record.debounceMs)
    ? Math.min(5000, Math.max(300, Math.round(record.debounceMs)))
    : DEFAULT_SETTINGS.debounceMs;
  return {
    debounceMs: debounce,
    beep: record.beep !== false,
    privacy: record.privacy === true,
  };
}

export function loadMobileSettings(): MobileSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return raw ? parseSettings(JSON.parse(raw)) : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveMobileSettings(settings: MobileSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // 私隱模式瀏覽器會拒絕；不影響登分。
  }
}

export function loadMobileContext(): MobileContext | null {
  try {
    const raw = localStorage.getItem(CONTEXT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed.courseId !== "string" || typeof parsed.assessmentId !== "string" || typeof parsed.title !== "string") return null;
    return { courseId: parsed.courseId, assessmentId: parsed.assessmentId, title: parsed.title };
  } catch {
    return null;
  }
}

export function saveMobileContext(context: MobileContext): void {
  try {
    localStorage.setItem(CONTEXT_KEY, JSON.stringify(context));
  } catch {
    // 同上。
  }
}