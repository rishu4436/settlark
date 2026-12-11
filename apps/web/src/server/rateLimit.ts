import { isIP } from "node:net";
import { sql } from "drizzle-orm";
import { getDb } from "@settlark/db";
import { HttpError } from "./http";
import { sha256 } from "./crypto";

/**
 * Persistent fixed-window limiter backed by Postgres (one atomic upsert per check), so limits hold across
 * serverless instances. Vercel overwrites its ingress IP header. Self-hosted deployments use a shared
 * anonymous bucket unless the caller has a validated subject. Keys are hashed before storage.
 */
export function clientKey(request: Request): string {
  if (process.env.VERCEL !== "1") return "unknown";
  const ip = request.headers.get("x-vercel-forwarded-for")?.trim();
  return ip && isIP(ip) ? ip : "unknown";
}

export const LIMITS = {
  "auth.challenge": { max: 20, windowSeconds: 60 },
  "auth.verify": { max: 20, windowSeconds: 60 },
  "auth.email": { max: 5, windowSeconds: 600 },
  "payments.confirm": { max: 60, windowSeconds: 60 },
  "orders.plan": { max: 10, windowSeconds: 60 },
  "public.read": { max: 120, windowSeconds: 60 },
} as const;

export async function rateLimit(request: Request, bucket: keyof typeof LIMITS, subject?: string): Promise<void> {
  if (process.env.SETTLARK_RATE_LIMIT === "off") return;
  const { max, windowSeconds } = LIMITS[bucket];
  const now = Math.floor(Date.now() / 1000);
  const windowStart = new Date((now - (now % windowSeconds)) * 1000);
  const key = `${bucket}:${sha256(subject ?? clientKey(request))}`;
  const rows = await getDb().execute(sql`
    insert into rate_limits (key, window_start, count) values (${key}, ${windowStart.toISOString()}, 1)
    on conflict (key, window_start) do update set count = rate_limits.count + 1
    returning count
  `);
  const count = Number((rows as unknown as { count: number }[])[0]?.count ?? 0);
  if (count > max) throw new HttpError("Too many requests. Try again shortly.", 429, "rate_limited");
}
