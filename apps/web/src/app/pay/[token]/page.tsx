import type { Metadata } from "next";
import { CheckoutPublic } from "@/components/public-pay";

export const metadata: Metadata = { title: "Pay" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <CheckoutPublic token={token} />;
}
