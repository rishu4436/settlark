import type { Metadata } from "next";
import { Cards, MarketingShell, OpenAppBand, PageHero, Section } from "@/components/marketing";

export const metadata: Metadata = { title: "Pricing", description: "SETTLARK pricing ideas. These are hypotheses, not a live offer." };

const TIERS = [
  { title: "Free · 1% fee", body: "An idea for a no-subscription account.", tag: "Hypothesis" },
  { title: "Pro · $29 + 0.5%", body: "An idea for a working freelancer or small shop.", tag: "Hypothesis" },
  { title: "Business · $99 + 0.25%", body: "An idea for teams that need roles, webhooks and higher volume.", tag: "Hypothesis" },
];

export default function PricingPage() {
  return (
    <MarketingShell>
      <PageHero
        kicker="Pricing"
        title={<>Nothing to <em>pay</em> today.</>}
        lede="SETTLARK is a testnet product. Nothing is billed, and tUSD8 has no cash value. The figures below are ideas we are testing, not an offer."
      />
      <Section id="tiers" title="What a price might be." lede="Network gas would be shown separately.">
        <Cards columns={3} items={TIERS} />
      </Section>
      <OpenAppBand />
    </MarketingShell>
  );
}
