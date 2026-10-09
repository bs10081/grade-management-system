import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Geist_Mono, Inter } from "next/font/google";
import "./globals.css";
import "./ui.css";
import { AppChrome } from "@/components/app-chrome";

const fontSans = Inter({
  variable: "--font-sans",
  subsets: ["latin"],
});

const fontMono = Geist_Mono({
  variable: "--font-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "PaperGrade", template: "%s · PaperGrade" },
  description: "以 opaque QR 串起紙本、快速登分與學習預警的成績協作平台。",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh-Hant">
      <body className={`${fontSans.variable} ${fontMono.variable} font-sans`}>
        <AppChrome>{children}</AppChrome>
      </body>
    </html>
  );
}
