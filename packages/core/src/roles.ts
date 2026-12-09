export const ROLES = ["owner", "admin", "finance", "approver", "viewer", "agent"] as const;
export type Role = (typeof ROLES)[number];

const RANK: Record<Role, number> = {
  owner: 50,
  admin: 40,
  finance: 30,
  approver: 20,
  agent: 10,
  viewer: 0,
};

export function hasRole(actual: Role, required: Role): boolean {
  if (required === "agent") return actual === "agent" || actual === "owner" || actual === "admin";
  if (actual === "agent") return required === "viewer";
  return RANK[actual] >= RANK[required];
}

export function assertSameTenant(resourceTenant: string, actorTenant: string): void {
  if (resourceTenant !== actorTenant) {
    throw new Error("Tenant isolation");
  }
}
