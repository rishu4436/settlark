const DECIMALS = 6;

export function assertBaseUnits(value: string, label = "amount"): bigint {
  if (!/^\d+$/.test(value)) throw new Error(`${label} must be a non-negative integer in base units`);
  return BigInt(value);
}

export function baseUnitsToApiAmount(value: string, decimals = DECIMALS): string {
  const amount = assertBaseUnits(value);
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const fraction = (amount % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  return fraction.length > 0 ? `${whole.toString()}.${fraction}` : whole.toString();
}
