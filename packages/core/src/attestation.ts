import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** Deterministic JSON: sorted keys, no undefined, finite numbers only, bigint rejected (use strings). */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  throw new Error(`unsupported canonical value: ${typeof value}`);
}

export function sha256Hex(text: string): `0x${string}` {
  return `0x${createHash("sha256").update(text).digest("hex")}`;
}

function hmac(secret: string, domain: string, payload: unknown): string {
  return createHmac("sha256", secret).update(`${domain}\n${canonicalJson(payload)}`).digest("hex");
}

function safeHexEqual(a: string, b: string): boolean {
  const x = Buffer.from(a, "utf8");
  const y = Buffer.from(b, "utf8");
  return x.length === y.length && timingSafeEqual(x, y);
}

const hex32 = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const baseUnits = z.string().regex(/^\d{1,30}$/);

/** A provider quote is bound to provider identity, payout recipient, order request, node, workflow version,
 *  amount, output schema, expiry and a single-use nonce. */
export const quoteBodySchema = z.object({
  v: z.literal(1),
  providerId: z.string().min(1).max(64),
  recipient: address,
  serviceType: z.string().min(1).max(64),
  outputSchema: z.string().min(1).max(64),
  requestId: z.string().min(1).max(80), // order reference (planning request id)
  nodeId: z.string().min(1).max(40),
  workflowHash: hex32,
  amount: baseUnits,
  expiresAt: z.number().int().positive(),
  nonce: z.string().regex(/^[0-9a-f]{32}$/),
  latencyMs: z.number().int().nonnegative().max(600_000),
});
export type QuoteBody = z.infer<typeof quoteBodySchema>;
export type SignedQuote = { body: QuoteBody; signature: string };

export function signQuote(secret: string, body: QuoteBody): SignedQuote {
  const parsed = quoteBodySchema.parse(body);
  return { body: parsed, signature: hmac(secret, "settlark.quote.v1", parsed) };
}

export type QuoteCheck =
  | { ok: true; quote: QuoteBody }
  | { ok: false; reason: "malformed" | "bad_signature" | "expired" | "wrong_binding" | "replayed" | "unapproved_recipient" };

/** Verifies a quote against what the platform expects. Never trust provider-supplied URLs or recipients beyond
 *  the registered payout address. */
export function verifyQuote(
  quote: unknown,
  expect: {
    secret: string;
    providerId: string;
    registeredRecipient: string;
    requestId: string;
    nodeId: string;
    workflowHash: string;
    serviceType: string;
    outputSchema: string;
    now: number;
    seenNonce?: (nonce: string) => boolean;
  },
): QuoteCheck {
  const shape = z.object({ body: quoteBodySchema, signature: z.string().regex(/^[0-9a-f]{64}$/) }).safeParse(quote);
  if (!shape.success) return { ok: false, reason: "malformed" };
  const { body, signature } = shape.data;
  if (!safeHexEqual(hmac(expect.secret, "settlark.quote.v1", body), signature)) return { ok: false, reason: "bad_signature" };
  if (body.expiresAt <= expect.now) return { ok: false, reason: "expired" };
  if (
    body.providerId !== expect.providerId ||
    body.requestId !== expect.requestId ||
    body.nodeId !== expect.nodeId ||
    body.workflowHash.toLowerCase() !== expect.workflowHash.toLowerCase() ||
    body.serviceType !== expect.serviceType ||
    body.outputSchema !== expect.outputSchema
  ) {
    return { ok: false, reason: "wrong_binding" };
  }
  if (body.recipient.toLowerCase() !== expect.registeredRecipient.toLowerCase()) return { ok: false, reason: "unapproved_recipient" };
  if (expect.seenNonce?.(body.nonce)) return { ok: false, reason: "replayed" };
  return { ok: true, quote: body };
}

/** Signed delivery receipt: binds provider, order, node, workflow version, quote nonce, cost and output hash. */
export const receiptBodySchema = z.object({
  v: z.literal(1),
  providerId: z.string().min(1).max(64),
  orderId: hex32,
  nodeId: z.string().min(1).max(40),
  workflowHash: hex32,
  quoteNonce: z.string().regex(/^[0-9a-f]{32}$/),
  amount: baseUnits,
  outputSchema: z.string().min(1).max(64),
  outputHash: hex32,
  completedAt: z.number().int().positive(),
});
export type ReceiptBody = z.infer<typeof receiptBodySchema>;
export type SignedReceipt = { body: ReceiptBody; signature: string };

export function signReceipt(secret: string, body: ReceiptBody): SignedReceipt {
  const parsed = receiptBodySchema.parse(body);
  return { body: parsed, signature: hmac(secret, "settlark.receipt.v1", parsed) };
}

export function outputHashOf(output: unknown): `0x${string}` {
  return sha256Hex(canonicalJson(output));
}

export type ReceiptCheck = { ok: true; receipt: ReceiptBody } | { ok: false; reason: string };

export function verifyReceipt(
  receipt: unknown,
  output: unknown,
  expect: {
    secret: string;
    providerId: string;
    orderId: string;
    nodeId: string;
    workflowHash: string;
    quoteNonce: string;
    amount: bigint;
    outputSchema: string;
    now: number;
    maxAgeMs: number;
  },
): ReceiptCheck {
  const shape = z.object({ body: receiptBodySchema, signature: z.string().regex(/^[0-9a-f]{64}$/) }).safeParse(receipt);
  if (!shape.success) return { ok: false, reason: "malformed receipt" };
  const { body, signature } = shape.data;
  if (!safeHexEqual(hmac(expect.secret, "settlark.receipt.v1", body), signature)) return { ok: false, reason: "bad receipt signature" };
  if (body.providerId !== expect.providerId) return { ok: false, reason: "receipt provider mismatch" };
  if (body.orderId.toLowerCase() !== expect.orderId.toLowerCase()) return { ok: false, reason: "receipt order mismatch" };
  if (body.nodeId !== expect.nodeId) return { ok: false, reason: "receipt node mismatch" };
  if (body.workflowHash.toLowerCase() !== expect.workflowHash.toLowerCase()) return { ok: false, reason: "receipt workflow mismatch" };
  if (body.quoteNonce !== expect.quoteNonce) return { ok: false, reason: "receipt quote mismatch" };
  if (BigInt(body.amount) !== expect.amount) return { ok: false, reason: "receipt amount differs from the approved quote" };
  if (body.outputSchema !== expect.outputSchema) return { ok: false, reason: "receipt schema mismatch" };
  if (body.completedAt > expect.now + 60_000 || expect.now - body.completedAt > expect.maxAgeMs) return { ok: false, reason: "stale receipt" };
  if (outputHashOf(output).toLowerCase() !== body.outputHash.toLowerCase()) return { ok: false, reason: "output does not match receipt hash" };
  return { ok: true, receipt: body };
}

export function receiptDigest(receipt: SignedReceipt): `0x${string}` {
  return sha256Hex(canonicalJson(receipt));
}
