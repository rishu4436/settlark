import { and, eq } from "drizzle-orm";
import { can, canPlatform, isRole, type Capability, type PlatformCapability } from "@settlark/core";
import { getDb, schema } from "@settlark/db";
import { HttpError } from "./http";

/**
 * Authorization by capability in an explicitly selected, verified organization.
 * - The active org comes from the `x-settlark-org` header or the `sl_org` cookie and must be one of the user's
 *   memberships. With exactly one membership it is used implicitly; with several, the caller must choose.
 * - Unknown roles fail closed (no capabilities).
 */
export function requestedOrg(request: Request): string | null {
  const header = request.headers.get("x-settlark-org");
  if (header) return header;
  const cookie = request.headers.get("cookie") ?? "";
  const match = /(?:^|;\s*)sl_org=([^;]+)/.exec(cookie);
  return match ? decodeURIComponent(match[1]!) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function activeMembership(request: Request, userId: string) {
  const wanted = requestedOrg(request);
  const db = getDb();
  if (wanted) {
    if (!UUID.test(wanted)) throw new HttpError("Unknown organization", 403, "org");
    const [membership] = await db
      .select()
      .from(schema.memberships)
      .where(and(eq(schema.memberships.userId, userId), eq(schema.memberships.orgId, wanted)))
      .limit(1);
    if (!membership) throw new HttpError("You are not a member of that organization", 403, "org");
    return membership;
  }
  const memberships = await db.select().from(schema.memberships).where(eq(schema.memberships.userId, userId)).limit(2);
  if (memberships.length === 0) throw new HttpError("Create an organization first", 409, "no_org");
  if (memberships.length > 1) throw new HttpError("Select an organization (x-settlark-org)", 409, "select_org");
  return memberships[0]!;
}

export async function orgFor(request: Request, userId: string, capability: Capability) {
  const membership = await activeMembership(request, userId);
  if (!isRole(membership.role) || !can(membership.role, capability)) {
    throw new HttpError(`Your role cannot ${capability}`, 403, "role");
  }
  return membership;
}

export async function requirePlatform(userId: string, capability: PlatformCapability) {
  const [user] = await getDb().select({ platformRole: schema.users.platformRole }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  if (!canPlatform(user?.platformRole, capability)) throw new HttpError("Platform operator only", 403, "platform");
}
