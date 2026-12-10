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
  perspective = "payer",
}: {
  amountDisplay: string;
  txHash: string | null;
  paymentId: string | null;
  number: string;
  paidAt: string | null;
  from: Who | null;
  to: Who | null;
  /** payer: "Receipt". sender: "Payment received". */
  perspective?: "payer" | "sender";
}) {
  return (
    <section className="slip overflow-hidden" aria-labelledby="receipt-h" data-testid="receipt">
      <div className="flex items-center justify-between gap-3 bg-emerald px-5 py-3 text-on-emerald">
        <h2 id="receipt-h" className="flex items-center gap-2.5 font-display text-xl">
          <SettlarkMark size={30} state={perspective === "sender" ? "receiving" : "success"} iterations={2} />
          {perspective === "sender" ? "Payment received" : "Receipt"}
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
