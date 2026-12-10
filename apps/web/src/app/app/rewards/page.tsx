import type { Metadata } from "next";
import { RewardsPage } from "@/components/rewards-page";

export const metadata: Metadata = { title: "Rewards" };

export default function Page() {
  return <RewardsPage />;
}
