import type { Metadata } from "next";
import { Bot, Briefcase, Link2, Wallet } from "lucide-react";
import { Cards, MarketingShell, OpenAppBand, PageHero, Section } from "@/components/marketing";

export const metadata: Metadata = {
  title: "Use cases",
  description: "Freelancers, merchants, agent builders and everyday payers use SETTLARK to bill by @name and settle in tUSD8 on Aevum testnet.",
};

export default function UseCasesPage() {
  return (
    <MarketingShell>
      <PageHero
        kicker="Use cases"
        title={<>Built for people who <em>get paid</em>.</>}
        lede="Whether you bill one client, run a small shop or build with agents, the flow is the same: a name, a link, and a wallet signature."
      />

      <Section id="cases" title="Who uses it." lede="Today everything runs on Aevum testnet with tUSD8.">
        <Cards
          items={[
            {
              icon: <Briefcase />,
              title: "Freelancers and creators",
              body: "Claim @yourname, send a private invoice to a client's wallet, and get paid straight to your own. The receipt is on-chain, so there is nothing to chase.",
              tag: "Invoices · @name",
            },
            {
              icon: <Link2 />,
              title: "Shops and merchants",
              body: "Create a pay link with an amount and share it anywhere. Funds go directly to your wallet; SETTLARK never holds checkout money.",
              tag: "Pay links · Checkout",
            },
            {
              icon: <Bot />,
              title: "Agent builders",
              body: "Give an agent a capped, revocable budget in a vault. It can quote and pay approved services through MCP, and you stay in control on-chain.",
              tag: "Agent Pay · MCP",
            },
            {
              icon: <Wallet />,
              title: "Everyday payers",
              body: "Open a link, see the exact amount and estimated fee, and pay from your wallet. If it is interrupted, it resumes where it left off.",
              tag: "Pay · Receipts",
            },
          ]}
        />
        <p className="mk-note-line">Pay later, up to $500, is coming soon. It is not available yet.</p>
      </Section>

      <OpenAppBand />
    </MarketingShell>
  );
}
