import { summarize } from "./math.js";
import { attest, listen, NOTE, PROVIDER, readBody, sendJson } from "./http.js";

const port = Number(process.env.STATS_PORT ?? 8782);

listen(port, async (request, response) => {
  const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  if (request.method === "GET" && path === "/health") {
    sendJson(response, 200, { provider: PROVIDER, note: NOTE, ok: true });
    return;
  }
  if (request.method !== "POST" || (path !== "/" && path !== "/stats")) {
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
  const series = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as { series?: unknown }).series : parsed;
  try {
    const summary = summarize(series);
    sendJson(response, 200, attest({ provider: PROVIDER, note: NOTE, stats: summary }, secret));
  } catch (error) {
    sendJson(response, 400, { provider: PROVIDER, note: NOTE, error: error instanceof Error ? error.message : "invalid_series" });
  }
});
