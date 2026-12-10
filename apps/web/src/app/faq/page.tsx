import type { Metadata } from "next";
import { MarketingShell, OpenAppBand, PageHero, Section } from "@/components/marketing";

export const metadata: Metadata = { title: "FAQ", description: "Answers about SETTLARK payments, custody, Agent Pay, rewards and the Aevum testnet." };

const ITEMS = [
  ["What is SETTLARK?", "A wallet-first way to bill anyone by @name and get paid to your own wallet, with on-chain receipts. It runs on the QDay Aevum testnet."],
  ["Is this real money?", "No. SETTLARK runs on Aevum testnet (chain 44005). tUSD8 and tQDAY are test assets with no monetary value, and there is no mainnet release yet."],
  ["Does SETTLARK hold my funds?", "Not for checkout. The checkout contract pays the merchant directly. Only Agent Pay vaults and Studio escrow hold balances, inside their own rules, and an owner can withdraw an unused vault balance."],
  ["When is a payment confirmed?", "After the app sees a successful receipt with at least 5 confirmations and a matching Paid event for that invoice. A submitted transaction hash alone is not confirmed."],
  ["What if a payment is interrupted?", "It stays pending and is checked against the chain. If it landed, it shows as paid; if it reverted, you can pay again. Nothing is charged twice."],
  ["What is Agent Pay?", "A capped vault for agents. You deposit tUSD8, set per-payment, total and daily limits and approved recipients, and an agent can pay within them over MCP. You can freeze, revoke or withdraw on-chain."],
  ["Can an AI agent buy things on its own?", "Within the policy you set, an agent can pay approved recipients. The hosted MCP never holds the agent's key; the agent signs locally."],
  ["What are SLP points?", "Non-transferable application points for using the app. They are not a token, a prize or a yield, and they have no cash value."],
  ["Is Pay later available?", "Not yet. Pay later (up to $500, without selling your stocks or crypto) is coming soon, and terms and availability will be announced."],
  ["Has it been audited?", "Not independently. Treat SETTLARK as a testnet product and do not rely on it for real value."],
] as const;

export default function FaqPage() {
  return (
    <MarketingShell>
      <PageHero kicker="FAQ" title={<>Questions, <em>answered</em>.</>} lede="The short version of how SETTLARK works and what it does not do." />
      <Section id="faq" title="Common questions.">
        <div className="mk-faq">
          {ITEMS.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </Section>
      <OpenAppBand />
    </MarketingShell>
  );
}
