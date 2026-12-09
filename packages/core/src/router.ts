export type ProviderQuote = {
  providerId: string;
  recipient: `0x${string}`;
  serviceType: string;
  amount: bigint;
  expiresAt: number;
  latencyMs: number;
  availabilityBps: number;
  outputSchema: string;
  nonce: string;
};

export type RoutePolicy = {
  serviceType: string;
  outputSchema: string;
  costCap: bigint;
  now: number;
  spentAlready: bigint;
  maxProviderCost: bigint;
};

export type RouteDecision = {
  chosen: ProviderQuote | null;
  rejected: { providerId: string; reason: string }[];
  projectedSpend: bigint;
};

/**
 * Deterministic rank among pre-approved quotes only.
 * Order: eligible schema and type, unexpired, under caps, then amount, latency, availability, id.
 */
export function routeQuote(quotes: ProviderQuote[], policy: RoutePolicy): RouteDecision {
  const rejected: RouteDecision["rejected"] = [];
  const eligible: ProviderQuote[] = [];
  for (const quote of quotes) {
    if (quote.serviceType !== policy.serviceType) {
      rejected.push({ providerId: quote.providerId, reason: "service type" });
      continue;
    }
    if (quote.outputSchema !== policy.outputSchema) {
      rejected.push({ providerId: quote.providerId, reason: "output schema" });
      continue;
    }
    if (quote.expiresAt <= policy.now) {
      rejected.push({ providerId: quote.providerId, reason: "expired" });
      continue;
    }
    if (quote.amount > policy.costCap) {
      rejected.push({ providerId: quote.providerId, reason: "node cost cap" });
      continue;
    }
    if (policy.spentAlready + quote.amount > policy.maxProviderCost) {
      rejected.push({ providerId: quote.providerId, reason: "aggregate provider cap" });
      continue;
    }
    eligible.push(quote);
  }
  eligible.sort((a, b) => {
    if (a.amount !== b.amount) return a.amount < b.amount ? -1 : 1;
    if (a.latencyMs !== b.latencyMs) return a.latencyMs - b.latencyMs;
    if (a.availabilityBps !== b.availabilityBps) return b.availabilityBps - a.availabilityBps;
    return a.providerId < b.providerId ? -1 : a.providerId > b.providerId ? 1 : 0;
  });
  const chosen = eligible[0] ?? null;
  return {
    chosen,
    rejected,
    projectedSpend: policy.spentAlready + (chosen?.amount ?? 0n),
  };
}
