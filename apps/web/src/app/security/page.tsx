import type { Metadata } from "next";
import { Ban, Bot, Eye, KeyRound, ShieldCheck, Wallet } from "lucide-react";
import { Cards, MarketingShell, OpenAppBand, PageHero, Section } from "@/components/marketing";
import { SecurityConfig } from "@/components/security-config";

export const metadata: Metadata = {
  title: "Security",
  description: "You sign every payment, SETTLARK never holds checkout funds, invoices are bound to the payer, and agent budgets are capped and revocable.",
};

export default function SecurityPage() {
  return (
    <MarketingShell>
      <PageHero
        kicker="Security"
        title={<>You sign. The chain <em>enforces</em>.</>}
        lede="SETTLARK is designed so that moving money always needs your wallet, and the limits that matter live in contracts rather than in our database."
      />

      <Section id="principles" title="How your money is protected.">
        <Cards
          items={[
            { icon: <KeyRound />, title: "Wallet sign-in", body: "No password and no email. You sign a one-time message that is bound to this site and expires in minutes. Replays are rejected." },
            { icon: <Wallet />, title: "You sign every payment", body: "Payments are signed in your wallet. SETTLARK verifies the receipt; it never broadcasts a transfer for you." },
            { icon: <ShieldCheck />, title: "No custody of checkout funds", body: "The checkout contract pays the merchant directly and does not keep the money." },
            { icon: <Eye />, title: "Private invoices", body: "An invoice sent to a wallet is bound to it and private by default. Only the amount, status and sender's @name show on the public link." },
            { icon: <Bot />, title: "Capped agents", body: "Agent Pay uses a vault with a per-payment limit, a total cap, a daily cap, an approved recipient list and an expiry of at most 30 days. You can freeze, revoke or withdraw on-chain. The hosted MCP never holds an agent key." },
            { icon: <Ban />, title: "Confirmed means confirmed", body: "A payment is confirmed only after 5 confirmations and a matching Paid event. A submitted hash alone is not enough." },
          ]}
        />
      </Section>

      <Section id="limits" title="What to know." lede="Honest limits, so you can judge SETTLARK fairly.">
        <Cards
          columns={1}
          items={[
            { title: "Testnet only", body: "SETTLARK runs on Aevum testnet (chain 44005). tUSD8 and tQDAY are test assets with no cash value, and there is no mainnet release." },
            { title: "No independent audit yet", body: "The contracts and app have not been through an independent security audit. Do not treat testnet results as a security guarantee." },
            { title: "SLP are not a token", body: "Rewards points are non-transferable application points, not a token, prize or yield." },
          ]}
        />
      </Section>

      <Section id="deployment" title="This deployment." lede="Read live from the running app. An empty address means that contract is not deployed." wide>
        <SecurityConfig />
      </Section>

      <OpenAppBand />
    </MarketingShell>
  );
}
