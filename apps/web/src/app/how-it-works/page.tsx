import type { Metadata } from "next";
import { Bot, Clock, Link2, Wrench } from "lucide-react";
import { Cards, FactCard, MarketingShell, OpenAppBand, PageHero, Section, Steps } from "@/components/marketing";

export const metadata: Metadata = {
  title: "How it works",
  description: "From invoice to on-chain settlement in three steps. SETTLARK keeps the record, your wallet signs, and Aevum moves the tUSD8.",
};

export default function HowItWorksPage() {
  return (
    <MarketingShell>
      <PageHero
        kicker="How it works"
        title={<>From invoice to <em>settlement</em>, on chain.</>}
        lede="SETTLARK keeps the commercial record. Your wallet signs. The chain moves the tUSD8. A payment counts as paid only when the chain says so."
        aside={
          <FactCard
            title="At a glance"
            rows={[
              ["Network", "Aevum testnet (44005)"],
              ["Asset", "tUSD8"],
              ["Confirmed after", "5 confirmations"],
              ["Checkout funds", "Never held by SETTLARK"],
            ]}
            note="Testnet tokens have no cash value."
          />
        }
      />

      <Section id="steps" kicker="The flow" title="Three steps." lede="A wallet-native flow for requesting and receiving payments on-chain.">
        <Steps
          items={[
            { title: "Claim your @name", body: "Sign one short message with your wallet to claim a handle such as @yourbrand. People can then bill and pay you by name. Your wallet is your account." },
            { title: "Send an invoice", body: "Add an amount, a note and an expiry, then send it to an @name or wallet. Invoices to a person are bound to that wallet and private by default. You can also share an open pay link." },
            { title: "Get paid on chain", body: "The payer approves tUSD8 and pays from their wallet. You see the payment as confirmed once it has 5 confirmations and matches the invoice, and both sides keep the receipt." },
          ]}
        />
      </Section>

      <Section id="detail" kicker="Under the hood" title="What the chain checks." lede="The rules are enforced by the checkout contract, not by a promise.">
        <Cards
          items={[
            { title: "Published on chain", body: "Sending an invoice registers it on the checkout contract from your wallet. SETTLARK reads the terms back from the chain before it shows the invoice as issued." },
            { title: "Bound to the payer", body: "An invoice sent to a wallet can only be paid by that wallet. Any other wallet is rejected by the contract." },
            { title: "Simulated before you sign", body: "The payer sees an estimated network fee (an estimate, not a guaranteed maximum), and the payment is simulated before the wallet asks for a signature." },
            { title: "Resumable", body: "If a payment is interrupted or slow, it stays pending and resumes on its own once the chain shows the result. Nothing is paid twice." },
            { title: "Cancel means cancel", body: "Cancelling a published invoice is an on-chain action from your wallet. If the payer's payment lands first, the invoice is paid." },
            { title: "Receipts", body: "Receipts show who paid and who received, with the transaction on the Aevum explorer." },
          ]}
        />
      </Section>

      <Section id="more" kicker="Beyond invoices" title="More ways to move money." lede="Everything runs on the same rails: tUSD8 on Aevum testnet.">
        <Cards
          columns={2}
          items={[
            { icon: <Link2 />, title: "Pay links", body: "Share a link with an amount. The payer pays from their wallet and the funds go straight to yours." },
            { icon: <Bot />, title: "Agent Pay", body: "Fund a vault, set a capped policy for an agent, and let it pay approved recipients over MCP. You can freeze or revoke on-chain." },
            { icon: <Wrench />, title: "Studio", body: "Advanced tools for builders: workflows, escrow-backed settlement and API access." },
            { icon: <Clock />, title: "Pay later", body: "Pay up to $500 later without selling your stocks or crypto.", tag: "Coming soon" },
          ]}
        />
      </Section>

      <Section id="roadmap" kicker="Roadmap" title="Where it is going." lede="Plans and targets, not promises. Dates can move.">
        <Cards
          columns={3}
          items={[
            { title: "Live now", body: "Payments, pay links, Agent Pay with MCP, Studio settlement and rewards on Aevum testnet.", tag: "Dec 2026" },
            { title: "Next", body: "Pay later, a security review, hardening, more stablecoins, mobile polish and developer docs.", tag: "Dec 2026 to Jan 2027" },
            { title: "Mainnet", body: "A launch only after an independent security review and a production setup are done.", tag: "Target: Feb 2027" },
          ]}
        />
      </Section>

      <OpenAppBand />
    </MarketingShell>
  );
}
