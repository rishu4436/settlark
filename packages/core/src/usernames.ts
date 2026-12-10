import { getAddress, isAddress, type Address } from "viem";

/** SETTLARK handles: lowercase, 3-20 chars of [a-z0-9_], unique per wallet, reserved words blocked. */
export const HANDLE_MIN = 3;
export const HANDLE_MAX = 20;
export const HANDLE_PATTERN = /^[a-z0-9_]{3,20}$/;
/** A wallet can change its handle at most once per cooldown. */
export const HANDLE_CHANGE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
/** A released handle stays reserved for its previous wallet for this long (anti-impersonation). */
export const HANDLE_RELEASE_HOLD_MS = 30 * 24 * 60 * 60 * 1000;
/** Signed claim messages are accepted for this long after issuedAt. */
export const HANDLE_CLAIM_MAX_AGE_MS = 10 * 60 * 1000;

export const RESERVED_HANDLES: ReadonlySet<string> = new Set([
  "admin", "administrator", "root", "system", "settlark", "official", "support", "help", "helpdesk", "team", "staff",
  "security", "mod", "moderator", "owner", "operator", "billing", "treasury", "finance", "api", "app", "www", "web",
  "pay", "payment", "payments", "invoice", "invoices", "wallet", "wallets", "checkout", "links", "contacts", "people",
  "activity", "home", "settings", "account", "login", "signin", "sign_in", "signup", "logout", "me", "you", "everyone",
  "null", "undefined", "anonymous", "unknown", "qday", "aevum", "tusd8", "tqday", "usdt", "usdc", "eth", "btc",
  "about", "faq", "docs", "status", "legal", "terms", "privacy", "news", "blog", "dev", "test",
]);

export type HandleCheck = { ok: true; handle: string } | { ok: false; handle: string; reason: string };

/** Strips a leading "@", trims and lowercases. Does not validate. */
export function normalizeHandle(input: string): string {
  return input.trim().replace(/^@+/, "").toLowerCase();
}

export function validateHandle(input: string): HandleCheck {
  const handle = normalizeHandle(input);
  if (handle.length < HANDLE_MIN) return { ok: false, handle, reason: `Use at least ${HANDLE_MIN} characters` };
  if (handle.length > HANDLE_MAX) return { ok: false, handle, reason: `Use at most ${HANDLE_MAX} characters` };
  if (!HANDLE_PATTERN.test(handle)) return { ok: false, handle, reason: "Use only a-z, 0-9 and _" };
  if (/^_+$/.test(handle)) return { ok: false, handle, reason: "Include a letter or number" };
  if (handle.startsWith("0x")) return { ok: false, handle, reason: "Handles cannot start with 0x" };
  if (RESERVED_HANDLES.has(handle)) return { ok: false, handle, reason: "That name is reserved" };
  return { ok: true, handle };
}

export type RecipientInput =
  | { kind: "empty" }
  | { kind: "address"; address: Address }
  | { kind: "username"; handle: string }
  | { kind: "invalid"; reason: string };

/** Classifies what someone typed in a recipient field: an @handle, a 0x address, or neither. */
export function parseRecipientInput(raw: string): RecipientInput {
  const value = raw.trim();
  if (!value) return { kind: "empty" };
  if (/^0x/i.test(value)) {
    if (!/^0x[0-9a-fA-F]{40}$/.test(value)) return { kind: "invalid", reason: "An address is 0x followed by 40 hex characters" };
    // Mixed-case input must carry a valid EIP-55 checksum; all-lower or all-upper is accepted and checksummed.
    const body = value.slice(2);
    const mixed = body !== body.toLowerCase() && body !== body.toUpperCase();
    if (mixed && !isAddress(value, { strict: true })) return { kind: "invalid", reason: "Address checksum does not match" };
    return { kind: "address", address: getAddress(value.toLowerCase()) };
  }
  const check = validateHandle(value);
  if (!check.ok) return { kind: "invalid", reason: check.reason };
  return { kind: "username", handle: check.handle };
}

export type ClaimMessageFields = { handle: string; address: Address; chainId: number; issuedAt: string };

/** EIP-191 personal message a wallet signs to claim or change its handle. */
export function handleClaimMessage(fields: ClaimMessageFields): string {
  return [
    "SETTLARK username claim",
    `Handle: @${fields.handle}`,
    `Wallet: ${getAddress(fields.address)}`,
    `Chain ID: ${fields.chainId}`,
    `Issued At: ${fields.issuedAt}`,
    "This signature only links the handle to this wallet. It does not move tokens.",
  ].join("\n");
}

export function parseHandleClaimMessage(message: string): ClaimMessageFields | null {
  const handle = /^Handle: @([a-z0-9_]{3,20})$/m.exec(message)?.[1];
  const address = /^Wallet: (0x[0-9a-fA-F]{40})$/m.exec(message)?.[1];
  const chain = /^Chain ID: (\d+)$/m.exec(message)?.[1];
  const issuedAt = /^Issued At: (\S+)$/m.exec(message)?.[1];
  if (!handle || !address || !chain || !issuedAt || !message.startsWith("SETTLARK username claim\n")) return null;
  const fields = { handle, address: getAddress(address), chainId: Number(chain), issuedAt };
  // The message must be exactly the canonical text, so nothing extra can be smuggled in.
  return handleClaimMessage(fields) === message ? fields : null;
}

/** Freshness check for a parsed claim message (not the signature itself). */
export function claimMessageFresh(fields: ClaimMessageFields, now: number, expectedChainId: number): { ok: true } | { ok: false; reason: string } {
  if (fields.chainId !== expectedChainId) return { ok: false, reason: "Wrong chain in claim message" };
  const issued = Date.parse(fields.issuedAt);
  if (!Number.isFinite(issued)) return { ok: false, reason: "Claim message has no valid time" };
  if (issued > now + 60_000) return { ok: false, reason: "Claim message is from the future" };
  if (now - issued > HANDLE_CLAIM_MAX_AGE_MS) return { ok: false, reason: "Claim message expired; sign again" };
  return { ok: true };
}

/** Change rule: the first change after claiming is free (fix a typo); after a change, wait one cooldown. */
export function handleChangeAllowed(lastChangedAt: Date | null, now: number): { ok: true } | { ok: false; nextAt: Date } {
  if (!lastChangedAt) return { ok: true };
  const nextAt = new Date(lastChangedAt.getTime() + HANDLE_CHANGE_COOLDOWN_MS);
  return now >= nextAt.getTime() ? { ok: true } : { ok: false, nextAt };
}

/** Deterministic identicon seed colors from an address (for avatars without images). */
export function identiconColors(address: string): [string, string] {
  const hex = address.toLowerCase().replace(/^0x/, "").padEnd(12, "0");
  const hue1 = parseInt(hex.slice(0, 4), 16) % 360;
  const hue2 = (hue1 + 40 + (parseInt(hex.slice(4, 6), 16) % 120)) % 360;
  return [`hsl(${hue1} 55% 42%)`, `hsl(${hue2} 60% 72%)`];
}
