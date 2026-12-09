/** Integer base units. 1 tUSD8 = 1_000_000. Never use floating point for settlement. */

export const TUSD8_DECIMALS = 6;
export const BPS = 10_000n;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

export function parseBaseUnits(value: string): bigint {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new MoneyError("Amount must be a non-negative integer in base units");
  }
  return BigInt(trimmed);
}

/** Parse a decimal string with up to 6 fractional digits into base units. */
export function parseTokenAmount(value: string, decimals = TUSD8_DECIMALS): bigint {
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new MoneyError("Amount must be a positive decimal");
  }
  const [whole, frac = ""] = trimmed.split(".");
  if (frac.length > decimals) {
    throw new MoneyError(`At most ${decimals} decimal places`);
  }
  const padded = frac.padEnd(decimals, "0");
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || "0");
}

export function formatTokenAmount(amount: bigint, decimals = TUSD8_DECIMALS): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  const text = frac.length > 0 ? `${whole}.${frac}` : `${whole}`;
  return negative ? `-${text}` : text;
}

/** Fee rounds up so the platform never under-collects a configured bps fee. */
export function feeRoundUp(price: bigint, feeBps: bigint): bigint {
  if (price < 0n || feeBps < 0n) throw new MoneyError("Negative amount");
  if (feeBps > BPS) throw new MoneyError("Fee bps above 10000");
  return (price * feeBps + BPS - 1n) / BPS;
}

export type MarginResult = {
  ok: boolean;
  net: bigint;
  providerCost: bigint;
  fee: bigint;
  charged: bigint;
  marginBps: bigint;
};

/**
 * Fixed-price policy.
 * N = P - C - F. Require N * 10000 >= P * minMarginBps and P <= customer max.
 * Gas is excluded from N and must be disclosed separately.
 */
export function evaluateFixedPrice(input: {
  price: bigint;
  providerCost: bigint;
  fee: bigint;
  minMarginBps: bigint;
  customerMax: bigint;
}): MarginResult {
  const { price, providerCost, fee, minMarginBps, customerMax } = input;
  if ([price, providerCost, fee, minMarginBps, customerMax].some((n) => n < 0n)) {
    throw new MoneyError("Negative amount");
  }
  if (minMarginBps > BPS) throw new MoneyError("Margin bps above 10000");
  const charged = price;
  const covers = price >= providerCost + fee;
  const net = covers ? price - providerCost - fee : 0n;
  const marginBps = price === 0n ? 0n : (net * BPS) / price;
  const ok =
    covers &&
    price <= customerMax &&
    net * BPS >= price * minMarginBps &&
    providerCost + fee + net === price;
  return { ok, net, providerCost, fee, charged, marginBps };
}

/**
 * Variable price: ceil(cost * 10000 / (10000 - marginBps - feeBps)), then verify after fee round-up.
 * Rejects an invalid denominator. Never raises a previously signed quote; this only prices a new quote.
 */
export function quoteVariablePrice(cost: bigint, marginBps: bigint, feeBps: bigint): bigint {
  if (cost < 0n || marginBps < 0n || feeBps < 0n) throw new MoneyError("Negative amount");
  const denom = BPS - marginBps - feeBps;
  if (denom <= 0n) throw new MoneyError("Invalid price denominator");
  let price = (cost * BPS + denom - 1n) / denom;
  for (let i = 0; i < 8; i++) {
    const fee = feeRoundUp(price, feeBps);
    if (price >= cost + fee) {
      const net = price - cost - fee;
      if (net * BPS >= price * marginBps && cost + fee + net === price) return price;
    }
    price += 1n;
  }
  throw new MoneyError("Rounding could not satisfy margin");
}

export function sumExact(parts: bigint[]): bigint {
  return parts.reduce((a, b) => {
    if (b < 0n) throw new MoneyError("Negative amount");
    return a + b;
  }, 0n);
}
