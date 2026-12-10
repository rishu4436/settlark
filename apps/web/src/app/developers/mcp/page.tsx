import type { Metadata } from "next";
import { Code, MarketingShell, OpenAppBand, PageHero, Section } from "@/components/marketing";

export const metadata: Metadata = { title: "Hosted MCP", description: "SETTLARK's hosted MCP endpoint for Agent Pay on Aevum testnet." };

const TOOLS = [
  ["agent_pay_discover", "List Agent Pay services. Read-only."],
  ["agent_pay_budget", "Read the on-chain vault budget."],
  ["agent_pay_quote", "Create an idempotent quote."],
  ["agent_pay_prepare", "Return unsigned vault pay() calldata."],
  ["agent_pay_verify", "Verify a hash the agent already broadcast."],
  ["agent_pay_receipt", "Read a verified receipt and service result."],
  ["agent_pay_status", "Quote or receipt status."],
  ["agent_pay_history", "Recent quotes for this credential."],
] as const;

export default function HostedMcpPage() {
  return (
    <MarketingShell>
      <PageHero
        kicker="Private preview"
        title={<>Hosted <em>MCP</em>.</>}
        lede="A Streamable HTTP MCP endpoint for Agent Pay. It can discover services, read the budget, quote and prepare an unsigned vault payment. It never holds an agent key and never broadcasts."
      />

      <Section id="connect" title="Connect." lede="Auth is a private Agent Pay bearer (sl_agent_…) issued in the app. This is not a public OAuth plugin." >
        <Code label="Initialize request">{`POST https://settlark.vercel.app/api/mcp
Authorization: Bearer sl_agent_…
Content-Type: application/json
Accept: application/json

{ "jsonrpc": "2.0", "id": 1, "method": "initialize",
  "params": { "protocolVersion": "2025-03-26", "capabilities": {},
              "clientInfo": { "name": "demo", "version": "0" } } }`}</Code>
        <Code label="Codex config">{`# Codex
[mcp_servers.settlark]
url = "https://settlark.vercel.app/api/mcp"
bearer_token_env_var = "SETTLARK_MCP_TOKEN"`}</Code>
        <Code label="Claude Code">{`# Claude Code
claude mcp add --transport http settlark https://settlark.vercel.app/api/mcp`}</Code>
        <p className="mk-note-line">Put the bearer in your client's environment. Never paste it into argv, git or chat.</p>
      </Section>

      <Section id="tools" title="Tools." lede="To spend, the agent wallet signs vault.pay() locally after agent_pay_prepare. The hosted agent_pay_execute returns SIGNER_REQUIRED." wide>
        <div className="mk-table-wrap">
          <table className="mk-table">
            <caption className="sr-only">Hosted MCP tools</caption>
            <thead>
              <tr>
                <th scope="col">Tool</th>
                <th scope="col">What it does</th>
              </tr>
            </thead>
            <tbody>
              {TOOLS.map(([name, body]) => (
                <tr key={name}>
                  <td><code>{name}</code></td>
                  <td>{body}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <OpenAppBand title="Set up an agent policy" body="Open the app, fund a vault and issue a credential." />
    </MarketingShell>
  );
}
