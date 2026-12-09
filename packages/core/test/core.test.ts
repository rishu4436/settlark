import { describe, expect, it } from "vitest";
import {
  decideAward,
  evaluateAttribution,
  evaluateFixedPrice,
  formatTokenAmount,
  illustrativeCommission,
  levelFor,
  parsePayrollCsv,
  parseTokenAmount,
  quoteVariablePrice,
  retainedMerchant,
  reviewDecision,
  routeQuote,
  assertTransition,
  verifyWebhook,
  signWebhook,
  assertWorkflowGraph,
  inspectUrl,
  hasRole,
} from "../src/index.js";

const USDC = 1_000_000n;

describe("money", () => {
  it("formats and parses 6-decimal amounts", () => {
    expect(parseTokenAmount("2")).toBe(2n * USDC);
    expect(parseTokenAmount("0.4")).toBe(400_000n);
    expect(formatTokenAmount(2_000_000n)).toBe("2");
    expect(formatTokenAmount(780_000n)).toBe("0.78");
  });

  it("accepts the published 2 tUSD8 settlement example", () => {
    const result = evaluateFixedPrice({
      price: 2_000_000n,
      providerCost: 1_200_000n,
      fee: 20_000n,
      minMarginBps: 3_000n,
      customerMax: 2_000_000n,
    });
    expect(result.ok).toBe(true);
    expect(result.net).toBe(780_000n);
    expect(result.marginBps).toBe(3_900n);
  });

  it("rejects an over-budget provider mix", () => {
    const result = evaluateFixedPrice({
      price: 2_000_000n,
      providerCost: 1_400_000n,
      fee: 20_000n,
      minMarginBps: 3_000n,
      customerMax: 2_000_000n,
    });
    expect(result.ok).toBe(false);
  });

  it("quotes a variable price that still clears margin after rounding", () => {
    const price = quoteVariablePrice(1_200_000n, 3_000n, 100n);
    const result = evaluateFixedPrice({
      price,
      providerCost: 1_200_000n,
      fee: (price * 100n + 9_999n) / 10_000n,
      minMarginBps: 3_000n,
      customerMax: price,
    });
    expect(result.ok).toBe(true);
  });
});

describe("order state", () => {
  it("refuses to mark settled from application code", () => {
    expect(() => assertTransition("SETTLEMENT_SUBMITTED", "SETTLED", "app")).toThrow(/chain/);
    expect(() => assertTransition("SETTLEMENT_SUBMITTED", "SETTLED", "chain")).not.toThrow();
  });
});

describe("workflow and router", () => {
  const graph = {
    nodes: [
      { id: "in", type: "input" as const, label: "Brief" },
      { id: "q", type: "quote" as const, label: "Quote data", serviceType: "market" },
      { id: "e", type: "execute" as const, label: "Run", serviceType: "market", outputSchema: "stats.v1", costCap: "1000000" },
      { id: "s", type: "settle" as const, label: "Settle" },
      { id: "d", type: "deliver" as const, label: "Deliver" },
    ],
    edges: [
      { from: "in", to: "q", when: "success" as const },
      { from: "q", to: "e", when: "success" as const },
      { from: "e", to: "d", when: "success" as const },
      { from: "d", to: "s", when: "success" as const },
    ],
  };

  it("accepts an acyclic workflow and rejects cycles and urls", () => {
    expect(() => assertWorkflowGraph(graph)).not.toThrow();
    expect(() =>
      assertWorkflowGraph({
        ...graph,
        edges: [...graph.edges, { from: "d", to: "q", when: "success" }],
      }),
    ).toThrow(/cycle/i);
    expect(() =>
      assertWorkflowGraph({
        ...graph,
        nodes: graph.nodes.map((node) =>
          node.id === "e" ? { ...node, label: "https://evil.example" } : node,
        ),
      }),
    ).toThrow(/URL/);
  });

  it("picks the cheaper approved provider and skips one that breaks the cap", () => {
    const decision = routeQuote(
      [
        {
          providerId: "primary",
          recipient: "0x0000000000000000000000000000000000000001",
          serviceType: "market",
          amount: 1_500_000n,
          expiresAt: 100,
          latencyMs: 10,
          availabilityBps: 9_000,
          outputSchema: "series",
          nonce: "1",
        },
        {
          providerId: "fallback",
          recipient: "0x0000000000000000000000000000000000000002",
          serviceType: "market",
          amount: 400_000n,
          expiresAt: 100,
          latencyMs: 30,
          availabilityBps: 8_000,
          outputSchema: "series",
          nonce: "2",
        },
      ],
      {
        serviceType: "market",
        outputSchema: "series",
        costCap: 2_000_000n,
        now: 50,
        spentAlready: 0n,
        maxProviderCost: 1_380_000n,
      },
    );
    expect(decision.chosen?.providerId).toBe("fallback");
    expect(decision.rejected.map((row) => row.providerId)).toContain("primary");
  });
});

describe("rewards and referrals", () => {
  it("blocks a second payment mission on the same event and assigns levels", () => {
    const first = decideAward({
      mission: "first_received_payment",
      userId: "u1",
      eventKey: "tx:1",
      seasonId: "genesis",
      alreadyAwardedMissions: [],
      awardsForMission: 0,
      eventAlreadyUsedForPayment: false,
    });
    expect(first.ok).toBe(true);
    const second = decideAward({
      mission: "first_checkout_sale",
      userId: "u1",
      eventKey: "tx:1",
      seasonId: "genesis",
      alreadyAwardedMissions: [],
      awardsForMission: 0,
      eventAlreadyUsedForPayment: true,
    });
    expect(second.ok).toBe(false);
    expect(levelFor(2_500n).name).toBe("Pioneer");
  });

  it("rejects self-referral and expired attribution", () => {
    expect(
      evaluateAttribution({
        inviteeUserId: "a",
        inviterUserId: "a",
        inviteeWallets: [],
        inviterWallets: [],
        capturedAt: 0,
        now: 1,
      }).ok,
    ).toBe(false);
    expect(
      retainedMerchant({
        registeredAt: 0,
        now: 31 * 24 * 60 * 60 * 1000,
        activeDays: ["2026-12-01", "2026-12-08"],
      }),
    ).toBe(true);
  });
});

describe("security helpers", () => {
  it("verifies webhook signatures and rejects private destinations", () => {
    const body = "{\"ok\":true}";
    const signature = signWebhook("secret", 1_000, body);
    expect(verifyWebhook({ secret: "secret", timestampSec: 1_000, rawBody: body, signature, nowSec: 1_100 })).toBe(
      true,
    );
    expect(verifyWebhook({ secret: "secret", timestampSec: 1_000, rawBody: body, signature, nowSec: 2_000 })).toBe(
      false,
    );
    expect(inspectUrl("https://merchant.example/hook", false).ok).toBe(true);
    expect(inspectUrl("http://127.0.0.1/hook", false).ok).toBe(false);
    expect(inspectUrl("https://169.254.169.254/", false).ok).toBe(false);
  });

  it("parses payroll csv strictly and ranks roles", () => {
    const rows = parsePayrollCsv(
      "recipient,amount\n0x0000000000000000000000000000000000000001,1000\n0x0000000000000000000000000000000000000002,2000",
    );
    expect(rows).toHaveLength(2);
    expect(() => parsePayrollCsv("0x0000000000000000000000000000000000000001,1.5")).toThrow();
    expect(hasRole("viewer", "finance")).toBe(false);
    expect(hasRole("owner", "finance")).toBe(true);
  });

  it("holds suspicious reward signals", () => {
    expect(reviewDecision({
      sameOwnerPayment: true,
      repeatedCounterpartyCount: 0,
      referralsLastDay: 0,
      accountsFromNetworkLastHour: 0,
      loopDetected: false,
    }).hold).toBe(true);
  });

  it("computes illustrative partner commission without treating it as cash", () => {
    expect(illustrativeCommission(20_000n, 0)).toBe(5_000n);
    expect(illustrativeCommission(20_000n, 5)).toBe(2_000n);
  });
});
