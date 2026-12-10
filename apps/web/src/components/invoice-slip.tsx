import type { ReactNode } from "react";
import { WhoTag, StatusChip } from "./identity";
import { formatTokenAmount } from "@/lib/money";
import type { Who } from "@/lib/wallet-api";

export type SlipLine = { description: string; quantity: string; unitPrice: bigint | null };

export type SlipModel = {
  number?: string | null;
  status?: string | null;
  from: Who | null;
  to: Who | null;
  senderName?: string | null;
  senderDetails?: string | null;
  lines: SlipLine[];
  subtotal: bigint;
  discount: bigint;
  taxBps: bigint;
  tax: bigint;
  total: bigint;
  note?: string | null;
  dueAt?: string | Date | null;
  issuedAt?: string | Date | null;
};

function amt(value: bigint) {
  return formatTokenAmount(value);
}

function day(value: string | Date | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** The paper invoice slip: used as the live preview while creating, on the payer page, and when printing. */
export function InvoiceSlip({ model, footer, label = "Invoice" }: { model: SlipModel; footer?: ReactNode; label?: string }) {
  const lines = model.lines.filter((l) => l.description.trim() || l.unitPrice !== null);
  return (
    <article className="slip overflow-hidden" aria-label={`${label} preview`}>
      <div className="flex items-start justify-between gap-3 border-b border-dashed border-line px-5 py-4">
        <div>
          <p className="text-[0.7rem] font-semibold uppercase tracking-[0.22em] text-muted">{label}</p>
          <p className="font-mono text-xs text-muted">{model.number ?? "SL-draft"}</p>
        </div>
        {model.status ? <StatusChip status={model.status} /> : null}
      </div>
      <div className="grid gap-4 px-5 py-4 sm:grid-cols-2">
        <div className="grid gap-1">
          <p className="text-xs uppercase tracking-[0.14em] text-muted">From</p>
          <WhoTag who={model.from} showAddress />
          {model.senderName ? <p className="text-sm font-medium">{model.senderName}</p> : null}
          {model.senderDetails ? <p className="whitespace-pre-line text-xs text-muted">{model.senderDetails}</p> : null}
        </div>
        <div className="grid content-start gap-1">
          <p className="text-xs uppercase tracking-[0.14em] text-muted">Bill to</p>
          {model.to ? <WhoTag who={model.to} showAddress /> : <span className="text-sm text-muted">Anyone with the link</span>}
        </div>
      </div>
      <div className="ledger px-5">
        <table className="w-full text-sm">
          <caption className="sr-only">Items</caption>
          <thead>
            <tr className="text-left text-xs uppercase tracking-[0.12em] text-muted">
              <th scope="col" className="py-2 font-medium">Item</th>
              <th scope="col" className="w-12 py-2 text-right font-medium">Qty</th>
              <th scope="col" className="w-28 py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.length === 0 ? (
              <tr>
                <td colSpan={3} className="py-2 text-muted">Items you add show up here.</td>
              </tr>
            ) : (
              lines.map((line, index) => (
                <tr key={index} className="h-[2.15rem] align-middle">
                  <td className="truncate pr-2">{line.description.trim() || `Item ${index + 1}`}</td>
                  <td className="num text-right">{line.quantity || "1"}</td>
                  <td className="num text-right">{line.unitPrice === null ? "—" : amt(line.unitPrice * (/^\d+$/.test(line.quantity) ? BigInt(line.quantity) : 1n))}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <dl className="grid gap-1.5 border-t border-line px-5 py-4 text-sm">
        <Row label="Subtotal" value={`${amt(model.subtotal)} tUSD8`} />
        {model.discount > 0n ? <Row label="Discount" value={`− ${amt(model.discount)} tUSD8`} /> : null}
        {model.taxBps > 0n ? <Row label={`Tax (${Number(model.taxBps) / 100}%)`} value={`${amt(model.tax)} tUSD8`} /> : null}
        <div className="mt-2 flex items-baseline justify-between gap-4 border-t border-dashed border-line pt-3">
          <dt className="font-semibold">Total due</dt>
          <dd className="num text-3xl" data-testid="slip-total">
            {amt(model.total)} <span className="text-base">tUSD8</span>
          </dd>
        </div>
        <Row label="Due" value={day(model.dueAt)} />
        {model.issuedAt ? <Row label="Issued" value={day(model.issuedAt)} /> : null}
      </dl>
      {model.note ? <p className="whitespace-pre-line border-t border-line px-5 py-4 text-sm italic text-muted">“{model.note}”</p> : null}
      {footer ? <div className="border-t border-line px-5 py-4">{footer}</div> : null}
      <div className="slip-tear" aria-hidden />
    </article>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="num text-right">{value}</dd>
    </div>
  );
}
