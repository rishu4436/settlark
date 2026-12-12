import type { Metadata } from "next";
import { MerchantStorePublic } from "@/components/merchant-store-public";

export const metadata: Metadata = { title: "Merchant shop" };

export default async function Page({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ channel?: string | string[] }>;
}) {
  const [{ slug }, { channel }] = await Promise.all([params, searchParams]);
  return <MerchantStorePublic slug={slug} telegram={channel === "telegram"} />;
}
