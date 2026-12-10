import type { Metadata } from "next";
import { PayerCard } from "@/components/payer-card";

export const metadata: Metadata = { title: "Pay invoice", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <PayerCard token={token} />;
}
