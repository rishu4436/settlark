import { describe, expect, it } from "vitest";
import {
  RESEARCH_REPORT_TEMPLATE,
  SettlementError,
  assertWorkflowGraph,
  can,
  canPlatform,
  canonicalJson,
  deriveSettlement,
  executionOrder,
  fallbackFor,
  outputHashOf,
  paidNodes,
  parseAmount,
  parseBps,
  signQuote,
  signReceipt,
  validateOutput,
  verifyEvent,
  verifyQuote,
  verifyReceipt,
  verifyReceiptContext,
  type FundedTerms,
} from "../src/index.js";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
const H = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as `0x${string}`;
const SECRET = "test-only-provider-secret";

describe("capability model", () => {
  it("denies viewer writes and separates platform operators", () => {
    expect(can("viewer", "org.read")).toBe(true);
    expect(can("viewer", "commerce.write")).toBe(false);
    expect(can("viewer", "workflows.write")).toBe(false);
    expect(can("admin", "finance.approve")).toBe(false);
    expect(can("approver", "finance.approve")).toBe(true);
    expect(can("finance", "finance.approve")).toBe(false);
    expect(can("agent", "keys.manage")).toBe(false);
    expect(canPlatform("operator", "platform.codes")).toBe(true);
    expect(canPlatform(null, "platform.codes")).toBe(false);
    expect(canPlatform("user", "platform.risk")).toBe(false);
  });
});

describe("strict money parsing", () => {
  it("rejects floats, negatives, junk and out-of-range values", () => {
    expect(parseAmount("1.5")).toBe(1_500_000n);
    expect(parseAmount("250", { mode: "base" })).toBe(250n);
    expect(() => parseAmount(1.5)).toThrow();
    expect(() => parseAmount("-1")).toThrow();
    expect(() => parseAmount("1e6")).toThrow();
    expect(() => parseAmount("0")).toThrow();
    expect(parseAmount("0", { allowZero: true })).toBe(0n);
    expect(() => parseAmount("1.0000001")).toThrow();
    expect(() => parseAmount("999999999999999999999999")).toThrow();
    expect(parseBps("3000")).toBe(3000n);
    expect(() => parseBps("10001")).toThrow();
    expect(() => parseBps("1.5")).toThrow();
  });
});

describe("workflow DAG", () => {
  it("validates the reference template and orders execution", () => {
    expect(() => assertWorkflowGraph(RESEARCH_REPORT_TEMPLATE)).not.toThrow();
    const order = executionOrder(RESEARCH_REPORT_TEMPLATE).map((n) => n.id);
    expect(order.indexOf("market")).toBeLessThan(order.indexOf("analytics"));
    expect(order.indexOf("analytics")).toBeLessThan(order.indexOf("report"));
    expect(order.at(-1)).toBe("settle");
    expect(paidNodes(RESEARCH_REPORT_TEMPLATE).map((n) => n.id)).toEqual(["market", "analytics", "report"]);
    expect(fallbackFor(RESEARCH_REPORT_TEMPLATE, "market")?.id).toBe("market_fallback");
  });

  it("rejects execute nodes without caps or schema, and non-terminal settle", () => {
    const g = structuredClone(RESEARCH_REPORT_TEMPLATE);
    g.nodes = g.nodes.map((n) => (n.id === "analytics" ? { ...n, costCap: undefined } : n));
    expect(() => assertWorkflowGraph(g)).toThrow();
    const h = structuredClone(RESEARCH_REPORT_TEMPLATE);
    h.nodes = h.nodes.map((n) => (n.id === "report" ? { ...n, outputSchema: undefined } : n));
    expect(() => assertWorkflowGraph(h)).toThrow();
    const k = structuredClone(RESEARCH_REPORT_TEMPLATE);
    k.edges.push({ from: "settle", to: "deliver", when: "success" });
    expect(() => assertWorkflowGraph(k)).toThrow();
  });
});

describe("signed quotes and receipts", () => {
  const body = {
    v: 1 as const,
    providerId: "fx-primary",
    recipient: A(0xa1),
    serviceType: "market-data",
    outputSchema: "fx-rates.v1",
    requestId: "ord_1",
    nodeId: "market",
    workflowHash: H(7),
    amount: "300000",
    expiresAt: 2_000,
    nonce: "0".repeat(31) + "1",
    latencyMs: 30,
  };
  const expectQ = {
    secret: SECRET,
    providerId: "fx-primary",
    registeredRecipient: A(0xa1),
    requestId: "ord_1",
    nodeId: "market",
    workflowHash: H(7),
    serviceType: "market-data",
    outputSchema: "fx-rates.v1",
    now: 1_000,
  };

  it("accepts a valid quote and rejects tampering, expiry, rebinding, replay and wrong recipient", () => {
    const q = signQuote(SECRET, body);
    expect(verifyQuote(q, expectQ).ok).toBe(true);
    expect(verifyQuote({ ...q, body: { ...q.body, amount: "1" } }, expectQ)).toEqual({ ok: false, reason: "bad_signature" });
    expect(verifyQuote(q, { ...expectQ, secret: "other" })).toEqual({ ok: false, reason: "bad_signature" });
    expect(verifyQuote(q, { ...expectQ, now: 3_000 })).toEqual({ ok: false, reason: "expired" });
    expect(verifyQuote(q, { ...expectQ, nodeId: "analytics" })).toEqual({ ok: false, reason: "wrong_binding" });
    expect(verifyQuote(q, { ...expectQ, registeredRecipient: A(0xbad) })).toEqual({ ok: false, reason: "unapproved_recipient" });
    expect(verifyQuote(q, { ...expectQ, seenNonce: () => true })).toEqual({ ok: false, reason: "replayed" });
    expect(verifyQuote({ body: { ...body, recipient: "nope" }, signature: q.signature }, expectQ)).toEqual({ ok: false, reason: "malformed" });
  });

  it("binds receipts to the output hash so fabricated delivery fails", () => {
    const output = { kind: "stats", count: 3, min: 1, max: 3, mean: 2, stdev: 0.8 };
    const r = signReceipt(SECRET, {
      v: 1,
      providerId: "stats",
      orderId: H(1),
      nodeId: "analytics",
      workflowHash: H(7),
      quoteNonce: "0".repeat(31) + "2",
      amount: "200000",
      outputSchema: "stats.v1",
      outputHash: outputHashOf(output),
      completedAt: 10_000,
    });
    const exp = {
      secret: SECRET,
      providerId: "stats",
      orderId: H(1),
      nodeId: "analytics",
      workflowHash: H(7),
      quoteNonce: "0".repeat(31) + "2",
      amount: 200_000n,
      outputSchema: "stats.v1",
      now: 11_000,
      maxAgeMs: 60_000,
    };
    expect(verifyReceipt(r, output, exp).ok).toBe(true);
    expect(verifyReceipt(r, { ...output, mean: 2.5 }, exp).ok).toBe(false);
    expect(verifyReceipt(r, output, { ...exp, amount: 200_001n }).ok).toBe(false);
    expect(verifyReceipt(r, output, { ...exp, orderId: H(2) }).ok).toBe(false);
    expect(verifyReceipt(r, output, { ...exp, now: 200_000 }).ok).toBe(false);
    expect(verifyReceipt({ ...r, body: { ...r.body, amount: "1" } }, output, exp).ok).toBe(false);
    expect(validateOutput("stats.v1", output).ok).toBe(true);
    expect(validateOutput("stats.v1", { ...output, mean: 99 }).ok).toBe(false);
    expect(validateOutput("unknown.v1", output).ok).toBe(false);
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe('{"a":[2,{"c":2,"d":1}],"b":1}');
  });
});

describe("settlement derivation", () => {
  const terms: FundedTerms = {
    gross: 2_000_000n,
    maxProviderCost: 1_200_000n,
    fee: 20_000n,
    minMarginBps: 2_000n,
    merchant: A(0xe),
    feeRecipient: A(0xf),
    payer: A(0xc),
    caps: [
      { account: A(0xa1), cap: 500_000n },
      { account: A(0xa2), cap: 400_000n },
      { account: A(0xf), cap: 20_000n },
      { account: A(0xe), cap: 1_980_000n },
    ],
  };
  const fresh = { spent: 0n, refunded: 0n, reserved: 0n, paidTo: {} };

  it("pays verified providers, the exact fee and the merchant remainder, conserving funds", () => {
    const s = deriveSettlement(terms, fresh, [
      { recipient: A(0xa1), amount: 300_000n },
      { recipient: A(0xa2), amount: 200_000n },
    ]);
    expect(s.providerCost).toBe(500_000n);
    expect(s.merchantNet).toBe(1_480_000n);
    expect(s.rows.reduce((a, r) => a + r.amount, 0n)).toBe(2_000_000n);
    expect(s.rows.find((r) => r.kind === 1)?.amount).toBe(20_000n);
  });

  it("subtracts prepaid spend and refuses unexplained prepaid", () => {
    const prepaid = { spent: 300_000n, refunded: 0n, reserved: 0n, paidTo: { [A(0xa1)]: 300_000n } };
    const s = deriveSettlement(terms, prepaid, [
      { recipient: A(0xa1), amount: 300_000n },
      { recipient: A(0xa2), amount: 200_000n },
    ]);
    expect(s.providerCost).toBe(500_000n);
    expect(s.rows.some((r) => r.recipient === A(0xa1))).toBe(false);
    expect(s.rows.reduce((a, r) => a + r.amount, 0n)).toBe(1_700_000n);
    expect(() => deriveSettlement(terms, prepaid, [{ recipient: A(0xa2), amount: 200_000n }])).toThrow(SettlementError);
  });

  it("rejects over-budget, non-allowlisted, merchant-as-provider and outstanding reservations", () => {
    expect(() => deriveSettlement(terms, fresh, [{ recipient: A(0xa1), amount: 600_000n }])).toThrow(/cap/);
    expect(() => deriveSettlement(terms, fresh, [{ recipient: A(0xbad), amount: 1n }])).toThrow(/allowlisted/);
    expect(() => deriveSettlement(terms, fresh, [{ recipient: A(0xe), amount: 1n }])).toThrow(/merchant/);
    expect(() => deriveSettlement(terms, { ...fresh, reserved: 1n }, [])).toThrow(/Reservations/);
    const tight = { ...terms, minMarginBps: 9_000n };
    expect(() => deriveSettlement(tight, fresh, [{ recipient: A(0xa1), amount: 300_000n }])).toThrow(/margin/);
  });
});

describe("canonical event verification", () => {
  const paid = { paymentId: H(1), merchant: A(0xe), amount: 5_000_000n, termsHash: H(9) };
  it("accepts only a fully matching business event", () => {
    const ev = { eventName: "Paid", args: { ...paid, payer: A(0xc) } };
    expect(verifyEvent(ev, { event: "Paid", ...paid }).ok).toBe(true);
    expect(verifyEvent(ev, { event: "Paid", ...paid, expectedPayer: A(0xc) }).ok).toBe(true);
    expect(verifyEvent({ ...ev, args: { ...ev.args, amount: 1n } }, { event: "Paid", ...paid }).ok).toBe(false);
    expect(verifyEvent({ ...ev, args: { ...ev.args, merchant: A(0xd) } }, { event: "Paid", ...paid }).ok).toBe(false);
    expect(verifyEvent({ ...ev, args: { ...ev.args, termsHash: H(8) } }, { event: "Paid", ...paid }).ok).toBe(false);
    expect(verifyEvent({ eventName: "Claimed", args: {} }, { event: "Paid", ...paid }).ok).toBe(false);
    const batch = { batchId: H(3), payer: A(0xc), total: 10n, rows: 2, rowsHash: H(4) };
    expect(verifyEvent({ eventName: "BatchExecuted", args: { ...batch, rows: 2n } }, { event: "BatchExecuted", ...batch }).ok).toBe(true);
    expect(verifyEvent({ eventName: "BatchExecuted", args: { ...batch, rows: 2n, rowsHash: H(5) } }, { event: "BatchExecuted", ...batch }).ok).toBe(false);
  });

  it("classifies receipts by status, chain, contract, reorg and confirmations", () => {
    const base = {
      receiptStatus: "success",
      receiptChainId: 44005,
      configuredChainId: 44005,
      logAddress: A(1),
      configuredContract: A(1),
      confirmations: 5n,
      requiredConfirmations: 5n,
      canonicalBlockHash: H(1),
      receiptBlockHash: H(1),
    };
    expect(verifyReceiptContext(base).state).toBe("final");
    expect(verifyReceiptContext({ ...base, confirmations: 1n }).state).toBe("pending");
    expect(verifyReceiptContext({ ...base, receiptStatus: "reverted" }).state).toBe("rejected");
    expect(verifyReceiptContext({ ...base, configuredChainId: 1 }).state).toBe("rejected");
    expect(verifyReceiptContext({ ...base, logAddress: A(2) }).state).toBe("rejected");
    expect(verifyReceiptContext({ ...base, canonicalBlockHash: H(2) }).state).toBe("rejected");
  });
});
