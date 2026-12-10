import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, CalendarClock, PiggyBank, ScrollText } from "lucide-react";
import { SettlarkMark } from "@/components/settlark-mark";
import { Wordmark } from "@/components/logo";
import { backHref, ComingSoonBadge, validInvoiceToken } from "@/components/pay-later";

const TITLE = "Pay later · Coming soon";
const DESCRIPTION = "Pay now. Settle later. Pay up to $500 later, without spending or selling your stocks or crypto. Coming soon to SETTLARK.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { type: "website", siteName: "SETTLARK", title: `${TITLE} · SETTLARK`, description: DESCRIPTION, url: "/pay-later" },
  twitter: { card: "summary_large_image", title: `${TITLE} · SETTLARK`, description: DESCRIPTION },
};

const BENEFITS = [
  [PiggyBank, "Keep your holdings", "Keep your stocks and crypto invested instead of selling them to pay a bill."],
  [CalendarClock, "Up to $500 per purchase", "A planned limit of up to $500 for each purchase."],
  [ScrollText, "Clear terms", "Plain, upfront terms shown before you choose, once Pay later is available."],
] as const;

export default async function PayLaterPage({ searchParams }: { searchParams: Promise<{ invoice?: string | string[] }> }) {
  const { invoice } = await searchParams;
  const back = backHref(validInvoiceToken(Array.isArray(invoice) ? invoice[0] : invoice));
  return (
    <div className="pl-page">
      <div className="pl-glow" aria-hidden />
      <header className="pl-header">
        <Wordmark />
      </header>
      <main id="content" className="pl-main">
        <section className="pl-hero" aria-labelledby="pl-h">
          <div className="pl-mark" aria-hidden>
            <SettlarkMark size={112} state="receiving" />
          </div>
          <ComingSoonBadge className="pl-badge-lg" />
          <h1 id="pl-h" className="pl-title">
            Pay now. <span>Settle later.</span>
          </h1>
          <p className="pl-sub">Pay up to $500 later, without spending or selling your stocks or crypto. Coming soon to SETTLARK.</p>
        </section>

        <ul className="pl-benefits" aria-label="What Pay later aims to offer">
          {BENEFITS.map(([Icon, title, body]) => (
            <li key={title} className="pl-benefit">
              <span className="pl-benefit-icon" aria-hidden>
                <Icon className="h-5 w-5" />
              </span>
              <h2>{title}</h2>
              <p>{body}</p>
            </li>
          ))}
        </ul>

        <div className="pl-actions">
          <Link href={back.href} className="btn pl-back" data-testid="pay-later-back">
            <ArrowLeft aria-hidden className="h-4 w-4" /> {back.label}
          </Link>
        </div>

        <p className="pl-fine" data-testid="pay-later-disclaimer">
          Not available yet. Terms, eligibility and availability will be announced. SETTLARK runs on Aevum testnet; testnet tokens have no cash value.
        </p>
      </main>
    </div>
  );
}
