import { parseUnits, type Address } from "viem";
import { asAddress } from "../../../lib/address";

export function usdAmount(raw: string): bigint | null {
  const value = raw.trim();
  if (!/^\d{1,18}(?:\.\d{1,6})?$/.test(value)) return null;
  const units = parseUnits(value, 6);
  return units > 0n ? units : null;
}

export function getRecipientList(raw: string): Address[] | null {
  const list = raw.trim().split(/[\s,]+/).map(asAddress);
  if (list.length === 0 || list.length > 24 || list.some((item) => item === null)) return null;
  const addresses = list as Address[];
  return new Set(addresses.map((address) => address.toLowerCase())).size === addresses.length ? addresses : null;
}
