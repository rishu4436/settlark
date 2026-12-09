import type { Metadata } from "next";
import { StorePublic } from "@/components/store-public";

export const metadata: Metadata = { title: "Storefront" };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <StorePublic slug={slug} />;
}
