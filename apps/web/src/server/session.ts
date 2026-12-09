import { cookies } from "next/headers";
import { and, eq, gt } from "drizzle-orm";
import { getDb, schema } from "@settlark/db";
import { HttpError } from "./http";
import { randomToken, sha256 } from "./crypto";

const WEEK = 60 * 60 * 24 * 7;

function origin() {
  return process.env.APP_ORIGIN ?? "http://localhost:3000";
}

function secureCookie() {
  return origin().startsWith("https://");
}

function cookieFrom(request: Request, name: string): string | undefined {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/** Reads the session from the request's Cookie header when a Request is given (API routes, tests), otherwise from
 *  the Next.js cookie store (server components). */
export async function readSession(request?: Request) {
  const token = request ? cookieFrom(request, "sl_session") : (await cookies()).get("sl_session")?.value;
  if (!token) return null;
  const db = getDb();
  const [row] = await db
    .select({
      sessionId: schema.sessions.id,
      csrf: schema.sessions.csrfToken,
      userId: schema.users.id,
      email: schema.users.email,
      displayName: schema.users.displayName,
      alias: schema.users.alias,
      leaderboardOptIn: schema.users.leaderboardOptIn,
      onboardingRole: schema.users.onboardingRole,
      onboardingCompletedAt: schema.users.onboardingCompletedAt,
      emailVerifiedAt: schema.users.emailVerifiedAt,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.tokenHash, sha256(token)), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  return row ?? null;
}

export async function requireUser(request?: Request) {
  const session = await readSession(request);
  if (!session) throw new HttpError("Sign in required", 401, "unauthorized");
  return session;
}

export async function requireCsrf(request: Request) {
  const session = await requireUser(request);
  const header = request.headers.get("x-settlark-csrf") ?? "";
  if (!header || header !== session.csrf) throw new HttpError("CSRF check failed", 403, "csrf");
  assertOrigin(request);
  return session;
}

export function assertOrigin(request: Request) {
  const requestOrigin = request.headers.get("origin");
  if (requestOrigin && requestOrigin !== origin()) throw new HttpError("Origin rejected", 403, "origin");
}

export async function writeSession(userId: string) {
  const token = randomToken(32);
  const csrf = randomToken(24);
  const db = getDb();
  await db.insert(schema.sessions).values({
    userId,
    tokenHash: sha256(token),
    csrfToken: csrf,
    expiresAt: new Date(Date.now() + WEEK * 1000),
  });
  const jar = await cookies();
  jar.set("sl_session", token, { httpOnly: true, sameSite: "lax", secure: secureCookie(), path: "/", maxAge: WEEK });
  jar.set("sl_csrf", csrf, { httpOnly: false, sameSite: "lax", secure: secureCookie(), path: "/", maxAge: WEEK });
}

export async function clearSession() {
  const jar = await cookies();
  const token = jar.get("sl_session")?.value;
  if (token) {
    const db = getDb();
    await db.delete(schema.sessions).where(eq(schema.sessions.tokenHash, sha256(token)));
  }
  jar.set("sl_session", "", { httpOnly: true, path: "/", maxAge: 0 });
  jar.set("sl_csrf", "", { httpOnly: false, path: "/", maxAge: 0 });
}
