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

export type ClaimMessageFields = {
  /** Host of the SETTLARK origin that issued the nonce (EIP-4361 style domain binding), e.g. "settlark.vercel.app". */
  domain: string;
  /** Full origin the claim is for, e.g. "https://settlark.vercel.app". */
  uri: string;
  handle: string;
  address: Address;
  chainId: number;
  /** One-time server nonce (alphanumeric, >= 16 chars). Consumed on first use, so a signature cannot be replayed. */
  nonce: string;
  issuedAt: string;
  expirationTime: string;
};

const CLAIM_STATEMENT = "wants you to claim a SETTLARK username with your Ethereum account:";
const CLAIM_NOTE = "This signature only links the username to this wallet. It does not move tokens and is not a sign-in.";

/**
 * EIP-191 personal message a wallet signs to claim or change its handle. Laid out like EIP-4361 (domain, URI, chain id,
 * nonce, issued and expiration times) so wallets can show which site asked, but with its own statement line, so it is
 * never a valid sign-in message for any site and a sign-in message is never a valid claim.
 */
export function handleClaimMessage(fields: ClaimMessageFields): string {
  return [
    `${fields.domain} ${CLAIM_STATEMENT}`,
    getAddress(fields.address),
    "",
    `Claim @${fields.handle} for this wallet. ${CLAIM_NOTE}`,
    "",
    `URI: ${fields.uri}`,
    "Version: 1",
    `Chain ID: ${fields.chainId}`,
    `Nonce: ${fields.nonce}`,
    `Issued At: ${fields.issuedAt}`,
    `Expiration Time: ${fields.expirationTime}`,
    "Resources:",
    `- settlark:username:${fields.handle}`,
  ].join("\n");
}

export function parseHandleClaimMessage(message: string): ClaimMessageFields | null {
  if (message.length > 2000) return null;
  const lines = message.split("\n");
  const head = /^([a-zA-Z0-9.-]+(?::\d{1,5})?) wants you to claim a SETTLARK username with your Ethereum account:$/.exec(lines[0] ?? "");
  const address = /^(0x[0-9a-fA-F]{40})$/.exec(lines[1] ?? "")?.[1];
  const handle = /^Claim @([a-z0-9_]{3,20}) for this wallet\./.exec(lines[3] ?? "")?.[1];
  const uri = /^URI: (https?:\/\/\S+)$/m.exec(message)?.[1];
  const chain = /^Chain ID: (\d{1,12})$/m.exec(message)?.[1];
  const nonce = /^Nonce: ([A-Za-z0-9]{16,64})$/m.exec(message)?.[1];
  const issuedAt = /^Issued At: (\S+)$/m.exec(message)?.[1];
  const expirationTime = /^Expiration Time: (\S+)$/m.exec(message)?.[1];
  if (!head || !address || !handle || !uri || !chain || !nonce || !issuedAt || !expirationTime) return null;
  const fields: ClaimMessageFields = { domain: head[1]!, uri, handle, address: getAddress(address), chainId: Number(chain), nonce, issuedAt, expirationTime };
  // The message must be exactly the canonical text, so nothing extra can be smuggled in.
  return handleClaimMessage(fields) === message ? fields : null;
}

/** Binding and freshness checks for a parsed claim message (not the signature, and not the nonce's single use). */
export function claimMessageValid(
  fields: ClaimMessageFields,
  now: number,
  expected: { chainId: number; domain: string; uri?: string },
): { ok: true } | { ok: false; reason: string } {
  if (fields.domain !== expected.domain) return { ok: false, reason: "Claim message is for a different site" };
  if (expected.uri && fields.uri !== expected.uri) return { ok: false, reason: "Claim message is for a different site" };
  if (fields.chainId !== expected.chainId) return { ok: false, reason: "Wrong chain in claim message" };
  const issued = Date.parse(fields.issuedAt);
  const expires = Date.parse(fields.expirationTime);
  if (!Number.isFinite(issued) || !Number.isFinite(expires)) return { ok: false, reason: "Claim message has no valid time" };
  if (issued > now + 60_000) return { ok: false, reason: "Claim message is from the future" };
  if (expires <= issued || expires - issued > HANDLE_CLAIM_MAX_AGE_MS) return { ok: false, reason: "Claim message has an invalid validity window" };
  if (now >= expires) return { ok: false, reason: "Claim message expired; sign again" };
  return { ok: true };
}

/** @deprecated kept for callers that only check time; use claimMessageValid. */
export function claimMessageFresh(fields: ClaimMessageFields, now: number, expectedChainId: number) {
  return claimMessageValid(fields, now, { chainId: expectedChainId, domain: fields.domain });
}

/**
 * What a username proves. Wallet ownership is proven by a signature or a SIWE session; a real-world business identity
 * is a separate, manual review and is never implied by owning a name.
 */
export type IdentityLevel = "unverified" | "wallet_verified" | "business_verified";

export function identityLevel(row: { proof?: string | null; businessVerifiedAt?: Date | string | null } | null | undefined): IdentityLevel {
  if (!row) return "unverified";
  if (row.businessVerifiedAt) return "business_verified";
  return "wallet_verified";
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
