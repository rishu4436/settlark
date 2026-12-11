import { afterAll, describe, expect, it } from "vitest";
import { outputHashOf, validateOutput, verifyReceipt } from "@settlark/core";
import { createProvider, fixtureFx, marketHandler, reportHandler, serveProvider, serveProviders, statsHandler, type Fault } from "../src/index.js";

const SECRET = "test-only-secret";
const WF = `0x${"1".repeat(64)}` as const;
const ORDER = `0x${"2".repeat(64)}` as const;
let fault: Fault = "none";
const market = createProvider({
  providerId: "fx-primary",
  recipient: "0x00000000000000000000000000000000000000a1",
  secret: SECRET,
  serviceType: "market-data",
  outputSchema: "fx-rates.v1",
  price: 300_000n,
  run: marketHandler(fixtureFx, "fixture: deterministic snapshot"),
  fault: () => fault,
});

describe("demo providers", () => {
  const servers: { close: () => void }[] = [];
  afterAll(() => servers.forEach((s) => s.close()));

  it("quotes, executes and signs a receipt bound to the output over HTTP", async () => {
    const { server, url } = await serveProvider(market);
    servers.push(server);
    const quote = (await (await fetch(`${url}/quote`, { method: "POST", body: JSON.stringify({ requestId: "r1", nodeId: "market", workflowHash: WF }) })).json()) as any;
    const res = await fetch(`${url}/execute`, { method: "POST", body: JSON.stringify({ quote, orderId: ORDER, inputs: {} }) });
    expect(res.status).toBe(200);
    const { output, receipt } = (await res.json()) as any;
    expect(validateOutput("fx-rates.v1", output).ok).toBe(true);
    const check = verifyReceipt(receipt, output, {
      secret: SECRET, providerId: "fx-primary", orderId: ORDER, nodeId: "market", workflowHash: WF,
      quoteNonce: quote.body.nonce, amount: 300_000n, outputSchema: "fx-rates.v1", now: Date.now(), maxAgeMs: 60_000,
    });
    expect(check.ok).toBe(true);
    // idempotent retry, but the same quote cannot be reused for a different order
    const again = await fetch(`${url}/execute`, { method: "POST", body: JSON.stringify({ quote, orderId: ORDER, inputs: {} }) });
    expect(((await again.json()) as any).receipt.signature).toBe(receipt.signature);
    const other = await fetch(`${url}/execute`, { method: "POST", body: JSON.stringify({ quote, orderId: `0x${"3".repeat(64)}`, inputs: {} }) });
    expect(other.status).toBe(409);
    const forged = await fetch(`${url}/execute`, { method: "POST", body: JSON.stringify({ quote: { ...quote, body: { ...quote.body, amount: "1" } }, orderId: ORDER, inputs: {} }) });
    expect(forged.status).toBe(400);
  });

  it("injected faults produce receipts the platform rejects", async () => {
    for (const f of ["wrong_hash", "overcharge", "bad_output"] as const) {
      fault = f;
      const quote = market.quote({ requestId: "r2", nodeId: "market", workflowHash: WF });
      const { output, receipt } = await market.execute({ quote, orderId: ORDER, inputs: {} });
      const check = verifyReceipt(receipt, output, {
        secret: SECRET, providerId: "fx-primary", orderId: ORDER, nodeId: "market", workflowHash: WF,
        quoteNonce: quote.body.nonce, amount: 300_000n, outputSchema: "fx-rates.v1", now: Date.now(), maxAgeMs: 60_000,
      });
      const schemaOk = validateOutput("fx-rates.v1", output).ok;
      expect(check.ok && schemaOk).toBe(false);
    }
    fault = "fail";
    const quote = market.quote({ requestId: "r3", nodeId: "market", workflowHash: WF });
    await expect(market.execute({ quote, orderId: ORDER, inputs: {} })).rejects.toThrow(/unavailable/);
    fault = "none";
  });

  it("stats and report handlers produce schema-valid outputs", async () => {
    const m = await marketHandler(fixtureFx, "fixture")();
    const s = await statsHandler({ market: m });
    expect(validateOutput("stats.v1", s).ok).toBe(true);
    const r = await reportHandler({ market: m, analytics: s });
    expect(validateOutput("report.v1", r).ok).toBe(true);
    expect(outputHashOf(r)).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it("mounts several providers under path prefixes on one port (hosted mode)", async () => {
    const { server, url } = await serveProviders({ "fx-primary": market }, 0, "127.0.0.1", () => ({ ready: false, worker: "starting" }));
    servers.push(server);
    const response = await fetch(`${url}/health`);
    const health = (await response.json()) as any;
    expect(response.status).toBe(503);
    expect(health.providers).toEqual(["fx-primary"]);
    expect(health.runtime).toEqual({ ready: false, worker: "starting" });
    expect((await fetch(`${url}/fx-primary/health`)).status).toBe(200);
    expect((await fetch(`${url}/unknown/quote`, { method: "POST", body: "{}" })).status).toBe(404);
    const quote = (await (await fetch(`${url}/fx-primary/quote`, { method: "POST", body: JSON.stringify({ requestId: "r9", nodeId: "market", workflowHash: WF }) })).json()) as any;
    expect(quote.body.providerId).toBe("fx-primary");
  });
});
