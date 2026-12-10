"use client";

import { useState } from "react";

const MCP_URL = "https://settlark.vercel.app/api/mcp";

const TABS = [
  {
    id: "codex",
    label: "Codex",
    status: "Config ready. Live Codex CLI handshake is unverified until you run it.",
    config: `[mcp_servers.settlark]
url = "${MCP_URL}"
bearer_token_env_var = "SETTLARK_MCP_TOKEN"`,
  },
  {
    id: "claude",
    label: "Claude Code",
    status: "Config ready. Live Claude Code handshake is unverified until you run it.",
    config: `claude mcp add --transport http settlark ${MCP_URL}`,
  },
  {
    id: "grok",
    label: "Grok",
    status: "Hosted HTTP MCP is live. This Grok Build chat is not connected to /api/mcp.",
    config: `MCP URL: ${MCP_URL}
Authorization: Bearer $SETTLARK_MCP_TOKEN`,
  },
] as const;

export function ConnectMcp() {
  const [copied, setCopied] = useState<string | null>(null);
  const [probe, setProbe] = useState<string>("Not tested");

  async function copy(label: string, value: string) {
    await navigator.clipboard.writeText(value);
    setCopied(label);
  }

  async function testEndpoint() {
    setProbe("Testing…");
    try {
      const get = await fetch("/api/mcp", { method: "GET" });
      const post = await fetch("/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      });
      const getBody = (await get.json()) as { name?: string; signs?: boolean };
      if (get.ok && getBody.name === "settlark-mcp" && post.status === 401) {
        setProbe("Endpoint up. Unauthenticated initialize is 401. Hosted MCP does not sign. x402 and OAuth stay disabled.");
        return;
      }
      setProbe(`Unexpected: GET ${get.status}, POST ${post.status}`);
    } catch (error) {
      setProbe(error instanceof Error ? error.message : "Probe failed");
    }
  }

  return (
    <section className="card grid gap-3 p-5" aria-label="Connect AI agent">
      <h2 className="font-display text-xl">Connect AI agent</h2>
      <ol className="grid gap-1 text-sm text-muted">
        <li>1. Grant the agent on-chain with a recipient and caps.</li>
        <li>2. Issue an API credential above. Store it as SETTLARK_MCP_TOKEN. It is shown once.</li>
        <li>3. Point the client at {MCP_URL}.</li>
        <li>4. Discover, quote and prepare over MCP. Sign vault.pay() with the agent wallet locally. Hosted MCP never signs.</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-ghost btn-small" onClick={() => void copy("url", MCP_URL)}>
          {copied === "url" ? "Copied URL" : "Copy MCP URL"}
        </button>
        <button type="button" className="btn btn-ghost btn-small" onClick={() => void testEndpoint()}>
          Test connection
        </button>
      </div>
      <p className="text-sm text-muted" role="status">{probe}</p>
      <div className="grid gap-3 md:grid-cols-3">
        {TABS.map((tab) => (
          <article key={tab.id} className="grid gap-2 rounded-xl border border-line p-3">
            <h3 className="font-semibold">{tab.label}</h3>
            <p className="text-xs text-muted">{tab.status}</p>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-[0.7rem] text-muted">{tab.config}</pre>
            <button type="button" className="btn btn-ghost btn-small justify-self-start" onClick={() => void copy(tab.id, tab.config)}>
              {copied === tab.id ? "Copied" : "Copy config"}
            </button>
          </article>
        ))}
      </div>
      <p className="text-xs text-muted">
        Private bearer preview. Not OAuth. Native x402 exact cannot spend vault tUSD8. Consumer Grok/Claude/ChatGPT websites are not claimed as compatible.
      </p>
    </section>
  );
}
