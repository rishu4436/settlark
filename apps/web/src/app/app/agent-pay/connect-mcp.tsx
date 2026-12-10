"use client";

const MCP_URL = "https://settlark.vercel.app/api/mcp";

const TABS = [
  {
    id: "codex",
    label: "Codex",
    status: "Implemented — handshake untested in this runtime",
    config: `[mcp_servers.settlark]
url = "${MCP_URL}"
bearer_token_env_var = "SETTLARK_MCP_TOKEN"`,
  },
  {
    id: "claude",
    label: "Claude Code",
    status: "Implemented — handshake untested in this runtime",
    config: `claude mcp add --transport http settlark ${MCP_URL}`,
  },
  {
    id: "grok",
    label: "Grok",
    status: "Implemented — use hosted HTTP MCP; this Grok Build session is not wired to /api/mcp",
    config: `MCP URL: ${MCP_URL}
Authorization: Bearer $SETTLARK_MCP_TOKEN`,
  },
] as const;

export function ConnectMcp() {
  return (
    <section className="card grid gap-3 p-5" aria-label="Connect AI agent">
      <h2 className="font-display text-xl">Connect AI agent</h2>
      <ol className="grid gap-1 text-sm text-muted">
        <li>1. Grant the agent on-chain with a recipient and caps.</li>
        <li>2. Issue an API credential above. Store it as SETTLARK_MCP_TOKEN. It is shown once.</li>
        <li>3. Point the client at {MCP_URL}.</li>
        <li>4. Discover, quote and prepare over MCP. Sign vault.pay() with the agent wallet locally. Hosted MCP never signs.</li>
      </ol>
      <div className="grid gap-3 md:grid-cols-3">
        {TABS.map((tab) => (
          <article key={tab.id} className="grid gap-2 rounded-xl border border-line p-3">
            <h3 className="font-semibold">{tab.label}</h3>
            <p className="text-xs text-muted">{tab.status}</p>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-[0.7rem] text-muted">{tab.config}</pre>
          </article>
        ))}
      </div>
      <p className="text-xs text-muted">
        Private bearer preview. Not a public OAuth plugin. Consumer Grok/Claude/ChatGPT websites are not claimed as compatible.
      </p>
    </section>
  );
}
