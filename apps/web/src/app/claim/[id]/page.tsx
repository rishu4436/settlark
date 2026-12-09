import type { Metadata } from "next";
import { ClaimPublic } from "@/components/claim-public";

export const metadata: Metadata = { title: "Claim", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ClaimPublic id={id} />;
}
