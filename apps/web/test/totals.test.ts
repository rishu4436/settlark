import { describe, expect, it } from "vitest";
import { invoiceTotals } from "@settlark/core";
import { draftTotals, safeAmount, taxBpsOf } from "../src/lib/totals";

describe("browser invoice totals mirror core", () => {
  const cases: [string[][], string, string][] = [
    [[["2", "0.02"], ["1", "0.01"]], "0.005", "10"],
    [[["3", "1.333333"]], "", "7.25"],
    [[["1", "5"]], "9", "0"],
    [[["7", "0.000001"]], "0.000002", "33.33"],
  ];
  it.each(cases)("lines %j discount %s tax %s", (lines, discount, tax) => {
    const parsed = lines.map(([q, a]) => ({ quantity: BigInt(q!), unitPrice: safeAmount(a!)! }));
    const d = discount ? safeAmount(discount)! : 0n;
    const bps = taxBpsOf(tax)!;
    const core = invoiceTotals(parsed, { discount: d, taxBps: bps });
    expect(draftTotals(parsed, d, bps)).toEqual(core);
  });
});
