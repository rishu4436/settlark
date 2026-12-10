import type { Metadata } from "next";
import { Landing } from "@/components/landing";
import { ReferralCapture } from "@/components/referral-capture";

export const metadata: Metadata = { title: "Bill anyone by @name. Get paid to your wallet." };

export default async function HomePage({ searchParams }: { searchParams: Promise<{ ref?: string }> }) {
  const { ref } = await searchParams;
  return (
    <main id="content">
      {ref ? <ReferralCapture code={ref} /> : null}
      <Landing />
    </main>
  );
}
