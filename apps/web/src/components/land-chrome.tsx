import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Wordmark } from "./logo";

export const NAV = [
  ["/how-it-works", "How it works"],
  ["/use-cases", "Use cases"],
  ["/security", "Security"],
  ["/developers", "Developers"],
  ["/rewards-program", "Rewards"],
  ["/faq", "FAQ"],
] as const;

export function LandHeader() {
  return (
    <header className="land-header">
      <Wordmark />
      <nav className="land-links" aria-label="Primary">
        {NAV.map(([href, label]) => (
          <Link key={href} href={href}>
            {label}
          </Link>
        ))}
      </nav>
      <div className="land-actions">
        <Link href="/app" className="btn btn-primary btn-small">
          Open app <ArrowRight aria-hidden className="h-4 w-4" />
        </Link>
      </div>
      <details className="land-menu">
        <summary>Menu</summary>
        <nav aria-label="Mobile">
          {NAV.map(([href, label]) => (
            <Link key={href} href={href}>
              {label}
            </Link>
          ))}
          <Link href="/app" className="btn btn-primary btn-small">
            Open app <ArrowRight aria-hidden className="h-4 w-4" />
          </Link>
        </nav>
      </details>
    </header>
  );
}

export function LandFooter() {
  return (
    <footer className="land-footer">
      <div>
        <Wordmark />
        <p>Wallet-first payments and programmable commerce on Aevum.</p>
      </div>
      <nav aria-label="Footer">
        <div>
          <p>Product</p>
          <Link href="/app">SETTLARK Pay</Link>
          <Link href="/developers">SETTLARK Studio</Link>
          <Link href="/pay-later">Pay later</Link>
          <Link href="/crypto-card">Crypto card</Link>
        </div>
        <div>
          <p>Resources</p>
          <Link href="/developers">Docs</Link>
          <Link href="/developers">API reference</Link>
          <Link href="/how-it-works">Guides</Link>
        </div>
        <div>
          <p>Company</p>
          <Link href="/security">Security</Link>
          <Link href="/faq">FAQ</Link>
          <Link href="/pricing">Pricing</Link>
        </div>
      </nav>
      <p className="land-pill">Aevum Testnet · tUSD8 · Live now</p>
    </footer>
  );
}
