export type SeriesSummary = { count: number; min: number; max: number; mean: number; variance: number };

function roundDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
}

export function summarize(series: unknown): SeriesSummary {
  if (!Array.isArray(series) || series.length === 0) throw new Error("series must be a non-empty array of finite numbers");
  const values: number[] = [];
  for (const value of series) {
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("series values must be finite numbers");
    values.push(value);
  }
  const count = values.length;
  let min = values[0]!;
  let max = values[0]!;
  let sum = 0;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
    sum += value;
  }
  const mean = sum / count;
  let variance: number;
  if (values.every((value) => Number.isSafeInteger(value))) {
    const width = BigInt(count);
    const total = values.reduce((acc, value) => acc + BigInt(value), 0n);
    let numerator = 0n;
    for (const value of values) {
      const delta = width * BigInt(value) - total;
      numerator += delta * delta;
    }
    const rounded = roundDiv(numerator, width * width * width);
    if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("variance does not fit a safe integer");
    variance = Number(rounded);
  } else {
    let squares = 0;
    for (const value of values) squares += (value - mean) ** 2;
    variance = Math.round(squares / count);
  }
  return { count, min, max, mean, variance };
}
