/** Browser mirror of @settlark/core invoiceTotals (kept identical; test/totals.test.ts cross-checks both). */
import { parseTokenAmount } from "./money";

export type DraftLine = { description: string; quantity: string; amount: string };

export type DraftTotals = { subtotal: bigint; discount: bigint; taxable: bigint; tax: bigint; total: bigint };

export function safeAmount(value: string): bigint | null {
  if (!value.trim()) return null;
  try {
    return parseTokenAmount(value);
  } catch {
    return null;
  }
}

export function safeQuantity(value: string): bigint | null {
  if (!/^\d{1,7}$/.test(value.trim())) return null;
  const q = BigInt(value.trim());
  return q > 0n && q <= 1_000_000n ? q : null;
}

export function taxBpsOf(percent: string): bigint | null {
  if (!percent.trim()) return 0n;
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(percent.trim())) return null;
  return BigInt(Math.round(Number(percent) * 100));
}

export function draftTotals(lines: { quantity: bigint; unitPrice: bigint }[], discountIn: bigint, taxBps: bigint): DraftTotals {
  const subtotal = lines.reduce((sum, l) => sum + l.quantity * l.unitPrice, 0n);
  const discount = discountIn > subtotal ? subtotal : discountIn;
  const taxable = subtotal - discount;
  const tax = (taxable * taxBps + 5_000n) / 10_000n;
  return { subtotal, discount, taxable, tax, total: taxable + tax };
}
