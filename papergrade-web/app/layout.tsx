import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";
import "./ui.css";
import { AppChrome } from "@/components/app-chrome";

export const metadata: Metadata = {
  title: { default: "PaperGrade", template: "%s · PaperGrade" },
  description: "以 opaque QR 串起紙本、快速登分與學習預警的成績協作平台。",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh-Hant">
      <body>
        <AppChrome>{children}</AppChrome>
      </body>
    </html>
  );
}
