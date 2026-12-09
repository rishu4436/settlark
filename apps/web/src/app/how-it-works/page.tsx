import type { Metadata } from "next";
import { SettlementBars } from "@/components/settlement-bars";
import { SiteFrame } from "@/components/site-frame";

export const metadata: Metadata = { title: "How it works" };

export default function HowItWorksPage() {
  return (
    <SiteFrame>
      <article className="mx-auto max-w-page px-4 py-14">
        <p className="text-sm text-teal">Settlement</p>
        <h1 className="font-display mt-2 text-5xl">How a settlement works</h1>
        <p className="mt-4 max-w-2xl text-muted">
          SETTLARK keeps the commercial record. The chain moves the tokens. Confirmed is a verified Paid log, not a spinner that finished.
        </p>
        <ol className="mt-10 grid gap-5">
          <li className="card p-5">
            <h2 className="font-display text-3xl">1. Record the terms</h2>
            <p className="mt-2 text-muted">A finance member creates an invoice from line items. Quantity is a whole number. Unit price is a tUSD8 decimal. The server sums base units. Issuing assigns a payment id and a terms hash. The invoice is still unpaid.</p>
          </li>
          <li className="card p-5">
            <h2 className="font-display text-3xl">2. Register on the checkout contract</h2>
            <p className="mt-2 text-muted">If a checkout address is configured, the recipient wallet calls create. The contract stores the merchant as msg.sender, so registration has to come from the recipient address. An empty contract address disables the button and shows “Contract not deployed”.</p>
          </li>
          <li className="card p-5">
            <h2 className="font-display text-3xl">3. The payer signs</h2>
            <p className="mt-2 text-muted">The payer approves the token reported by the contract, then calls pay with the payment id. Wallet states move through disconnected, wrong chain, awaiting signature, submitted, and confirming. SETTLARK does not co-sign.</p>
          </li>
          <li className="card p-5">
            <h2 className="font-display text-3xl">4. Five confirmations, then a match</h2>
            <p className="mt-2 text-muted">POST /api/v1/payments/confirm reads the receipt. Fewer than five confirmations stays on confirming. A matching invoice Paid log becomes confirmed. Any other result stays unconfirmed and shows the server error.</p>
          </li>
        </ol>
        <div className="mt-10 max-w-md">
          <SettlementBars />
        </div>
      </article>
    </SiteFrame>
  );
}
