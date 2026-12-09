import { getAddress, isAddress, isHex, type Address, type Hex } from "viem";
import { PermanentJobError } from "./errors.js";
import type { OrderRow } from "./orders.js";

export type SettlementRow = { recipient: Address; amount: bigint; kind: 0 | 1 | 2 };

export type SettlementPlan = {
  rows: SettlementRow[];
  refundAmount: bigint;
  deliveryHash: Hex;
};

const KINDS = { Provider: 0, Fee: 1, Merchant: 2, 0: 0, 1: 1, 2: 2 } as const;

function integer(value: unknown, label: string): bigint {
  if (typeof value === "bigint") {
    if (value < 0n) throw new PermanentJobError(`${label} is negative`);
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) throw new PermanentJobError(`${label} must be an integer`);
    return BigInt(value);
  }
  if (typeof value !== "string" || !/^\d+$/.test(value)) throw new PermanentJobError(`${label} must be a base-unit integer`);
  return BigInt(value);
}

function kindOf(value: unknown): 0 | 1 | 2 {
  if (value === "Provider" || value === "Fee" || value === "Merchant" || value === 0 || value === 1 || value === 2) {
    return KINDS[value];
  }
  throw new PermanentJobError("Settlement row kind must be Provider, Fee, or Merchant");
}

function addressOf(value: unknown): Address {
  if (typeof value !== "string" || !isAddress(value)) throw new PermanentJobError("Settlement recipient is not an address");
  const address = getAddress(value);
  if (address === "0x0000000000000000000000000000000000000000") throw new PermanentJobError("Settlement recipient is the zero address");
  return address;
}

function bytes32(value: unknown, label: string): Hex {
  if (typeof value !== "string" || !isHex(value) || value.length !== 66) throw new PermanentJobError(`${label} must be a bytes32 hex string`);
  return value as Hex;
}

export function settlementFromPlan(order: OrderRow): SettlementPlan {
  if (!order.plan || typeof order.plan !== "object" || Array.isArray(order.plan)) {
    throw new PermanentJobError("order has no stored plan");
  }
  const plan = order.plan as Record<string, unknown>;
  if (plan.ok === false) throw new PermanentJobError("stored plan is not ok");
  const rawRows = Array.isArray(plan.rows) ? plan.rows : null;
  if (!rawRows || rawRows.length === 0 || rawRows.length > 8) throw new PermanentJobError("stored plan is missing typed settlement rows");
  const rows: SettlementRow[] = rawRows.map((row) => {
    if (!row || typeof row !== "object") throw new PermanentJobError("settlement row is malformed");
    const record = row as Record<string, unknown>;
    return { recipient: addressOf(record.recipient), amount: integer(record.amount, "amount"), kind: kindOf(record.kind) };
  });
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.amount === 0n) throw new PermanentJobError("settlement amount is zero");
    const key = row.recipient.toLowerCase();
    if (seen.has(key)) throw new PermanentJobError("duplicate settlement recipient");
    seen.add(key);
  }
  const refundAmount = integer(plan.refundAmount ?? "0", "refundAmount");
  const deliveryHash = bytes32(plan.deliveryHash, "deliveryHash");
  if (deliveryHash === `0x${"0".repeat(64)}`) throw new PermanentJobError("delivery hash is empty");
  const gross = integer(order.gross, "gross");
  const fee = integer(order.fee, "fee");
  const maxProvider = integer(order.max_provider_cost, "maxProviderCost");
  let provider = 0n;
  let feeSum = 0n;
  let merchant = 0n;
  for (const row of rows) {
    if (row.kind === 0) provider += row.amount;
    else if (row.kind === 1) feeSum += row.amount;
    else merchant += row.amount;
  }
  if (feeSum !== fee) throw new PermanentJobError("Fee row does not match the order fee");
  if (provider > maxProvider) throw new PermanentJobError("Provider rows exceed the order cap");
  if (provider + feeSum + merchant + refundAmount !== gross) {
    throw new PermanentJobError("Settlement rows do not sum to the order gross");
  }
  const charged = provider + feeSum + merchant;
  const minMargin = BigInt(order.min_margin_bps);
  if (charged === 0n || merchant * 10_000n < charged * minMargin) {
    throw new PermanentJobError("Stored plan fails the escrow margin rule");
  }
  return { rows, refundAmount, deliveryHash };
}
