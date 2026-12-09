import { describe, expect, it } from "vitest";
import { SettlarkApiError, SettlarkClient } from "../src/index.js";

function recorder(status = 200, body: unknown = { ok: true }) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe("SettlarkClient", () => {
  it("sends session, CSRF and org selection headers on writes", async () => {
    const { calls, fetchImpl } = recorder();
    const client = new SettlarkClient({ baseUrl: "https://app.example/", cookie: "sl_session=s", csrfToken: "c", orgId: "org-1", fetch: fetchImpl });
    await client.createOrder({ workflowId: "wf-1" });
    const headers = new Headers(calls[0]!.init.headers);
    expect(calls[0]!.url).toBe("https://app.example/api/v1/orders");
    expect(headers.get("x-settlark-csrf")).toBe("c");
    expect(headers.get("x-settlark-org")).toBe("org-1");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ workflowId: "wf-1", ledger: "aevum" });
  });

  it("never sends client-side economics when planning and confirming", async () => {
    const { calls, fetchImpl } = recorder();
    const client = new SettlarkClient({ baseUrl: "https://app.example", fetch: fetchImpl });
    await client.planOrder("o 1", { payer: "0xa", merchant: "0xb" });
    await client.confirmPayment({ kind: "escrow_funded", id: "o1", txHash: "0x01" });
    expect(calls[0]!.url).toBe("https://app.example/api/v1/orders/o%201/plan");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ payer: "0xa", merchant: "0xb" });
    expect(calls[1]!.url).toBe("https://app.example/api/v1/payments/confirm");
  });

  it("surfaces server errors with status and body", async () => {
    const { fetchImpl } = recorder(403, { error: "Your role cannot orders.write", code: "role" });
    const client = new SettlarkClient({ baseUrl: "https://app.example", fetch: fetchImpl });
    await expect(client.listOrders()).rejects.toBeInstanceOf(SettlarkApiError);
    await expect(client.listOrders()).rejects.toMatchObject({ status: 403, message: "Your role cannot orders.write" });
  });
});
