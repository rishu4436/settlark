import { describe, expect, it } from "vitest";
import { getRecipientList, usdAmount } from "./vault-input";

describe("Agent Pay policy form", () => {
  it("retains exact 6-decimal tUSD8 base units", () => {
    expect(usdAmount("0.000001")).toBe(1n);
    expect(usdAmount("1.000001")).toBe(1000001n);
    expect(usdAmount("10")).toBe(10000000n);
  });
  it.each(["", "0", "-0.5", "1e6", "0.0000001", "1.0000001"])("does not round or accept invalid amount %j", (value) => {
    expect(usdAmount(value)).toBeNull();
  });
  it("requires explicit unique nonzero recipient addresses", () => {
    const a = "0x0000000000000000000000000000000000000001";
    const b = "0x0000000000000000000000000000000000000002";
    expect(getRecipientList(`${a}\n${b}`)).toEqual([a, b]);
    expect(getRecipientList(`${a},${a}`)).toBeNull();
    expect(getRecipientList("0x0000000000000000000000000000000000000000")).toBeNull();
    expect(getRecipientList("")).toBeNull();
  });
});
