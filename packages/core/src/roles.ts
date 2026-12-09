/**
 * Explicit capability model. Authorization is by capability, never by rank alone.
 * `platform_operator` is a separate, platform-level flag on the user (not an organization role).
 */
export const ROLES = ["owner", "admin", "finance", "approver", "viewer", "agent"] as const;
export type Role = (typeof ROLES)[number];

export const CAPABILITIES = [
  "org.read",
  "org.manage", // rename org, settings
  "members.manage",
  "commerce.write", // invoices, checkouts, payment links, storefront products
  "claims.write",
  "providers.write",
  "workflows.write",
  "workflows.publish",
  "orders.write", // create/plan orders for the org
  "finance.draft", // payroll drafts, subscription drafts
  "finance.approve", // approve payroll batches / subscription mandates
  "agents.manage", // grants, pause, revoke
  "keys.manage",
  "webhooks.manage",
  "risk.review", // tenant-scoped risk reviews
  "audit.read",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

const MATRIX: Record<Role, readonly Capability[]> = {
  owner: CAPABILITIES,
  admin: CAPABILITIES.filter((c) => c !== "finance.approve"),
  finance: ["org.read", "commerce.write", "claims.write", "orders.write", "finance.draft", "audit.read"],
  approver: ["org.read", "finance.approve", "audit.read"],
  viewer: ["org.read"],
  // The agent role is for automation identities: read + order execution bookkeeping only.
  agent: ["org.read", "orders.write"],
};

export function isRole(value: string): value is Role {
  return (ROLES as readonly string[]).includes(value);
}

export function can(role: Role, capability: Capability): boolean {
  return MATRIX[role].includes(capability);
}

export function capabilitiesOf(role: Role): readonly Capability[] {
  return MATRIX[role];
}

/** Platform-wide capabilities. Never granted by organization ownership. */
export const PLATFORM_CAPABILITIES = ["platform.risk", "platform.codes", "platform.seasons"] as const;
export type PlatformCapability = (typeof PLATFORM_CAPABILITIES)[number];

export function canPlatform(platformRole: string | null | undefined, capability: PlatformCapability): boolean {
  return platformRole === "operator" && (PLATFORM_CAPABILITIES as readonly string[]).includes(capability);
}

/** @deprecated rank comparison retained for display ordering only. Use can(). */
export function hasRole(actual: Role, required: Role): boolean {
  const rank: Record<Role, number> = { owner: 50, admin: 40, finance: 30, approver: 20, agent: 10, viewer: 0 };
  if (required === "agent") return actual === "agent" || actual === "owner" || actual === "admin";
  if (actual === "agent") return required === "viewer";
  return rank[actual] >= rank[required];
}

export function assertSameTenant(resourceTenant: string, actorTenant: string): void {
  if (resourceTenant !== actorTenant) {
    throw new Error("Tenant isolation");
  }
}
