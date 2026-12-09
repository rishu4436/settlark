import type { Metadata } from "next";
import Link from "next/link";
import { SiteFrame } from "@/components/site-frame";

export const metadata: Metadata = { title: "Pricing" };

const TIERS = [
  ["Free", "1% fee", "A hypothesis for a no-subscription desk. The fee would round up so the platform does not under-collect."],
  ["Pro", "$29 + 0.5%", "A hypothesis for a working freelancer or a small shop. The subscription figure is not charged here."],
  ["Business", "$99 + 0.25%", "A hypothesis for a team that needs roles, webhooks, and higher volume. Still not a live price."],
];

export default function PricingPage() {
  return (
    <SiteFrame>
      <article className="mx-auto max-w-page px-4 py-14">
        <p className="text-xs uppercase tracking-[0.14em] text-muted">Pricing hypotheses, not a live offer</p>
        <h1 className="font-display mt-3 text-5xl">What a price might be</h1>
        <p className="mt-4 max-w-2xl text-muted">
          These figures are product hypotheses. Aevum testnet does not bill them. tUSD8 and tQDAY have no monetary value. Gas is excluded from margin and has to be disclosed separately.
        </p>
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {TIERS.map(([name, price, body]) => (
            <section key={name} className="card p-5">
              <p className="text-xs uppercase tracking-[0.14em] text-muted">Hypothesis</p>
              <h2 className="font-display mt-2 text-3xl">{name}</h2>
              <p className="num mt-3 text-3xl">{price}</p>
              <p className="mt-3 text-sm text-muted">{body}</p>
            </section>
          ))}
        </div>
        <p className="mt-8 max-w-2xl text-sm text-muted">Not included: fiat redemption, a token sale, yield, or a promise that a hypothesis becomes the production schedule.</p>
        <Link href="/sign-in" className="btn btn-primary mt-6">
          Get started
        </Link>
      </article>
    </SiteFrame>
  );
}
