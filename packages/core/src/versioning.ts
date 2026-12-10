import { canonicalJson, sha256Hex } from "./attestation";
import type { WorkflowGraph } from "./workflow";

/** Content hash of an immutable workflow version: graph + economics. Used as the on-chain workflowHash. */
export function workflowContentHash(input: {
  graph: WorkflowGraph;
  price: string;
  maxProviderCost: string;
  feeBps: number;
  minMarginBps: number;
}): `0x${string}` {
  return sha256Hex(
    canonicalJson({
      v: 1,
      graph: input.graph,
      price: input.price,
      maxProviderCost: input.maxProviderCost,
      feeBps: input.feeBps,
      minMarginBps: input.minMarginBps,
    }),
  );
}
