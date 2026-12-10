import type { Metadata } from "next";
import Link from "next/link";
import { Globe2, Landmark, Shield } from "lucide-react";
import { PageHead } from "@/components/app-shell";
import { ComingSoonBadge } from "@/components/pay-later";
import { MetalCard } from "@/components/crypto-card";

export const metadata: Metadata = { title: "Crypto card" };

export default function AppCryptoCardPage() {
  return (
    <>
      <PageHead title="Crypto card" sub="A metal card. Spend it globally. Coming soon." />
      <ComingSoonBadge className="pl-badge-lg mb-5" />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,22rem)_1fr] lg:items-center">
        <MetalCard />
        <div className="grid gap-4">
          <p className="max-w-xl text-lg">
            Pay with your SETTLARK balance anywhere a card works. This card is not issued yet. No number is created and nothing is charged.
          </p>
          <ul className="grid gap-4 sm:grid-cols-3">
            {[
              [Landmark, "Metal", "Physical and virtual, with the SETTLARK mark."],
              [Globe2, "Global", "Spend where cards are accepted, once live."],
              [Shield, "Wallet-funded", "tUSD8 you already hold. No live network today."],
            ].map(([Icon, title, body]) => {
              const Mark = Icon as typeof Landmark;
              return (
                <li key={title as string} className="grid gap-1">
                  <Mark aria-hidden className="h-5 w-5 text-emerald" />
                  <h2 className="font-semibold">{title as string}</h2>
                  <p className="text-sm text-muted">{body as string}</p>
                </li>
              );
            })}
          </ul>
          <p className="text-sm text-muted">
            Not available yet.{" "}
            <Link href="/crypto-card">Open the public page</Link>
          </p>
        </div>
      </div>
    </>
  );
}
