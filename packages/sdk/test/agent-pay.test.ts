import { describe, expect, it, vi } from "vitest";
import { assertAgentPayPrepared, assertSafeAgentPayBroadcast, SettlarkAgentPayClient, type AgentPayPrepared } from "../src/agent-pay.js";

const addr = (chr: string): `0x${string}` => `0x${chr.repeat(40)}`;
const hash = `0x${"b".repeat(64)}`;
const terms = {
  quoteId: "11111111-2222-4333-8444-555555555555",
  serviceId: "document-hash",
  chainId: 44005,
  token: addr("1"),
  vault: addr("2"),
  owner: addr("3"),
  agent: addr("4"),
  recipient: addr("5"),
  amount: "250000",
  expiresAt: "2026-12-10T13:00:00.000Z",
  status: "quoted",
};
const now = Date.parse("2026-12-10T12:50:00.000Z");
const prepared: AgentPayPrepared = {
  ...terms, status: "prepared", deadline: Math.floor(Date.parse(terms.expiresAt) / 1_000).toString(),
  epoch: "1", paymentRef: hash, transaction: { chainId: terms.chainId, to: terms.vault, from: terms.agent, value: "0", data: `0x592d36d1${
    [BigInt(terms.owner), BigInt(terms.recipient), BigInt(terms.amount), BigInt(hash), 1n, BigInt(Math.floor(Date.parse(terms.expiresAt) / 1_000))]
      .map((value) => value.toString(16).padStart(64, "0")).join("")
  }` },
};
const service = { id: terms.serviceId, name: "Document fingerprint", description: "Fingerprints text", recipient: terms.recipient, amount: terms.amount };
const pin = { chainId: terms.chainId, token: terms.token, agent: terms.agent, vault: terms.vault };

describe("Agent Pay buyer SDK", () => {
  it("discovers, reads budget, quotes, prepares and confirms without forwarding local signing fields", async () => {
    const request = vi.fn().mockResolvedValueOnce(Response.json({ services: [service] }))
      .mockResolvedValueOnce(Response.json({
        owner: terms.owner, agent: terms.agent, chainId: terms.chainId, token: terms.token, vault: terms.vault, recipient: terms.recipient,
        blockNumber: "100", balance: "1000000", frozen: false, allowed: true, epoch: "1", expiry: "1796907600", perPayment: "1000000",
        aggregateCap: "1000000", dailyCap: "1000000", spent: "0", active: true, remaining: "1000000",
      })).mockResolvedValueOnce(Response.json(terms, { status: 201 }))
      .mockResolvedValueOnce(Response.json(prepared))
      .mockResolvedValueOnce(Response.json({ status: "confirming", confirmations: "1", required: "5" }, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ status: "verified", receipt: { txHash: hash }, result: { algorithm: "SHA-256", digest: "abcd" } }));
    const client = new SettlarkAgentPayClient({ baseUrl: "https://example.test", apiKey: "scoped-token", fetch: request });
    expect((await client.discover()).services).toEqual([service]);
    expect((await client.budget()).remaining).toBe("1000000");
    const callerInput = { serviceId: terms.serviceId, input: "same text", idempotencyKey: "unique-demo-key-1", privateKey: "not transferred", to: addr("9") };
    expect(await client.quote(callerInput)).toEqual(terms);
    // The production method also refuses expired prepare responses; use the fixture clock here.
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try { expect(await client.prepare(terms.quoteId)).toEqual(prepared); } finally { clock.mockRestore(); }
    expect(await client.verify(terms.quoteId, hash)).toMatchObject({ status: "confirming" });
    expect(await client.receipt(terms.quoteId)).toMatchObject({ status: "verified" });
    expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual(["/api/v1/agent-pay/services", "/api/v1/agent-pay/budget", "/api/v1/agent-pay/quote", "/api/v1/agent-pay/prepare", "/api/v1/agent-pay/verify", `/api/v1/agent-pay/receipt/${terms.quoteId}`]);
    const opts = request.mock.calls.map((call) => call[1] as RequestInit & { headers: Headers });
    expect(opts[0]!.headers.has("authorization")).toBe(false);
    expect(opts.slice(1).every((o) => o.headers.get("authorization") === "Bearer scoped-token" && o.redirect === "error")).toBe(true);
    expect(JSON.parse(String(opts[2]!.body))).toEqual({ serviceId: terms.serviceId, input: "same text", idempotencyKey: "unique-demo-key-1" });
    expect(JSON.parse(String(opts[4]!.body))).toEqual({ quoteId: terms.quoteId, txHash: hash });
  });

  it("rejects remote cleartext and invalid submit identifiers before making requests", async () => {
    const request = vi.fn();
    expect(() => new SettlarkAgentPayClient({ baseUrl: "http://example.test" })).toThrow(/HTTPS origin/);
    const client = new SettlarkAgentPayClient({ baseUrl: "http://127.0.0.1:3000", fetch: request });
    await expect(client.verify(terms.quoteId, "0x1234")).rejects.toThrow(/transaction hash/);
    await expect(client.quote({ serviceId: terms.serviceId, input: "🥭".repeat(1025), idempotencyKey: "unique-demo-key-2" })).rejects.toThrow(/UTF-8/);
    await expect(client.budget()).rejects.toThrow(/scoped Agent Pay bearer/);
    expect(request).not.toHaveBeenCalled();
  });

  it("checks bound preparation, remaining deadline and immutable economic/transaction terms", () => {
    expect(assertAgentPayPrepared(terms, prepared, pin, now)).toEqual(prepared);
    for (const bad of [
      { ...prepared, owner: addr("9") }, { ...prepared, recipient: addr("9") }, { ...prepared, amount: "250001" },
      { ...prepared, deadline: String(BigInt(prepared.deadline) + 1n) }, { ...prepared, epoch: "0" },
      { ...prepared, transaction: { ...prepared.transaction, data: `0x12345678${prepared.transaction.data.slice(10)}` } },
      { ...prepared, transaction: { ...prepared.transaction, from: addr("8") } }, { ...prepared, transaction: { ...prepared.transaction, value: "1" } },
    ]) {
      expect(() => assertAgentPayPrepared(terms, bad, pin, now)).toThrow();
    }
    expect(() => assertAgentPayPrepared(terms, prepared, pin, Date.parse(terms.expiresAt))).toThrow(/expired/);
  });

  it("requires a separately approved testnet intent before permitting a broadcast", () => {
    const intent = {
      ...terms, paymentRef: hash, epoch: "1", maximumAmount: terms.amount,
      idempotencyKey: "approved-request-1", inputHash: "c".repeat(64),
    };
    const candidate = { ...prepared, idempotencyKey: intent.idempotencyKey, inputHash: intent.inputHash };
    expect(() => assertSafeAgentPayBroadcast(candidate, intent, terms.agent, false, now)).toThrow(/AGENT_PAY_ALLOW_AEVUM/);
    expect(() => assertSafeAgentPayBroadcast(candidate, intent, "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", true, now)).toThrow(/Anvil/);
    expect(() => assertSafeAgentPayBroadcast(candidate, intent, addr("9"), true, now)).toThrow(/granted agent/);
    expect(() => assertSafeAgentPayBroadcast(candidate, { ...intent, chainId: 1 }, terms.agent, true, now)).toThrow(/testnet/);
    for (const changed of [
      { recipient: addr("9") }, { owner: addr("9") }, { maximumAmount: "1" }, { idempotencyKey: "different-request" },
      { quoteId: "different-quote" }, { paymentRef: `0x${"d".repeat(64)}` }, { epoch: "2" }, { inputHash: "d".repeat(64) },
    ]) {
      expect(() => assertSafeAgentPayBroadcast(candidate, { ...intent, ...changed }, terms.agent, true, now)).toThrow();
    }
    expect(assertSafeAgentPayBroadcast(candidate, intent, terms.agent, true, now).transaction.to).toBe(terms.vault);
  });
});
