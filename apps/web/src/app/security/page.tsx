import type { Metadata } from "next";
import { SiteFrame } from "@/components/site-frame";
import { SecurityConfig } from "@/components/security-config";

export const metadata: Metadata = { title: "Security" };

export default function SecurityPage() {
  return (
    <SiteFrame>
      <article className="mx-auto max-w-page px-4 py-14">
        <h1 className="font-display text-5xl">Security and trust limits</h1>
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          <section className="card p-5">
            <h2 className="font-display text-2xl">What signing means</h2>
            <p className="mt-2 text-sm text-muted">Invoice and checkout payments are signed in your wallet. The API verifies a receipt. It does not broadcast a transfer on your behalf. Direct tUSD8 transfers from the wallet page are also your signature, and they are not invoice settlements.</p>
          </section>
          <section className="card p-5">
            <h2 className="font-display text-2xl">Custody</h2>
            <p className="mt-2 text-sm text-muted">Checkout pays the merchant directly and does not keep the funds. Claim escrow and workflow escrow do hold balances, and only inside their own rules. Batch payout is one-shot. A subscription pull is capped and cancellable by the payer.</p>
          </section>
          <section className="card p-5">
            <h2 className="font-display text-2xl">Agents</h2>
            <p className="mt-2 text-sm text-muted">An application grant is not chain enforcement. Pausing a grant stops scheduling. Rejecting a future settlement still needs a confirmed revoke on the escrow. Bearer claims are unavailable. A claim secret is recipient-bound.</p>
          </section>
          <section className="card p-5">
            <h2 className="font-display text-2xl">What this is not</h2>
            <p className="mt-2 text-sm text-muted">Aevum testnet tokens have no monetary value. There is no fiat redemption, no paymaster, and no promise that email left the machine. SLP points are not a token, prize, or yield. Pricing on the marketing site is a hypothesis.</p>
          </section>
        </div>
        <div className="mt-8">
          <SecurityConfig />
        </div>
      </article>
    </SiteFrame>
  );
}
