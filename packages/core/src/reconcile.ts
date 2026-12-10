/**
 * Canonical business-context verification for decoded chain events. Web confirmation, the worker indexer,
 * rewards and webhooks all call this one function. A valid-but-unrelated event is rejected: every expected field
 * must match. Caller-supplied JSON is never trusted; `actual` must come from a decoded, canonical receipt log.
 */
export type Hex32 = `0x${string}`;

type Addr = string;

export type Expectation =
  | { event: "Paid"; paymentId: Hex32; merchant: Addr; amount: bigint; termsHash: Hex32; expectedPayer?: Addr | null }
  | {
      event: "OrderFunded";
      orderId: Hex32;
      payer: Addr;
      merchant: Addr;
      agent: Addr;
      grossPrice: bigint;
      maxProviderCost: bigint;
      platformFee: bigint;
      minMarginBps: number;
      expiry: bigint;
      policyVersion: bigint;
      workflowHash: Hex32;
    }
  | {
      event: "OrderSettled";
      orderId: Hex32;
      maxProviderCost: bigint;
      platformFee: bigint;
      expectedDeliveryHash?: Hex32 | null;
      expectedMerchantNet?: bigint | null;
      expectedRefund?: bigint | null;
    }
  | { event: "OrderRefunded"; orderId: Hex32; payer: Addr }
  | { event: "BatchExecuted"; batchId: Hex32; payer: Addr; total: bigint; rows: number; rowsHash: Hex32 }
  | { event: "ClaimCreated"; claimId: Hex32; funder: Addr; recipient: Addr; amount: bigint; secretHash: Hex32 }
  | { event: "Claimed"; claimId: Hex32; recipient: Addr; amount: bigint }
  | { event: "ClaimRefunded"; claimId: Hex32; funder: Addr; amount: bigint }
  | { event: "Opened"; subId: Hex32; payer: Addr; merchant: Addr; executor: Addr; amountPerPeriod: bigint; aggregateCap: bigint }
  | { event: "Charged"; subId: Hex32; amount: bigint };

export type DecodedEvent = { eventName: string; args: Record<string, unknown> };

export type VerifyResult = { ok: true } | { ok: false; mismatches: string[] };

const lower = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : v);

function eqAddr(a: unknown, b: unknown): boolean {
  return typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
}

/** Decoded args may arrive as bigint (viem) or as decimal strings (stored JSON). Anything else is rejected. */
export function toBig(a: unknown): bigint | null {
  if (typeof a === "bigint") return a;
  if (typeof a === "number" && Number.isSafeInteger(a) && a >= 0) return BigInt(a);
  if (typeof a === "string" && /^\d{1,78}$/.test(a)) return BigInt(a);
  return null;
}

function eqBig(a: unknown, b: bigint): boolean {
  const v = toBig(a);
  return v !== null && v === b;
}

export function verifyEvent(actual: DecodedEvent, expected: Expectation): VerifyResult {
  const m: string[] = [];
  const a = actual.args;
  if (actual.eventName !== expected.event) return { ok: false, mismatches: [`event ${actual.eventName} != ${expected.event}`] };
  const addr = (field: string, want: Addr) => {
    if (!eqAddr(a[field], want)) m.push(`${field} ${String(lower(a[field]))} != ${want.toLowerCase()}`);
  };
  const big = (field: string, want: bigint) => {
    if (!eqBig(a[field], want)) m.push(`${field} ${String(a[field])} != ${want}`);
  };
  const id = (field: string, want: string) => {
    if (!eqAddr(a[field], want)) m.push(`${field} mismatch`);
  };
  switch (expected.event) {
    case "Paid":
      id("paymentId", expected.paymentId);
      addr("merchant", expected.merchant);
      big("amount", expected.amount);
      id("termsHash", expected.termsHash);
      if (expected.expectedPayer) addr("payer", expected.expectedPayer);
      break;
    case "OrderFunded":
      id("orderId", expected.orderId);
      addr("payer", expected.payer);
      addr("merchant", expected.merchant);
      addr("agent", expected.agent);
      big("grossPrice", expected.grossPrice);
      big("maxProviderCost", expected.maxProviderCost);
      big("platformFee", expected.platformFee);
      big("minMarginBps", BigInt(expected.minMarginBps));
      big("expiry", expected.expiry);
      big("policyVersion", expected.policyVersion);
      id("workflowHash", expected.workflowHash);
      break;
    case "OrderSettled": {
      id("orderId", expected.orderId);
      const cost = toBig(a.providerCost);
      if (cost === null || cost > expected.maxProviderCost) m.push("providerCost above funded budget");
      big("fee", expected.platformFee);
      if (expected.expectedDeliveryHash) id("deliveryHash", expected.expectedDeliveryHash);
      if (expected.expectedMerchantNet != null) big("merchantNet", expected.expectedMerchantNet);
      if (expected.expectedRefund != null) big("refundAmount", expected.expectedRefund);
      break;
    }
    case "OrderRefunded":
      id("orderId", expected.orderId);
      addr("payer", expected.payer);
      break;
    case "BatchExecuted":
      id("batchId", expected.batchId);
      addr("payer", expected.payer);
      big("total", expected.total);
      big("rows", BigInt(expected.rows));
      id("rowsHash", expected.rowsHash);
      break;
    case "ClaimCreated":
      id("claimId", expected.claimId);
      addr("funder", expected.funder);
      addr("recipient", expected.recipient);
      big("amount", expected.amount);
      id("secretHash", expected.secretHash);
      break;
    case "Claimed":
      id("claimId", expected.claimId);
      addr("recipient", expected.recipient);
      big("amount", expected.amount);
      break;
    case "ClaimRefunded":
      id("claimId", expected.claimId);
      addr("funder", expected.funder);
      big("amount", expected.amount);
      break;
    case "Opened":
      id("subId", expected.subId);
      addr("payer", expected.payer);
      addr("merchant", expected.merchant);
      addr("executor", expected.executor);
      big("amountPerPeriod", expected.amountPerPeriod);
      big("aggregateCap", expected.aggregateCap);
      break;
    case "Charged":
      id("subId", expected.subId);
      big("amount", expected.amount);
      break;
  }
  return m.length ? { ok: false, mismatches: m } : { ok: true };
}

/** Receipt-level checks shared by every confirmer. */
export function verifyReceiptContext(input: {
  receiptStatus: string;
  receiptChainId: number;
  configuredChainId: number;
  logAddress: string;
  configuredContract: string;
  confirmations: bigint;
  requiredConfirmations: bigint;
  canonicalBlockHash: string | null;
  receiptBlockHash: string;
}): { state: "final" | "pending" | "rejected"; reason?: string } {
  if (input.receiptStatus !== "success") return { state: "rejected", reason: "transaction reverted" };
  if (input.receiptChainId !== input.configuredChainId) return { state: "rejected", reason: "wrong chain" };
  if (input.logAddress.toLowerCase() !== input.configuredContract.toLowerCase()) return { state: "rejected", reason: "wrong contract" };
  if (input.canonicalBlockHash == null) return { state: "pending", reason: "block not found on canonical chain" };
  if (input.canonicalBlockHash.toLowerCase() !== input.receiptBlockHash.toLowerCase()) return { state: "rejected", reason: "receipt block is not canonical (reorg)" };
  if (input.confirmations < input.requiredConfirmations) return { state: "pending", reason: "awaiting confirmations" };
  return { state: "final" };
}
