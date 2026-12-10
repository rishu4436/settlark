import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, PiggyBank, ScrollText } from "lucide-react";
import { PageHead } from "@/components/app-shell";
import { ComingSoonBadge } from "@/components/pay-later";

export const metadata: Metadata = { title: "Pay later" };

export default function AppPayLaterPage() {
  return (
    <>
      <PageHead
        title="Pay later"
        sub="Pay up to $500 later, without spending or selling your stocks or crypto."
      />
      <ComingSoonBadge className="pl-badge-lg mb-4" />
      <p className="max-w-xl text-lg">
        Pay now. Settle later. This option is not live yet. It will sit next to Pay on an invoice when it is available.
      </p>
      <ul className="mt-6 grid gap-4 sm:grid-cols-3">
        {[
          [PiggyBank, "Keep your holdings", "Keep stocks and crypto invested instead of selling them to pay a bill."],
          [CalendarClock, "Up to $500", "A planned limit of up to $500 for each purchase."],
          [ScrollText, "Clear terms", "Plain terms shown before you choose, once this is available."],
        ].map(([Icon, title, body]) => {
          const Mark = Icon as typeof PiggyBank;
          return (
            <li key={title as string} className="grid gap-1">
              <Mark aria-hidden className="h-5 w-5 text-emerald" />
              <h2 className="font-semibold">{title as string}</h2>
              <p className="text-sm text-muted">{body as string}</p>
            </li>
          );
        })}
      </ul>
      <p className="mt-8 text-sm text-muted">
        Not available yet. Terms, eligibility and availability will be announced.{" "}
        <Link href="/pay-later">Open the public page</Link>
      </p>
    </>
  );
}
