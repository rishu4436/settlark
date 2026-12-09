/** Illustrative schedule. Testnet entries are not cash obligations. */
export const ILLUSTRATIVE_COMMISSION_BPS_BY_YEAR = [2_500n, 1_500n, 1_000n] as const;

export function commissionBpsForYear(yearIndex: number): bigint {
  if (yearIndex <= 0) return ILLUSTRATIVE_COMMISSION_BPS_BY_YEAR[0];
  if (yearIndex === 1) return ILLUSTRATIVE_COMMISSION_BPS_BY_YEAR[1];
  return ILLUSTRATIVE_COMMISSION_BPS_BY_YEAR[2];
}

export function illustrativeCommission(netEligibleFee: bigint, yearIndex: number): bigint {
  if (netEligibleFee < 0n) throw new Error("Fee cannot be negative");
  return (netEligibleFee * commissionBpsForYear(yearIndex)) / 10_000n;
}
