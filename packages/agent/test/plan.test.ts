import { describe, expect, it } from "vitest";
import { RESEARCH_REPORT_TEMPLATE, type QuoteBody } from "@settlark/core";
import { planOrder, type CandidateQuote, type PlanPolicy } from "../src/index.js";

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
let nonce = 0;
function q(nodeId: string, providerId: string, amount: number, extra: Partial<CandidateQuote> = {}): CandidateQuote {
  const node = RESEARCH_REPORT_TEMPLATE.nodes.find((n) => n.id === nodeId)!;
  const body: QuoteBody = {
    v: 1,
    providerId,
    recipient: A(0xa0 + providerId.length + amount / 1000),
    serviceType: node.serviceType!,
    outputSchema: node.outputSchema!,
    requestId: "ord_1",
    nodeId,
    workflowHash: `0x${"7".repeat(64)}`,
    amount: String(amount),
    expiresAt: 5_000,
    nonce: (nonce++).toString(16).padStart(32, "0"),
    latencyMs: 50,
  };
  return { ...body, availabilityBps: 9_900, approved: true, ...extra };
}

const policy: PlanPolicy = { price: 2_000_000n, maxProviderCost: 1_200_000n, feeBps: 100n, minMarginBps: 2_000n, customerMax: 2_000_000n, now: 1_000 };

describe("planOrder", () => {
  it("plans every paid node, picks the cheapest primary and a budget-safe fallback", () => {
    const plan = planOrder(
      RESEARCH_REPORT_TEMPLATE,
      [q("market", "fx-a", 300_000), q("market", "fx-b", 350_000), q("analytics", "stats", 200_000), q("report", "report", 250_000)],
      policy,
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.selections.map((s) => s.nodeId)).toEqual(["market", "analytics", "report"]);
    expect(plan.selections[0]!.primary.providerId).toBe("fx-a");
    expect(plan.selections[0]!.fallback?.providerId).toBe("fx-b");
    expect(plan.economics.providerCost).toBe("750000");
    expect(plan.economics.worstCaseProviderCost).toBe("800000");
    expect(plan.economics.fee).toBe("20000");
    expect(plan.economics.merchantNet).toBe("1230000");
    expect(plan.maxPerAction).toBe("350000");
    expect(plan.planHash).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("regression: two nodes sharing a service type are both planned (no dedupe)", () => {
    const g = structuredClone(RESEARCH_REPORT_TEMPLATE);
    g.nodes = g.nodes.map((n) => (n.id === "report" ? { ...n, serviceType: "statistics", outputSchema: "stats.v1" } : n));
    const plan = planOrder(g, [q("market", "fx", 300_000), { ...q("analytics", "stats", 200_000) }, { ...q("analytics", "stats", 200_000), nodeId: "report" }], policy);
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(plan.selections).toHaveLength(3);
  });

  it("regression: rejects a plan whose cheapest combination exceeds the aggregate budget", () => {
    const plan = planOrder(
      RESEARCH_REPORT_TEMPLATE,
      [q("market", "fx", 500_000), q("analytics", "stats", 400_000), q("report", "report", 400_000)],
      policy,
    );
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.reason).toMatch(/provider budget/);
  });

  it("drops a fallback that would break the budget but keeps the plan", () => {
    const plan = planOrder(
      RESEARCH_REPORT_TEMPLATE,
      [q("market", "fx-a", 400_000), q("market", "fx-b", 500_000), q("analytics", "stats", 400_000), q("report", "report", 350_000)],
      policy,
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.selections[0]!.fallback).toBeNull();
    expect(plan.rejected.some((r) => r.providerId === "fx-b" && /budget/.test(r.reason))).toBe(true);
  });

  it("rejects unapproved, expired, mismatched and over-cap quotes with reasons", () => {
    const plan = planOrder(
      RESEARCH_REPORT_TEMPLATE,
      [
        q("market", "unapproved", 100_000, { approved: false }),
        q("market", "old", 100_000, { expiresAt: 10 }),
        q("market", "wrong", 100_000, { outputSchema: "stats.v1" }),
        q("market", "pricey", 600_000),
        q("analytics", "stats", 200_000),
        q("report", "report", 250_000),
      ],
      policy,
    );
    expect(plan.ok).toBe(false);
    expect(plan.rejected.map((r) => r.providerId).sort()).toEqual(["old", "pricey", "unapproved", "wrong"]);
  });

  it("rejects infeasible policies before looking at quotes", () => {
    expect(planOrder(RESEARCH_REPORT_TEMPLATE, [], { ...policy, maxProviderCost: 1_990_000n }).ok).toBe(false);
    expect(planOrder(RESEARCH_REPORT_TEMPLATE, [], { ...policy, price: 3_000_000n }).ok).toBe(false);
    expect(planOrder(RESEARCH_REPORT_TEMPLATE, [], { ...policy, minMarginBps: 5_000n }).ok).toBe(false);
  });

  it("is deterministic", () => {
    const quotes = [q("market", "fx-a", 300_000), q("analytics", "stats", 200_000), q("report", "report", 250_000)];
    const a = planOrder(RESEARCH_REPORT_TEMPLATE, quotes, policy);
    const b = planOrder(RESEARCH_REPORT_TEMPLATE, [...quotes].reverse(), policy);
    expect(a.ok && b.ok && a.planHash === b.planHash).toBe(true);
  });
});
