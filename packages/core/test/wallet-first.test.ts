import { describe, expect, it } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { verifyMessage } from "viem";
import {
  HANDLE_CHANGE_COOLDOWN_MS,
  claimMessageFresh,
  defaultDueDate,
  handleChangeAllowed,
  handleClaimMessage,
  invoiceDisplayStatus,
  invoiceTotals,
  normalizeHandle,
  parseHandleClaimMessage,
  parseRecipientInput,
  payerFeeQuote,
  validateHandle,
} from "../src/index";

// Fresh throwaway key per run; never funded.
const KEY = generatePrivateKey();

describe("username validation", () => {
  it("normalizes @, case and whitespace", () => {
    expect(normalizeHandle("  @Alice_01 ")).toBe("alice_01");
  });
  it.each([
    ["ab", "at least 3"],
    ["a".repeat(21), "at most 20"],
    ["al-ice", "only a-z"],
    ["al ice", "only a-z"],
    ["___", "letter or number"],
    ["0xabc", "cannot start with 0x"],
    ["admin", "reserved"],
    ["settlark", "reserved"],
  ])("rejects %s", (input, reason) => {
    const r = validateHandle(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason.toLowerCase()).toContain(reason.toLowerCase());
  });
  it.each(["abc", "merchant_1", "a".repeat(20), "x_y_z", "123"])("accepts %s", (input) => {
    expect(validateHandle(input).ok).toBe(true);
  });
});

describe("recipient input", () => {
  it("classifies handles, addresses and junk", () => {
    expect(parseRecipientInput("")).toEqual({ kind: "empty" });
    expect(parseRecipientInput("@Payer")).toEqual({ kind: "username", handle: "payer" });
    const lower = parseRecipientInput("0x73c7a41b61e1149dc519e08cdec20f20a64caa6c");
    expect(lower).toEqual({ kind: "address", address: "0x73C7A41B61e1149dc519E08CdeC20F20A64cAa6c" });
    expect(parseRecipientInput("0x1234").kind).toBe("invalid");
    expect(parseRecipientInput("0x73C7A41B61e1149dc519E08CdeC20F20A64cAa6C").kind).toBe("invalid"); // bad checksum
    expect(parseRecipientInput("@a").kind).toBe("invalid");
  });
});

describe("claim signature (EIP-191)", () => {
  const account = privateKeyToAccount(KEY);
  const fields = { handle: "alice", address: account.address, chainId: 44005, issuedAt: "2026-12-10T01:00:00.000Z" };

  it("round-trips the canonical message and verifies the signer", async () => {
    const message = handleClaimMessage(fields);
    expect(parseHandleClaimMessage(message)).toEqual(fields);
    const signature = await account.signMessage({ message });
    expect(await verifyMessage({ address: account.address, message, signature })).toBe(true);
    expect(await verifyMessage({ address: "0x73C7A41B61e1149dc519E08CdeC20F20A64cAa6c", message, signature })).toBe(false);
  });

  it("rejects tampered messages and stale or wrong-chain claims", () => {
    const message = handleClaimMessage(fields);
    expect(parseHandleClaimMessage(message + "\nextra")).toBeNull();
    expect(parseHandleClaimMessage(message.replace("@alice", "@ALICE"))).toBeNull();
    const t = Date.parse(fields.issuedAt);
    expect(claimMessageFresh(fields, t + 60_000, 44005).ok).toBe(true);
    expect(claimMessageFresh(fields, t + 11 * 60_000, 44005).ok).toBe(false);
    expect(claimMessageFresh(fields, t, 1).ok).toBe(false);
  });

  it("allows a change once per cooldown", () => {
    const now = Date.parse("2026-12-10T00:00:00Z");
    expect(handleChangeAllowed(null, now).ok).toBe(true);
    expect(handleChangeAllowed(new Date(now - 1000), now).ok).toBe(false);
    expect(handleChangeAllowed(new Date(now - HANDLE_CHANGE_COOLDOWN_MS), now).ok).toBe(true);
  });
});

describe("invoice and payer fee totals", () => {
  it("computes subtotal, capped discount, rounded tax and total in base units", () => {
    const t = invoiceTotals([{ quantity: 2n, unitPrice: 10_000n }, { quantity: 1n, unitPrice: 5_000n }], { discount: 1_000n, taxBps: 750n });
    expect(t).toEqual({ subtotal: 25_000n, discount: 1_000n, taxable: 24_000n, tax: 1_800n, total: 25_800n });
    expect(invoiceTotals([{ quantity: 1n, unitPrice: 100n }], { discount: 500n }).total).toBe(0n);
    expect(() => invoiceTotals([{ quantity: 0n, unitPrice: 1n }])).toThrow();
    expect(() => invoiceTotals([{ quantity: 1n, unitPrice: 1n }], { taxBps: 6_000n })).toThrow();
  });

  it("quotes the full payer cost upfront: token total plus buffered network fee", () => {
    const withApprove = payerFeeQuote({ amount: 50_000n, gasPriceWei: 1_000_000_000n, needsApproval: true });
    expect(withApprove.tokenTotal).toBe(50_000n);
    expect(withApprove.platformFee).toBe(0n);
    expect(withApprove.gasUnits).toBe(235_200n); // (46,000 + 150,000) * 1.2
    expect(withApprove.networkFeeWei).toBe(235_200n * 1_000_000_000n);
    expect(withApprove.steps).toBe(2);
    const noApprove = payerFeeQuote({ amount: 50_000n, platformFee: 500n, gasPriceWei: 2n, needsApproval: false });
    expect(noApprove.tokenTotal).toBe(50_500n);
    expect(noApprove.gasUnits).toBe(180_000n);
    expect(noApprove.steps).toBe(1);
  });

  it("defaults due dates to 30 days and derives display status", () => {
    const from = new Date("2026-12-10T00:00:00Z");
    expect(defaultDueDate(from).toISOString()).toBe("2027-01-09T00:00:00.000Z");
    const now = from.getTime();
    expect(invoiceDisplayStatus("issued", "2026-12-01T00:00:00Z", now)).toBe("overdue");
    expect(invoiceDisplayStatus("issued", "2027-01-01T00:00:00Z", now)).toBe("sent");
    expect(invoiceDisplayStatus("paid", "2026-12-01T00:00:00Z", now)).toBe("paid");
  });
});
