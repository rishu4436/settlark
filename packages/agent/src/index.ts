import {
  evaluateFixedPrice,
  routeQuote,
  type ProviderQuote,
  type WorkflowGraph,
} from "@settlark/core";

export type PlanPolicy = {
  price: bigint;
  maxProviderCost: bigint;
  fee: bigint;
  minMarginBps: bigint;
  customerMax: bigint;
  now: number;
};

export type ServiceQuotes = {
  serviceType: string;
  outputSchema: string;
  costCap: bigint;
  quotes: ProviderQuote[];
};

export type Plan =
  | {
      ok: true;
      selections: { serviceType: string; providerId: string; recipient: `0x${string}`; amount: bigint; reason: string }[];
      providerCost: bigint;
      merchantNet: bigint;
      marginBps: bigint;
      rejected: { providerId: string; reason: string }[];
    }
  | {
      ok: false;
      reason: string;
      selections: { serviceType: string; providerId: string; recipient: `0x${string}`; amount: bigint; reason: string }[];
      rejected: { providerId: string; reason: string }[];
      providerCost: bigint;
    };

/**
 * Deterministic planner. It never treats model text or provider output as authority.
 * A quote that breaks the remaining provider cap is skipped in favour of the next approved quote.
 */
export function planWorkflow(graph: WorkflowGraph, services: ServiceQuotes[], policy: PlanPolicy): Plan {
  const needed = graph.nodes.filter((node) => node.type === "execute" || node.type === "quote");
  const selections: Extract<Plan, { ok: true }>["selections"] = [];
  const rejected: Plan["rejected"] = [];
  let spent = 0n;
  const seen = new Set<string>();

  for (const node of needed) {
    if (!node.serviceType || seen.has(node.serviceType)) continue;
    seen.add(node.serviceType);
    const bucket = services.find((service) => service.serviceType === node.serviceType);
    if (!bucket) {
      return {
        ok: false,
        reason: `No approved quotes for ${node.serviceType}`,
        selections,
        rejected,
        providerCost: spent,
      };
    }
    const decision = routeQuote(bucket.quotes, {
      serviceType: node.serviceType,
      outputSchema: bucket.outputSchema,
      costCap: node.costCap ? BigInt(node.costCap) : bucket.costCap,
      now: policy.now,
      spentAlready: spent,
      maxProviderCost: policy.maxProviderCost,
    });
    rejected.push(...decision.rejected);
    if (!decision.chosen) {
      return {
        ok: false,
        reason: `No eligible provider for ${node.serviceType}`,
        selections,
        rejected,
        providerCost: spent,
      };
    }
    spent += decision.chosen.amount;
    const skipped = decision.rejected.filter((row) => row.reason === "aggregate provider cap").map((row) => row.providerId);
    selections.push({
      serviceType: node.serviceType,
      providerId: decision.chosen.providerId,
      recipient: decision.chosen.recipient,
      amount: decision.chosen.amount,
      reason: skipped.length
        ? `Selected after ${skipped.join(", ")} exceeded the provider cap`
        : "Lowest eligible approved quote",
    });
  }

  const margin = evaluateFixedPrice({
    price: policy.price,
    providerCost: spent,
    fee: policy.fee,
    minMarginBps: policy.minMarginBps,
    customerMax: policy.customerMax,
  });
  if (!margin.ok) {
    return { ok: false, reason: "Margin or fee rule failed", selections, rejected, providerCost: spent };
  }
  return {
    ok: true,
    selections,
    providerCost: spent,
    merchantNet: margin.net,
    marginBps: margin.marginBps,
    rejected,
  };
}
