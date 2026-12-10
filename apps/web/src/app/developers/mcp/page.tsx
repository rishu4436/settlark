import type { Metadata } from "next";
import { SiteFrame } from "@/components/site-frame";

export const metadata: Metadata = { title: "Hosted MCP" };

export default function HostedMcpPage() {
  return (
    <SiteFrame>
      <article className="mx-auto max-w-page px-4 py-14">
        <p className="text-xs font-semibold uppercase tracking-wide text-emerald">Private preview</p>
        <h1 className="font-display text-5xl">Hosted MCP</h1>
        <p className="mt-4 max-w-2xl text-muted">
          SETTLARK exposes a Streamable HTTP MCP endpoint. It can discover services, read budget, quote and prepare an unsigned vault payment. It never holds an agent key and never broadcasts.
        </p>
        <p className="mt-3 max-w-2xl text-sm text-muted">
          Auth is a private Agent Pay bearer (<code className="font-mono">sl_agent_…</code>) issued in the app. This is not a public OAuth plugin.
        </p>
        <pre className="mt-8 overflow-x-auto rounded-2xl border border-line bg-card p-4 text-sm">{`POST https://settlark.vercel.app/api/mcp
Authorization: Bearer sl_agent_…
Content-Type: application/json
Accept: application/json

{ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": { "name": "demo", "version": "0" } } }`}</pre>
        <h2 className="mt-10 font-display text-2xl">Codex</h2>
        <pre className="mt-3 overflow-x-auto rounded-2xl border border-line bg-card p-4 text-sm">{`[mcp_servers.settlark]
url = "https://settlark.vercel.app/api/mcp"
bearer_token_env_var = "SETTLARK_MCP_TOKEN"`}</pre>
        <h2 className="mt-8 font-display text-2xl">Claude Code</h2>
        <pre className="mt-3 overflow-x-auto rounded-2xl border border-line bg-card p-4 text-sm">{`claude mcp add --transport http settlark https://settlark.vercel.app/api/mcp`}</pre>
        <p className="mt-3 text-sm text-muted">Put the bearer in the environment your client supports. Do not paste it into argv, git, or chat.</p>
        <p className="mt-8 text-sm text-muted">
          To spend, the agent wallet signs <code className="font-mono">vault.pay()</code> locally after <code className="font-mono">agent_pay_prepare</code>. Hosted <code className="font-mono">agent_pay_execute</code> returns SIGNER_REQUIRED.
        </p>
      </article>
    </SiteFrame>
  );
}
