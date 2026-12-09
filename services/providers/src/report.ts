import { createHash } from "node:crypto";
import { canonicalJson } from "./canonical.js";
import { attest, listen, NOTE, PROVIDER, readBody, sendJson } from "./http.js";

const port = Number(process.env.REPORT_PORT ?? 8783);

function finite(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${path} must be a finite number`);
  return value;
}

function validated(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("JSON object required");
  const body = input as { market?: { base?: unknown; rates?: Record<string, unknown> }; stats?: Record<string, unknown> };
  const base = body.market?.base;
  if (typeof base !== "string" || base.length === 0) throw new Error("market.base is required");
  const rates = body.market?.rates;
  const stats = body.stats;
  if (!rates || !stats) throw new Error("market.rates and stats are required");
  const count = finite(stats.count, "stats.count");
  const variance = finite(stats.variance, "stats.variance");
  if (!Number.isInteger(count) || count < 0) throw new Error("stats.count must be a non-negative integer");
  if (!Number.isInteger(variance)) throw new Error("stats.variance must be an integer");
  return {
    market: {
      base,
      rates: {
        EUR: finite(rates.EUR, "market.rates.EUR"),
        GBP: finite(rates.GBP, "market.rates.GBP"),
        JPY: finite(rates.JPY, "market.rates.JPY"),
      },
    },
    stats: {
      count,
      min: finite(stats.min, "stats.min"),
      max: finite(stats.max, "stats.max"),
      mean: finite(stats.mean, "stats.mean"),
      variance,
    },
  };
}

listen(port, async (request, response) => {
  const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  if (request.method === "GET" && path === "/health") {
    sendJson(response, 200, { provider: PROVIDER, note: NOTE, ok: true });
    return;
  }
  if (request.method !== "POST" || (path !== "/" && path !== "/report")) {
    sendJson(response, 404, { provider: PROVIDER, note: NOTE, error: "not_found" });
    return;
  }
  const secret = process.env.PROVIDER_QUOTE_SECRET;
  if (!secret) {
    sendJson(response, 500, { provider: PROVIDER, note: NOTE, error: "PROVIDER_QUOTE_SECRET not configured" });
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readBody(request));
  } catch {
    sendJson(response, 400, { provider: PROVIDER, note: NOTE, error: "invalid_json" });
    return;
  }
  try {
    const subject = validated(parsed);
    const canonical = canonicalJson(subject);
    const body = {
      provider: PROVIDER,
      note: NOTE,
      report: {
        heading: "SETTLARK demo market and series report",
        market: subject.market,
        stats: subject.stats,
      },
      canonicalSha256: createHash("sha256").update(canonical).digest("hex"),
    };
    sendJson(response, 200, attest(body, secret));
  } catch (error) {
    sendJson(response, 400, { provider: PROVIDER, note: NOTE, error: error instanceof Error ? error.message : "invalid_report" });
  }
});
