import Link from "next/link";
import { ComingSoonBadge } from "./pay-later";

/** Coming-soon preview only. No PAN, no network, no charge. */
export function MetalCard({ className = "" }: { className?: string }) {
  return (
    <article className={`cc-metal ${className}`.trim()} aria-label="SETTLARK crypto card, coming soon">
      <span className="cc-sheen" aria-hidden />
      <header className="cc-top">
        <span className="cc-brand">SETTLARK</span>
        <ComingSoonBadge className="cc-badge" />
      </header>
      <div className="cc-mid">
        <span className="cc-chip" aria-hidden />
        <span className="cc-wave" aria-hidden>
          <i /><i /><i />
        </span>
      </div>
      <p className="cc-pan" aria-hidden>
        •••• •••• •••• 4405
      </p>
      <footer className="cc-foot">
        <span>
          <small>Cardholder</small>
          <strong>Your name</strong>
        </span>
        <span>
          <small>Use</small>
          <strong>Spend globally</strong>
        </span>
      </footer>
    </article>
  );
}

export function CryptoCardTeaser() {
  return (
    <Link href="/crypto-card" className="cc-teaser" data-testid="crypto-card-teaser">
      <MetalCard />
      <span className="grid gap-1.5">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-brand text-xl font-bold">A metal card. Spend it globally.</span>
          <ComingSoonBadge className="pl-badge-lg" />
        </span>
        <span className="pl-teaser-sub">Pay with your SETTLARK balance anywhere a card works. Not issued yet.</span>
      </span>
      <span className="pl-teaser-cta">Learn more →</span>
    </Link>
  );
}
