import {
  BPS,
  canonicalJson,
  feeRoundUp,
  paidNodes,
  sha256Hex,
  fallbackFor,
  type QuoteBody,
  type WorkflowGraph,
} from "@settlark/core";

export type PlanPolicy = {
  price: bigint;
  maxProviderCost: bigint;
  feeBps: bigint;
  minMarginBps: bigint;
  customerMax: bigint;
  now: number;
};

/** A quote whose signature and bindings were already verified (verifyQuote) plus registry metadata. */
export type CandidateQuote = QuoteBody & { availabilityBps: number; approved: boolean };

export type Selection = {
  nodeId: string;
  serviceType: string;
  outputSchema: string;
  primary: CandidateQuote;
  fallback: CandidateQuote | null;
};

export type Rejection = { nodeId: string; providerId: string; reason: string };

export type PlanOk = {
  ok: true;
  version: 1;
  selections: Selection[];
  rejected: Rejection[];
  economics: {
    gross: string;
    fee: string;
    maxProviderCost: string;
    providerCost: string; // primary path
    worstCaseProviderCost: string; // if every fallback were used
    merchantNet: string;
    marginBps: string;
    worstCaseMerchantNet: string;
    budgetHeadroom: string;
    refundableIfFailed: string;
  };
  caps: { account: `0x${string}`; cap: string }[];
  maxPerAction: string;
  expiresAt: number;
  planHash: `0x${string}`;
};

export type PlanFail = { ok: false; reason: string; selections: Selection[]; rejected: Rejection[] };
export type Plan = PlanOk | PlanFail;

function rank(a: CandidateQuote, b: CandidateQuote): number {
  const x = BigInt(a.amount);
  const y = BigInt(b.amount);
  if (x !== y) return x < y ? -1 : 1;
  if (a.latencyMs !== b.latencyMs) return a.latencyMs - b.latencyMs;
  if (a.availabilityBps !== b.availabilityBps) return b.availabilityBps - a.availabilityBps;
  return a.providerId < b.providerId ? -1 : a.providerId > b.providerId ? 1 : 0;
}

/**
 * Deterministic planner.
 *
 * Strategy (documented, not "global optimisation" of anything beyond what is stated):
 *  1. Per paid node, filter quotes: approved provider, matching service type and output schema, unexpired,
 *     amount <= node cost cap. Every rejection is recorded with a reason.
 *  2. Primary = best-ranked eligible quote per node (amount, latency, availability, id). Because the only coupling
 *     constraints (aggregate provider budget and margin) are monotone in the summed cost, choosing the cheapest
 *     quote per node minimises total provider cost exactly; no other combination can fit when this one does not.
 *  3. Fallback per node = best-ranked quote from a DIFFERENT provider whose inclusion keeps the worst case
 *     (sum of max(primary, fallback) over nodes) within the budget and margin. Nodes are processed in execution
 *     order; a node without a feasible fallback simply has none (stated in the plan), the plan stays valid.
 *  4. Economics use integer base units; fee rounds up; margin denominator is the gross price.
 * Model or provider text never changes any financial rule.
 */
export function planOrder(graph: WorkflowGraph, quotes: CandidateQuote[], policy: PlanPolicy): Plan {
  const rejected: Rejection[] = [];
  const selections: Selection[] = [];
  const fail = (reason: string): PlanFail => ({ ok: false, reason, selections, rejected });
  if (policy.price <= 0n) return fail("Price must be positive");
  if (policy.price > policy.customerMax) return fail("Price exceeds the customer's maximum charge");
  const fee = feeRoundUp(policy.price, policy.feeBps);
  if (policy.maxProviderCost + fee > policy.price) return fail("Provider budget plus fee exceeds the price");
  const minNet = policy.price - policy.maxProviderCost - fee;
  if (minNet * BPS < policy.price * policy.minMarginBps) return fail("Policy is infeasible: the provider budget leaves less than the minimum margin");

  const nodes = paidNodes(graph);
  if (nodes.length === 0) return fail("Workflow has no paid service nodes");
  const eligibleByNode = new Map<string, CandidateQuote[]>();
  for (const node of nodes) {
    const cap = BigInt(node.costCap!);
    const eligible: CandidateQuote[] = [];
    for (const q of quotes.filter((item) => item.nodeId === node.id)) {
      let reason: string | null = null;
      if (!q.approved) reason = "provider is not approved by the merchant";
      else if (q.serviceType !== node.serviceType) reason = "service type mismatch";
      else if (q.outputSchema !== node.outputSchema) reason = "output schema mismatch";
      else if (q.expiresAt <= policy.now) reason = "quote expired";
      else if (BigInt(q.amount) > cap) reason = `quote ${q.amount} exceeds node cost cap ${cap}`;
      else if (BigInt(q.amount) > policy.maxProviderCost) reason = "quote exceeds the whole provider budget";
      if (reason) rejected.push({ nodeId: node.id, providerId: q.providerId, reason });
      else eligible.push(q);
    }
    eligible.sort(rank);
    if (eligible.length === 0) return fail(`No eligible approved quote for node ${node.id} (${node.serviceType})`);
    eligibleByNode.set(node.id, eligible);
  }

  let primaryTotal = 0n;
  for (const node of nodes) primaryTotal += BigInt(eligibleByNode.get(node.id)![0]!.amount);
  if (primaryTotal > policy.maxProviderCost) {
    for (const node of nodes) {
      const best = eligibleByNode.get(node.id)![0]!;
      rejected.push({ nodeId: node.id, providerId: best.providerId, reason: "cheapest combination exceeds the aggregate provider budget" });
    }
    return fail(`Cheapest provider combination costs ${primaryTotal}, above the ${policy.maxProviderCost} provider budget`);
  }

  let worst = primaryTotal;
  for (const node of nodes) {
    const list = eligibleByNode.get(node.id)!;
    const primary = list[0]!;
    let fallback: CandidateQuote | null = null;
    if (fallbackFor(graph, node.id)) {
      for (const candidate of list.slice(1)) {
        if (candidate.providerId === primary.providerId) continue;
        const extra = BigInt(candidate.amount) > BigInt(primary.amount) ? BigInt(candidate.amount) - BigInt(primary.amount) : 0n;
        if (worst + extra > policy.maxProviderCost) {
          rejected.push({ nodeId: node.id, providerId: candidate.providerId, reason: "fallback would break the aggregate provider budget" });
          continue;
        }
        fallback = candidate;
        worst += extra;
        break;
      }
    }
    selections.push({ nodeId: node.id, serviceType: node.serviceType!, outputSchema: node.outputSchema!, primary, fallback });
  }

  const merchantNet = policy.price - primaryTotal - fee;
  const worstNet = policy.price - worst - fee;
  if (worstNet * BPS < policy.price * policy.minMarginBps) return fail("Worst-case fallback path fails the minimum margin");

  // Recipient caps: providers get the sum of the quotes they may be paid for (primary and fallback roles).
  const providerCaps = new Map<string, { account: `0x${string}`; cap: bigint }>();
  for (const s of selections) {
    for (const q of [s.primary, s.fallback]) {
      if (!q) continue;
      const key = q.recipient.toLowerCase();
      const entry = providerCaps.get(key) ?? { account: q.recipient as `0x${string}`, cap: 0n };
      entry.cap += BigInt(q.amount);
      providerCaps.set(key, entry);
    }
  }
  if (providerCaps.size > 6) return fail("Too many distinct provider recipients for one escrow order (max 6)");
  const caps = [...providerCaps.values()]
    .map((c) => ({ account: c.account, cap: (c.cap > policy.maxProviderCost ? policy.maxProviderCost : c.cap).toString() }))
    .sort((a, b) => (a.account.toLowerCase() < b.account.toLowerCase() ? -1 : 1));
  const maxPerAction = selections.reduce((m, s) => {
    const a = BigInt(s.primary.amount);
    const b = s.fallback ? BigInt(s.fallback.amount) : 0n;
    const x = a > b ? a : b;
    return x > m ? x : m;
  }, 0n);
  const expiresAt = Math.min(...selections.flatMap((s) => [s.primary.expiresAt, ...(s.fallback ? [s.fallback.expiresAt] : [])]));
  const economics = {
    gross: policy.price.toString(),
    fee: fee.toString(),
    maxProviderCost: policy.maxProviderCost.toString(),
    providerCost: primaryTotal.toString(),
    worstCaseProviderCost: worst.toString(),
    merchantNet: merchantNet.toString(),
    marginBps: ((merchantNet * BPS) / policy.price).toString(),
    worstCaseMerchantNet: worstNet.toString(),
    budgetHeadroom: (policy.maxProviderCost - primaryTotal).toString(),
    refundableIfFailed: policy.price.toString(),
  };
  const body = { version: 1 as const, selections, caps, economics, maxPerAction: maxPerAction.toString(), expiresAt };
  return { ok: true, ...body, rejected, planHash: sha256Hex(canonicalJson(body)) };
}

export type EscrowParties = {
  payer: `0x${string}`;
  merchant: `0x${string}`;
  agent: `0x${string}`;
  feeRecipient: `0x${string}`;
  expiry: bigint;
  policyVersion: bigint;
  workflowHash: `0x${string}`;
};

export type EscrowTermsDraft = {
  terms: {
    payer: `0x${string}`;
    merchant: `0x${string}`;
    agent: `0x${string}`;
    feeRecipient: `0x${string}`;
    grossPrice: bigint;
    maxProviderCost: bigint;
    platformFee: bigint;
    maxPerAction: bigint;
    minMarginBps: number;
    expiry: bigint;
    policyVersion: bigint;
    workflowHash: `0x${string}`;
  };
  caps: { account: `0x${string}`; cap: bigint }[];
};

/**
 * Turns an accepted plan into escrow terms and recipient caps that satisfy the escrow's _validate rules:
 * merchant cap = gross - fee, fee recipient cap = fee exactly (omitted when fee = 0), provider caps from the plan.
 * recipientsHash is computed by the chain package (hashRecipientCaps) to keep ABI encoding in one place.
 */
export function escrowTermsFromPlan(plan: PlanOk, parties: EscrowParties, minMarginBps: number): EscrowTermsDraft {
  const gross = BigInt(plan.economics.gross);
  const fee = BigInt(plan.economics.fee);
  const lower = (a: string) => a.toLowerCase();
  const reserved = new Set([lower(parties.payer), lower(parties.merchant), lower(parties.feeRecipient)]);
  if (reserved.size !== 3) throw new Error("payer, merchant and fee recipient must be distinct");
  const caps: { account: `0x${string}`; cap: bigint }[] = [];
  for (const c of plan.caps) {
    if (reserved.has(lower(c.account))) throw new Error("A provider payout address collides with the payer, merchant or fee recipient");
    caps.push({ account: c.account, cap: BigInt(c.cap) });
  }
  caps.push({ account: parties.merchant, cap: gross - fee });
  if (fee > 0n) caps.push({ account: parties.feeRecipient, cap: fee });
  if (caps.length > 8) throw new Error("Too many recipients for one order");
  return {
    terms: {
      payer: parties.payer,
      merchant: parties.merchant,
      agent: parties.agent,
      feeRecipient: parties.feeRecipient,
      grossPrice: gross,
      maxProviderCost: BigInt(plan.economics.maxProviderCost),
      platformFee: fee,
      maxPerAction: BigInt(plan.maxPerAction),
      minMarginBps,
      expiry: parties.expiry,
      policyVersion: parties.policyVersion,
      workflowHash: parties.workflowHash,
    },
    caps,
  };
}

export * from "./transport.js";
export * from "./quotes.js";
