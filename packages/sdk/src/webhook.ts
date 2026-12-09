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
  if (!Number.isInteger(input.timestampSec) || !Number.isInteger(input.nowSec)) return false;
  if (Math.abs(input.nowSec - input.timestampSec) > tolerance) return false;
  const expected = signWebhook(input.secret, input.timestampSec, input.rawBody);
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(input.signature, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
