import type { ReactNode } from "react";
import { MobileTopBar } from "../mobile-top-bar";

/**
 * 手機 App 殼：頂部列（hamburger → 左側 drawer）＋ 內容區。
 *
 * 頂部列是全站 staff 路由共用的 `MobileTopBar`（與控制台 ≤680px 同一條），
 * 導覽統一由 drawer 提供；`/m` 不再有底部 tab bar。
 * 桌面控制台走 `/ta`、`/teacher`、`/audit`，這裡只服務手機 TA 流程；
 * `components/app-chrome.tsx` 對 `/m/*` 收掉網站頁首/頁尾，所以離開 App 的
 * 出口、身分顯示與登出都由 drawer 提供。
 * 身分守門在 `app/m/layout.tsx`（server），這裡只負責殼。
 */
export function MobileShell({ children }: { children: ReactNode }) {
  return (
    <div className="ui-app">
      <MobileTopBar />
      <div className="ui-app-body scroll">{children}</div>
    </div>
  );
}
