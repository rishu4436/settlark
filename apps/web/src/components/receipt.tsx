import Link from "next/link";
import { WhoTag } from "./identity";
import { SettlarkMark } from "./settlark-mark";
import type { Who } from "@/lib/wallet-api";

const EXPLORER = "https://explorer-test.qday.info";

export function Receipt({
  amountDisplay,
  txHash,
  paymentId,
  number,
  paidAt,
  from,
  to,
  paidBy = null,
  viewerAddress = null,
  perspective = "payer",
  reward = null,
}: {
  amountDisplay: string;
  txHash: string | null;
  paymentId: string | null;
  number: string;
  paidAt: string | null;
  from: Who | null;
  /** Intended payer named on the invoice. */
  to: Who | null;
  /** The wallet that actually paid (canonical Paid event). */
  paidBy?: Who | null;
  /** Connected/signed-in wallet looking at the receipt, if known. */
  viewerAddress?: string | null;
  /** payer: "Receipt" / "You paid". sender: "Payment received". */
  perspective?: "payer" | "sender";
  /** Ledger row written for this payment, merchant view only. Never shown unless the ledger has it. */
  reward?: { mission: string; points: string; status: string } | null;
}) {
  const same = (a?: string | null, b?: string | null) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());
  const viewerIsMerchant = same(viewerAddress, from?.address);
  const viewerPaid = same(viewerAddress, paidBy?.address);
  // The merchant always sees "Payment received", whatever page they are on; the paying wallet sees "You paid".
  const role: "sender" | "payer" | "observer" = viewerIsMerchant || (!viewerAddress && perspective === "sender") ? "sender" : viewerPaid || (!viewerAddress && perspective === "payer") ? "payer" : "observer";
  const title = role === "sender" ? "Payment received" : role === "payer" ? (viewerPaid ? "You paid" : "Receipt") : "Receipt";
  const differs = Boolean(paidBy && to && !same(paidBy.address, to.address));
  return (
    <section className="slip overflow-hidden" aria-labelledby="receipt-h" data-testid="receipt">
      <div className="flex items-center justify-between gap-3 bg-emerald px-5 py-3 text-on-emerald">
        <h2 id="receipt-h" className="flex items-center gap-2.5 font-display text-xl">
          <SettlarkMark size={30} state={role === "sender" ? "receiving" : "success"} iterations={2} />
          {title}
        </h2>
        <span className="text-sm">Paid {paidAt ? new Date(paidAt).toLocaleString() : ""}</span>
      </div>
      <dl className="grid gap-2 px-5 py-4 text-sm">
        <Row label="Amount">
          <span className="num text-2xl">{amountDisplay} tUSD8</span>
        </Row>
        <Row label="Paid to">
          <WhoTag who={from} size={22} />
        </Row>
        {to ? (
          <Row label="Billed to">
            <WhoTag who={to} size={22} />
          </Row>
        ) : null}
        <Row label="Paid by">
          {paidBy ? <WhoTag who={paidBy} size={22} /> : <span className="text-muted">Recorded from the Paid event</span>}
        </Row>
        {differs ? <p className="text-xs text-amber" data-testid="payer-differs">Paid by a different wallet than the one billed.</p> : null}
        {reward ? (
          <Row label="Points">
            <Link href="/app/rewards" className="font-semibold text-emerald no-underline" data-testid="receipt-reward">
              +{reward.points} SLP{reward.status === "pending" ? " (pending review)" : reward.status === "credited" ? "" : ` (${reward.status})`}
            </Link>
          </Row>
        ) : null}
        <Row label="Network">Aevum testnet · chain 44005</Row>
        <Row label="Transaction">
          {txHash ? (
            <a className="break-all font-mono text-xs text-teal underline" href={`${EXPLORER}/tx/${txHash}`} target="_blank" rel="noreferrer">
              {txHash}
            </a>
          ) : (
            "—"
          )}
        </Row>
        <Row label="Reference">
          <span className="font-mono text-xs">
            {number}
            {paymentId ? ` · ${paymentId.slice(0, 10)}…${paymentId.slice(-6)}` : ""}
          </span>
        </Row>
      </dl>
      <p className="border-t border-line px-5 py-3 text-xs text-muted">Verified by SETTLARK from the Checkout contract’s Paid event after 5 confirmations. Testnet tokens have no cash value.</p>
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}
