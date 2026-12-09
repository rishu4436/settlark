import { canonicalJson, paidNodes, sha256Hex, verifyQuote, type WorkflowGraph } from "@settlark/core";
import type { CandidateQuote, EscrowTermsDraft, PlanOk, Rejection } from "./index.js";
import type { ProviderTransport } from "./transport.js";

export type RegistryProvider = {
  id: string;
  endpoint: string;
  payoutAddress: string;
  secret: string;
  serviceType: string;
  outputSchema: string;
  approved: boolean;
  active: boolean;
  availabilityBps: number;
};

/**
 * Requests a quote from every active registry provider that matches each paid node, and keeps only quotes whose
 * HMAC verifies and whose bindings (provider id, payout address, request, node, workflow, type, schema) match.
 */
export async function collectQuotes(input: {
  graph: WorkflowGraph;
  requestId: string;
  workflowHash: `0x${string}`;
  providers: RegistryProvider[];
  transport: ProviderTransport;
  now: number;
}): Promise<{ candidates: CandidateQuote[]; signatures: Record<string, string>; rejected: Rejection[] }> {
  const candidates: CandidateQuote[] = [];
  const signatures: Record<string, string> = {};
  const rejected: Rejection[] = [];
  const seen = new Set<string>();
  for (const node of paidNodes(input.graph)) {
    const matching = input.providers.filter((p) => p.active && p.serviceType === node.serviceType && p.outputSchema === node.outputSchema);
    for (const provider of matching) {
      let raw: unknown;
      try {
        raw = await input.transport.post(provider.endpoint, "/quote", { requestId: input.requestId, nodeId: node.id, workflowHash: input.workflowHash });
      } catch (error) {
        rejected.push({ nodeId: node.id, providerId: provider.id, reason: `quote request failed: ${error instanceof Error ? error.message : "error"}` });
        continue;
      }
      const check = verifyQuote(raw, {
        secret: provider.secret,
        providerId: provider.id,
        registeredRecipient: provider.payoutAddress,
        requestId: input.requestId,
        nodeId: node.id,
        workflowHash: input.workflowHash,
        serviceType: node.serviceType!,
        outputSchema: node.outputSchema!,
        now: input.now,
        seenNonce: (n) => seen.has(n),
      });
      if (!check.ok) {
        rejected.push({ nodeId: node.id, providerId: provider.id, reason: `quote rejected: ${check.reason}` });
        continue;
      }
      seen.add(check.quote.nonce);
      signatures[check.quote.nonce] = (raw as { signature: string }).signature;
      candidates.push({ ...check.quote, approved: provider.approved, availabilityBps: provider.availabilityBps });
    }
  }
  return { candidates, signatures, rejected };
}

export type StoredPlan = Omit<PlanOk, "rejected"> & {
  signatures: Record<string, string>;
  workflowHash: `0x${string}`;
  escrow: { terms: Record<string, string | number>; caps: { account: string; cap: string }[]; recipientsHash: `0x${string}` };
};

/** Commitment over the economic content of a plan (excludes signatures and rejection notes). */
export function planHashOf(plan: Pick<PlanOk, "version" | "selections" | "caps" | "economics" | "maxPerAction" | "expiresAt">): `0x${string}` {
  const { version, selections, caps, economics, maxPerAction, expiresAt } = plan;
  return sha256Hex(canonicalJson({ version, selections, caps, economics, maxPerAction, expiresAt }));
}

export function toStoredPlan(plan: PlanOk, signatures: Record<string, string>, workflowHash: `0x${string}`, draft: EscrowTermsDraft, recipientsHash: `0x${string}`): StoredPlan {
  const used = new Set(plan.selections.flatMap((s) => [s.primary.nonce, ...(s.fallback ? [s.fallback.nonce] : [])]));
  const terms: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(draft.terms)) terms[k] = typeof v === "bigint" ? v.toString() : v;
  terms.recipientsHash = recipientsHash;
  const { rejected: _rejected, ...rest } = plan;
  void _rejected;
  return {
    ...rest,
    signatures: Object.fromEntries(Object.entries(signatures).filter(([n]) => used.has(n))),
    workflowHash,
    escrow: { terms, caps: draft.caps.map((c) => ({ account: c.account, cap: c.cap.toString() })), recipientsHash },
  };
}
