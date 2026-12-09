import { createHmac, timingSafeEqual } from "node:crypto";

export function signWebhook(secret: string, timestampSec: number, rawBody: string): string {
  return createHmac("sha256", secret).update(`${timestampSec}.${rawBody}`).digest("hex");
}

export function verifyWebhook(input: {
  secret: string;
  timestampSec: number;
  rawBody: string;
  signature: string;
  nowSec: number;
  toleranceSec?: number;
}): boolean {
  const tolerance = input.toleranceSec ?? 300;
  if (!Number.isFinite(input.timestampSec) || Math.abs(input.nowSec - input.timestampSec) > tolerance) return false;
  const expected = signWebhook(input.secret, input.timestampSec, input.rawBody);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(input.signature, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
