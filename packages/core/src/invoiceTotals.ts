/** Invoice math in tUSD8 base units (6 decimals). Everything is bigint; no floats touch money. */
export type InvoiceLineInput = { quantity: bigint; unitPrice: bigint };

export type InvoiceTotals = {
  subtotal: bigint;
  discount: bigint;
  taxable: bigint;
  tax: bigint;
  total: bigint;
};

export const MAX_TAX_BPS = 5_000n; // 50%

/** Subtotal -> minus a fixed discount (capped at subtotal) -> plus tax (bps, rounded half up) on the discounted amount. */
export function invoiceTotals(lines: InvoiceLineInput[], opts: { discount?: bigint; taxBps?: bigint } = {}): InvoiceTotals {
  let subtotal = 0n;
  for (const line of lines) {
    if (line.quantity <= 0n) throw new Error("Quantity must be positive");
    if (line.unitPrice < 0n) throw new Error("Amount cannot be negative");
    subtotal += line.quantity * line.unitPrice;
  }
  const rawDiscount = opts.discount ?? 0n;
  if (rawDiscount < 0n) throw new Error("Discount cannot be negative");
  const discount = rawDiscount > subtotal ? subtotal : rawDiscount;
  const taxBps = opts.taxBps ?? 0n;
  if (taxBps < 0n || taxBps > MAX_TAX_BPS) throw new Error("Tax must be between 0% and 50%");
  const taxable = subtotal - discount;
  const tax = (taxable * taxBps + 5_000n) / 10_000n;
  return { subtotal, discount, taxable, tax, total: taxable + tax };
}

/**
 * What the payer will spend, shown upfront on the pay card: the invoice total in tUSD8 (SETTLARK charges no platform
 * fee on direct invoice payments) plus the network fee in tQDAY for the approve (only if allowance is short) and pay
 * transactions. The network fee is an ESTIMATE, never a guaranteed maximum: gas used and the gas price can change between
 * the quote and the block that includes the transaction. When the RPC can simulate the payer's call (eth_estimateGas),
 * that figure is used; otherwise measured typical gas is assumed. Both get a 20% headroom so the shown figure is
 * usually above the real fee, but the wallet's own confirmation screen is the final word.
 */
export type PayerFeeQuote = {
  amount: bigint; // tUSD8 base units the payer sends
  platformFee: bigint; // tUSD8 base units (0 for direct invoice payments)
  tokenTotal: bigint; // amount + platformFee, tUSD8
  gasUnits: bigint; // approve (if needed) + pay, buffered
  gasPriceWei: bigint;
  networkFeeWei: bigint; // tQDAY wei
  steps: number; // wallet signatures needed
  basis: "simulation" | "assumed"; // where gasUnits came from
};

export const GAS_APPROVE = 60_000n; // tUSD8 approve measured on Aevum: 55,568 gas
export const GAS_CHECKOUT_PAY = 150_000n; // forge gas report max for pay() was 142,885 (cold storage)
export const GAS_BUFFER_BPS = 12_000n; // +20%

export function payerFeeQuote(input: { amount: bigint; platformFee?: bigint; gasPriceWei: bigint; needsApproval: boolean; simulatedGas?: bigint | null }): PayerFeeQuote {
  if (input.amount <= 0n) throw new Error("Amount must be positive");
  if (input.gasPriceWei < 0n) throw new Error("Gas price cannot be negative");
  const platformFee = input.platformFee ?? 0n;
  const simulated = input.simulatedGas && input.simulatedGas > 0n ? input.simulatedGas : null;
  const rawGas = simulated ?? (input.needsApproval ? GAS_APPROVE : 0n) + GAS_CHECKOUT_PAY;
  const gasUnits = (rawGas * GAS_BUFFER_BPS + 9_999n) / 10_000n;
  return {
    amount: input.amount,
    platformFee,
    tokenTotal: input.amount + platformFee,
    gasUnits,
    gasPriceWei: input.gasPriceWei,
    networkFeeWei: gasUnits * input.gasPriceWei,
    steps: input.needsApproval ? 2 : 1,
    basis: simulated ? "simulation" : "assumed",
  };
}

/** Days from creation to due date; defaults to 30. */
export function defaultDueDate(from: Date, days = 30): Date {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
}

export type InvoiceDisplayStatus = "draft" | "sending" | "sent" | "pending" | "paid" | "overdue" | "cancelling" | "cancelled";

/**
 * Stored invoice states. An invoice is only "issued" (sent, visible to the payer) once its terms are verified on chain.
 *   draft       saved privately; awaiting the creator's wallet signature (Checkout.create)
 *   publishing  create tx submitted; waiting for the receipt and an on-chain read that matches the record
 *   issued      terms verified on chain; payable
 *   cancelling  Checkout.cancel tx submitted; still payable on chain until it is final
 *   cancelled   cancelled on chain (or a draft that never reached the chain)
 *   paid        canonical Paid event verified (terminal)
 */
export type InvoiceState = "draft" | "publishing" | "issued" | "cancelling" | "cancelled" | "paid";

export const INVOICE_TRANSITIONS: Readonly<Record<InvoiceState, readonly InvoiceState[]>> = {
  draft: ["publishing", "issued", "cancelled"],
  // Back to draft when the create tx reverted or was dropped; issued when the chain shows the terms.
  publishing: ["draft", "issued", "paid", "cancelled"],
  issued: ["cancelling", "cancelled", "paid"],
  // Back to issued when the cancel tx reverted or was dropped; paid if a payment landed first.
  cancelling: ["issued", "cancelled", "paid"],
  cancelled: [],
  paid: [],
};

export function invoiceTransitionAllowed(from: string, to: InvoiceState): boolean {
  if (from === to) return true;
  const next = INVOICE_TRANSITIONS[from as InvoiceState];
  return Boolean(next && next.includes(to));
}

export function invoiceDisplayStatus(status: string, dueAt: Date | string | null, now: number, opts: { paymentPending?: boolean } = {}): InvoiceDisplayStatus {
  if (status === "paid") return "paid";
  if (status === "cancelled") return "cancelled";
  if (status === "draft") return "draft";
  if (status === "publishing") return "sending";
  if (status === "cancelling") return "cancelling";
  if (opts.paymentPending) return "pending";
  const due = dueAt ? new Date(dueAt).getTime() : null;
  if (due !== null && Number.isFinite(due) && due < now) return "overdue";
  return "sent";
}
