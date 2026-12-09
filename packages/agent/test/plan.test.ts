import { describe, expect, it } from "vitest";
import { planWorkflow } from "../src/index.js";

describe("planWorkflow", () => {
  it("replaces an expensive primary with an approved fallback", () => {
    const plan = planWorkflow(
      {
        nodes: [
          { id: "in", type: "input", label: "Brief" },
          { id: "q", type: "quote", label: "Market", serviceType: "market", costCap: "2000000" },
          { id: "s", type: "settle", label: "Settle" },
          { id: "d", type: "deliver", label: "Deliver" },
        ],
        edges: [],
      },
      [
        {
          serviceType: "market",
          outputSchema: "series",
          costCap: 2_000_000n,
          quotes: [
            {
              providerId: "primary",
              recipient: "0x0000000000000000000000000000000000000001",
              serviceType: "market",
              amount: 1_500_000n,
              expiresAt: 100,
              latencyMs: 20,
              availabilityBps: 9000,
              outputSchema: "series",
              nonce: "a",
            },
            {
              providerId: "fallback",
              recipient: "0x0000000000000000000000000000000000000002",
              serviceType: "market",
              amount: 400_000n,
              expiresAt: 100,
              latencyMs: 40,
              availabilityBps: 8000,
              outputSchema: "series",
              nonce: "b",
            },
          ],
        },
      ],
      { price: 2_000_000n, maxProviderCost: 1_380_000n, fee: 20_000n, minMarginBps: 3_000n, customerMax: 2_000_000n, now: 10 },
    );
    expect(plan.ok).toBe(true);
    if (plan.ok) {
      expect(plan.selections[0]?.providerId).toBe("fallback");
      expect(plan.merchantNet).toBe(1_580_000n);
    }
  });
});
