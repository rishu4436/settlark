import type { Metadata } from "next";
import { InvoicePublic } from "@/components/public-pay";

export const metadata: Metadata = { title: "Invoice" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <InvoicePublic token={token} />;
}
