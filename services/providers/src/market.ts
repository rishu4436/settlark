import { attest, listen, NOTE, PROVIDER, sendJson } from "./http.js";

const SOURCE = "https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,JPY";
const port = Number(process.env.MARKET_PORT ?? 8781);

function rate(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

async function quote(): Promise<{ status: number; body: Record<string, unknown> }> {
  const secret = process.env.PROVIDER_QUOTE_SECRET;
  let upstream: Response;
  try {
    upstream = await fetch(SOURCE, { signal: AbortSignal.timeout(8_000), headers: { accept: "application/json", "user-agent": "settlark-demo" } });
  } catch {
    return { status: 502, body: { provider: PROVIDER, note: NOTE, error: "upstream_unavailable" } };
  }
  if (!upstream.ok) return { status: 502, body: { provider: PROVIDER, note: NOTE, error: "upstream_unavailable" } };
  const payload = (await upstream.json()) as { base?: unknown; date?: unknown; rates?: Record<string, unknown> };
  const eur = rate(payload.rates?.EUR);
  const gbp = rate(payload.rates?.GBP);
  const jpy = rate(payload.rates?.JPY);
  if (payload.base !== "USD" || eur == null || gbp == null || jpy == null) {
    return { status: 502, body: { provider: PROVIDER, note: NOTE, error: "upstream_unavailable" } };
  }
  const quoteBody: Record<string, unknown> = {
    source: SOURCE,
    base: "USD",
    date: payload.date ?? null,
    rates: { EUR: eur, GBP: gbp, JPY: jpy },
    retrievedAt: new Date().toISOString(),
  };
  if (process.env.RPC_URL) {
    try {
      const rpc = await fetch(process.env.RPC_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
        signal: AbortSignal.timeout(8_000),
      });
      const decoded = (await rpc.json()) as { result?: unknown };
      if (!rpc.ok || typeof decoded.result !== "string") quoteBody.blockError = "rpc_unavailable";
      else quoteBody.blockNumber = BigInt(decoded.result).toString();
    } catch {
      quoteBody.blockError = "rpc_unavailable";
    }
  }
  if (!secret) return { status: 500, body: { provider: PROVIDER, note: NOTE, error: "PROVIDER_QUOTE_SECRET not configured" } };
  return { status: 200, body: attest({ provider: PROVIDER, note: NOTE, quote: quoteBody }, secret) };
}

listen(port, async (request, response) => {
  const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  if (request.method === "GET" && path === "/health") {
    sendJson(response, 200, { provider: PROVIDER, note: NOTE, ok: true });
    return;
  }
  if (request.method === "GET" && (path === "/" || path === "/quote")) {
    const result = await quote();
    sendJson(response, result.status, result.body);
    return;
  }
  sendJson(response, 404, { provider: PROVIDER, note: NOTE, error: "not_found" });
});
