import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { can, isRole, type Capability, type Role } from "@settlark/core";
import { getDb, schema } from "@settlark/db";

export type McpActor = { userId: string; orgId: string; role: Role };

const BANNED = new Set(["privatekey", "signerkey", "calldata", "signedtransaction", "mnemonic", "seed", "worker_signer_key"]);

export function rejectSigningFields(args: Record<string, unknown>): void {
  for (const key of Object.keys(args)) {
    if (BANNED.has(key.toLowerCase())) throw new Error("This server cannot sign or accept a private key");
  }
}

function sameSecret(left: string, right: string): boolean {
  const a = createHash("sha256").update(left).digest();
  const b = createHash("sha256").update(right).digest();
  return timingSafeEqual(a, b);
}

export function actorFromEnv(args: Record<string, unknown>): { token: string; userId: string; orgId: string } {
  const token = process.env.SETTLARK_MCP_TOKEN ?? "";
  const userId = process.env.SETTLARK_MCP_USER_ID ?? "";
  const orgId = process.env.SETTLARK_MCP_ORG_ID ?? "";
  if (!token || !userId || !orgId) throw new Error("SETTLARK_MCP_TOKEN does not map to a user");
  if (typeof args.token === "string" && !sameSecret(args.token, token)) throw new Error("SETTLARK_MCP_TOKEN does not map to a user");
  return { token, userId, orgId };
}

/** Capability check in the single org mapped to the MCP token. Unknown roles fail closed. */
export async function requireActor(args: Record<string, unknown>, required: Capability): Promise<McpActor> {
  const mapped = actorFromEnv(args);
  const db = getDb();
  const [user] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, mapped.userId)).limit(1);
  if (!user) throw new Error("SETTLARK_MCP_TOKEN does not map to a user");
  const [membership] = await db
    .select({ role: schema.memberships.role, orgId: schema.memberships.orgId })
    .from(schema.memberships)
    .where(and(eq(schema.memberships.userId, mapped.userId), eq(schema.memberships.orgId, mapped.orgId)))
    .limit(1);
  if (!membership) throw new Error("Token user is not a member of SETTLARK_MCP_ORG_ID");
  if (!isRole(membership.role) || !can(membership.role, required)) {
    throw new Error(`Your role cannot ${required}`);
  }
  return { userId: mapped.userId, orgId: mapped.orgId, role: membership.role as Role };
}

export async function requireReader(args: Record<string, unknown>): Promise<McpActor> {
  return requireActor(args, "org.read");
}
