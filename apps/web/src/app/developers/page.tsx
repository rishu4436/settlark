import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Code, MarketingShell, OpenAppBand, PageHero, Section, Steps } from "@/components/marketing";

export const metadata: Metadata = {
  title: "Developers",
  description: "Build on SETTLARK: wallet sign-in, a REST API for invoices and checkouts, Agent Pay and a hosted MCP endpoint on Aevum testnet.",
};

export default function DevelopersPage() {
  return (
    <MarketingShell>
      <PageHero
        kicker="Developers"
        title={<>Programmable <em>commerce</em> on Aevum.</>}
        lede="The wallet signs. The API stores the commercial record and verifies receipts. Agents can pay approved services within limits you set."
      >
        <div className="land-cta">
          <Link href="/developers/mcp" className="btn btn-primary">
            Hosted MCP <ArrowRight aria-hidden className="h-4 w-4" />
          </Link>
        </div>
      </PageHero>

      <Section id="quickstart" kicker="REST API" title="Quickstart." lede="Testnet only. Keys and secrets are shown once in the app and are never embedded on this page.">
        <Steps
          items={[
            { title: "Sign in with your wallet", body: "POST /api/v1/auth/challenge with your address and chain id 44005, sign the returned message, then POST /api/v1/auth/verify. The session cookie is httpOnly; send the sl_csrf value in the x-settlark-csrf header on writes." },
            { title: "Create invoices and checkouts", body: "POST /api/v1/invoices with a recipient and line items, then issue it. POST /api/v1/checkouts creates a pay link with an amount and recipient." },
            { title: "Confirm a payment", body: "After the payer's transaction is mined, POST /api/v1/payments/confirm with the kind, id and txHash. Only status confirmed means paid; a 202 confirming response does not." },
          ]}
        />
        <Code label="Example requests">{`POST /api/v1/auth/challenge
{ "address": "0x…", "chainId": 44005 }

POST /api/v1/payments/confirm
{ "kind": "invoice", "id": "<invoice uuid>", "txHash": "0x…" }`}</Code>
        <p className="mk-note-line">API calls use your signed-in session today. Bearer API keys can be created but are not yet accepted for authentication.</p>
      </Section>

      <Section id="agents" kicker="Agent Pay" title="Agents that pay, with limits." lede="A direct tUSD8 rail for agents, separate from invoices.">
        <Steps
          items={[
            { title: "Fund a vault and set a policy", body: "Deposit tUSD8, choose an agent address and sign a grant with a per-payment cap, a total cap, a daily cap, approved recipients and an expiry." },
            { title: "Connect over MCP", body: "Issue a short-lived agent credential. It can discover services, read the budget, quote and prepare a payment, but it cannot move money." },
            { title: "The agent signs locally", body: "The agent signs the prepared vault payment with its own key. The API verifies the transaction and returns a receipt and the service result." },
          ]}
        />
        <p className="mk-note-line">Services today are SETTLARK-operated: a document fingerprint and a Bitcoin market price. They are demos of the rail, not a marketplace.</p>
        <div className="mk-links">
          <Link href="/developers/mcp">Hosted MCP setup →</Link>
        </div>
      </Section>

      <OpenAppBand title="Build on SETTLARK" body="Open the app to create an invoice or set up an agent policy." />
    </MarketingShell>
  );
}
