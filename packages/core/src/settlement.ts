import { BPS, MoneyError } from "./money";

export type FundedTerms = {
  gross: bigint;
  maxProviderCost: bigint;
  fee: bigint;
  minMarginBps: bigint;
  merchant: `0x${string}`;
  feeRecipient: `0x${string}`;
  payer: `0x${string}`;
  caps: { account: `0x${string}`; cap: bigint }[];
};

export type OnchainState = {
  spent: bigint; // irreversible prepaid spend already transferred
  refunded: bigint;
  reserved: bigint;
  paidTo: Record<string, bigint>; // lowercase address -> amount already paid (prepaid)
};

export type VerifiedCharge = { recipient: `0x${string}`; amount: bigint };

export type SettlementRow = { recipient: `0x${string}`; amount: bigint; kind: 0 | 1 | 2 };

export type SettlementPlan = {
  rows: SettlementRow[];
  refundAmount: bigint;
  providerCost: bigint;
  merchantNet: bigint;
  charged: bigint;
  marginBps: bigint;
};

export class SettlementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettlementError";
  }
}

/**
 * Derive settlement rows from VERIFIED provider charges and the FUNDED on-chain terms/state.
 * - Prepaid spend is subtracted per recipient (it was already transferred) and counted in provider cost.
 * - Remainder after providers and fee goes to the merchant (refund 0) unless `refundPolicy` sets a refund.
 * - Mirrors every check the escrow performs so a failing plan never reaches a signer.
 */
export function deriveSettlement(
  terms: FundedTerms,
  state: OnchainState,
  charges: VerifiedCharge[],
  refundPolicy: { refund: bigint } = { refund: 0n },
): SettlementPlan {
  if (state.reserved !== 0n) throw new SettlementError("Reservations are outstanding; release them first");
  const capOf = new Map(terms.caps.map((c) => [c.account.toLowerCase(), c.cap]));
  const byRecipient = new Map<string, bigint>();
  for (const charge of charges) {
    if (charge.amount <= 0n) throw new SettlementError("Charges must be positive");
    const key = charge.recipient.toLowerCase();
    if ([terms.merchant, terms.feeRecipient, terms.payer].some((a) => a.toLowerCase() === key)) {
      throw new SettlementError("A provider charge cannot pay the merchant, fee recipient or payer");
    }
    byRecipient.set(key, (byRecipient.get(key) ?? 0n) + charge.amount);
  }
  const prepaidTotal = Object.values(state.paidTo).reduce((a, b) => a + b, 0n);
  if (prepaidTotal !== state.spent) throw new SettlementError("Prepaid ledger does not match on-chain spent");

  const rows: SettlementRow[] = [];
  let providerRows = 0n;
  for (const [key, total] of [...byRecipient.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const prepaid = state.paidTo[key] ?? 0n;
    if (prepaid > total) throw new SettlementError(`Prepaid ${prepaid} exceeds verified charge for ${key}`);
    const due = total - prepaid;
    const cap = capOf.get(key);
    if (cap === undefined) throw new SettlementError(`${key} is not an allowlisted recipient`);
    if (total > cap) throw new SettlementError(`${key} exceeds its recipient cap`);
    if (due > 0n) {
      const original = charges.find((c) => c.recipient.toLowerCase() === key)!.recipient;
      rows.push({ recipient: original, amount: due, kind: 0 });
      providerRows += due;
    }
  }
  // prepaid to recipients that have no verified charge would be unexplained spend
  for (const [key, amount] of Object.entries(state.paidTo)) {
    if (amount > 0n && !byRecipient.has(key.toLowerCase())) throw new SettlementError(`Prepaid ${key} has no verified delivery`);
  }
  const providerCost = state.spent + providerRows;
  if (providerCost > terms.maxProviderCost) throw new SettlementError("Verified provider cost exceeds the funded provider budget");
  const remaining = terms.gross - state.spent - state.refunded;
  const refund = refundPolicy.refund;
  if (refund < 0n) throw new MoneyError("Negative refund");
  if (providerRows + terms.fee + refund > remaining) throw new SettlementError("Not enough funds remain for fee and refund");
  const merchantNet = remaining - providerRows - terms.fee - refund;
  if (terms.fee > 0n) rows.push({ recipient: terms.feeRecipient, amount: terms.fee, kind: 1 });
  if (merchantNet > 0n) rows.push({ recipient: terms.merchant, amount: merchantNet, kind: 2 });
  const merchantCap = capOf.get(terms.merchant.toLowerCase()) ?? 0n;
  if (merchantNet > merchantCap) throw new SettlementError("Merchant row exceeds its cap");
  const charged = providerCost + terms.fee + merchantNet;
  if (charged === 0n || merchantNet * BPS < charged * terms.minMarginBps) throw new SettlementError("Settlement fails the minimum margin");
  if (rows.length === 0 || rows.length > 8) throw new SettlementError("Settlement needs 1 to 8 rows");
  const sum = rows.reduce((a, r) => a + r.amount, 0n) + refund;
  if (sum !== remaining) throw new SettlementError("Settlement does not conserve funds");
  return { rows, refundAmount: refund, providerCost, merchantNet, charged, marginBps: (merchantNet * BPS) / charged };
}
