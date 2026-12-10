import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Globe2, Landmark, Shield } from "lucide-react";
import { Wordmark } from "@/components/logo";
import { ComingSoonBadge } from "@/components/pay-later";
import { MetalCard } from "@/components/crypto-card";

const TITLE = "Crypto card · Coming soon";
const DESCRIPTION =
  "A metal SETTLARK card to spend globally. Funded from your wallet. Coming soon. Not issued yet.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { type: "website", siteName: "SETTLARK", title: `${TITLE} · SETTLARK`, description: DESCRIPTION, url: "/crypto-card" },
  twitter: { card: "summary_large_image", title: `${TITLE} · SETTLARK`, description: DESCRIPTION },
};

const BENEFITS = [
  [Landmark, "A metal card", "Physical and virtual. Brushed steel, your name, your SETTLARK balance."],
  [Globe2, "Spend globally", "Use it wherever cards are accepted, once the program is live."],
  [Shield, "Wallet-funded", "Spend from tUSD8 you already hold. No card number is issued today."],
] as const;

export default function CryptoCardPage() {
  return (
    <div className="pl-page">
      <div className="pl-glow" aria-hidden />
      <header className="pl-header">
        <Wordmark />
      </header>
      <main id="content" className="pl-main">
        <section className="pl-hero cc-hero" aria-labelledby="cc-h">
          <MetalCard />
          <ComingSoonBadge className="pl-badge-lg" />
          <h1 id="cc-h" className="pl-title">
            A metal card. <span>Spend it globally.</span>
          </h1>
          <p className="pl-sub">
            One card for the world, funded from your SETTLARK wallet. Coming soon. Not available yet.
          </p>
        </section>

        <ul className="pl-benefits" aria-label="What the crypto card aims to offer">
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
          <Link href="/" className="btn pl-back" data-testid="crypto-card-back">
            <ArrowLeft aria-hidden className="h-4 w-4" /> Back to SETTLARK
          </Link>
        </div>

        <p className="pl-fine" data-testid="crypto-card-disclaimer">
          Not issued yet. No card number, network, or spend is live. Terms, eligibility and partners will be announced.
          SETTLARK runs on Aevum testnet; testnet tokens have no cash value.
        </p>
      </main>
    </div>
  );
}
