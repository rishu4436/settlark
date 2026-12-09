/** Integer base units. 1 tUSD8 = 1_000_000. Mirrors @settlark/core without pulling node crypto into the browser. */

export const TUSD8_DECIMALS = 6;

export function parseTokenAmount(value: string, decimals = TUSD8_DECIMALS): bigint {
  const trimmed = value.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error("Amount must be a positive decimal");
  }
  const [whole, frac = ""] = trimmed.split(".");
  if (frac.length > decimals) throw new Error(`At most ${decimals} decimal places`);
  const padded = frac.padEnd(decimals, "0");
  const amount = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(padded || "0");
  if (amount <= 0n) throw new Error("Amount must be greater than zero");
  return amount;
}

export function formatTokenAmount(amount: bigint, decimals = TUSD8_DECIMALS): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  const text = frac.length > 0 ? `${whole.toString()}.${frac}` : whole.toString();
  return negative ? `-${text}` : text;
}

export function formatWhen(value: unknown): string {
  if (value == null || value === "") return "—";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function shortAddress(value: string): string {
  if (value.length < 12) return value;
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

export function csvCell(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}
