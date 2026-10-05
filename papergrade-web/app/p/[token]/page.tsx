import type { Metadata } from "next";
import { PaperLookup } from "@/components/paper-lookup";

export const metadata: Metadata = { title: "紙本成績核對" };

export default async function PaperPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <div className="page-width narrow-page"><PaperLookup token={token} /></div>;
}
