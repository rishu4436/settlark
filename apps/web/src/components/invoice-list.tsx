"use client";

import Link from "next/link";
import { StatusChip, WhoTag } from "./identity";
import { Loader } from "./settlark-mark";
import type { WalletInvoice } from "@/lib/wallet-api";

export function day(value: string | null | undefined) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  // Kept for callers; shows the brand loader (row count no longer changes the look).
  void rows;
  return <Loader variant="page" size={56} label="Loading" />;
}

export function InvoiceRows({ invoices, box }: { invoices: WalletInvoice[]; box: "sent" | "received" }) {
  return (
    <ul className="card divide-y divide-[var(--line)] overflow-hidden" data-testid={`invoice-list-${box}`}>
      {invoices.map((inv) => {
        const who = box === "sent" ? inv.to : inv.from;
        return (
          <li key={inv.id}>
            <Link href={box === "sent" ? `/app/invoices/${inv.id}` : inv.publicPath} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-ink no-underline hover:bg-raised sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto_auto]">
              <span className="min-w-0">
                <WhoTag who={who} />
              </span>
              <span className="hidden truncate text-sm text-muted sm:block">
                {inv.number} · due {day(inv.dueAt)}
              </span>
              <span className="num text-right">{inv.amountDisplay} <span className="text-xs text-muted">tUSD8</span></span>
              <span className="col-span-2 justify-self-start sm:col-span-1 sm:justify-self-end">
                <StatusChip status={inv.displayStatus} />
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
