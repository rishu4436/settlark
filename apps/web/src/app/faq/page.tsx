import type { Metadata } from "next";
import { SiteFrame } from "@/components/site-frame";

export const metadata: Metadata = { title: "FAQ" };

const ITEMS = [
  ["Does SETTLARK hold checkout funds?", "No. The checkout contract pays the merchant and does not keep that payment. Workflow escrow and claim escrow are separate and only hold what their own functions lock."],
  ["When is a payment confirmed?", "For an invoice, after the API sees a successful receipt, at least five confirmations, and a Paid log for that payment id, amount, and merchant. A submitted hash is not confirmed."],
  ["Do tUSD8 and tQDAY have value?", "No. They are Aevum testnet units and have no monetary value."],
  ["Are SLP a token I can transfer or redeem?", "No. SLP are non-transferable application points. There is no token, prize, or yield claim."],
  ["Can I pause an agent from the app?", "You can pause scheduling. That is not on-chain revocation. Funds already spent stay spent until the escrow revoke is confirmed."],
  ["Is the price list live?", "No. Free + 1%, Pro $29 + 0.5%, and Business $99 + 0.25% are hypotheses, not an offer and not a testnet charge."],
  ["Where do verification emails go?", "In local development they are written to the dev mail catcher and are not delivered to an inbox. Open /dev/outbox."],
];

export default function FaqPage() {
  return (
    <SiteFrame>
      <article className="mx-auto max-w-3xl px-4 py-14">
        <h1 className="font-display text-5xl">FAQ</h1>
        <div className="mt-8 divide-y divide-line border-y border-line">
          {ITEMS.map(([question, answer]) => (
            <details key={question} className="py-4">
              <summary className="cursor-pointer font-medium">{question}</summary>
              <p className="mt-2 text-sm text-muted">{answer}</p>
            </details>
          ))}
        </div>
      </article>
    </SiteFrame>
  );
}
