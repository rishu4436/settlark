import { getAddress, isAddress } from "viem";

export type PayrollRow = { recipient: `0x${string}`; amount: bigint };

export function parsePayrollCsv(csv: string, maxRows = 32): PayrollRow[] {
  const lines = csv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));
  if (lines.length === 0) throw new Error("CSV is empty");
  const start = lines[0]!.toLowerCase().startsWith("recipient") ? 1 : 0;
  const rows = lines.slice(start);
  if (rows.length === 0 || rows.length > maxRows) throw new Error(`CSV must contain 1 to ${maxRows} rows`);
  const seen = new Set<string>();
  return rows.map((line, index) => {
    const [recipientRaw, amountRaw] = line.split(",").map((part) => part.trim());
    if (!recipientRaw || !amountRaw || line.split(",").length !== 2) {
      throw new Error(`Row ${index + 1} must be recipient,amount`);
    }
    if (!isAddress(recipientRaw)) throw new Error(`Row ${index + 1} has an invalid address`);
    if (!/^\d+$/.test(amountRaw) || BigInt(amountRaw) <= 0n) {
      throw new Error(`Row ${index + 1} amount must be a positive integer in base units`);
    }
    const recipient = getAddress(recipientRaw);
    if (seen.has(recipient.toLowerCase())) throw new Error(`Duplicate recipient on row ${index + 1}`);
    seen.add(recipient.toLowerCase());
    return { recipient, amount: BigInt(amountRaw) };
  });
}

export function payrollTotal(rows: PayrollRow[]): bigint {
  return rows.reduce((sum, row) => sum + row.amount, 0n);
}
