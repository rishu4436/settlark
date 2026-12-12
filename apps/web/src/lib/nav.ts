export const GROUPS = [
  {
    label: "Finance",
    items: [
      ["overview", "Overview"],
      ["wallet", "Wallet"],
      ["transactions", "Transactions"],
      ["payroll", "Payroll"],
      ["security", "Security"],
    ],
  },
  {
    label: "Commerce",
    items: [
      ["invoices", "Invoices"],
      ["checkout", "Checkout"],
      ["merchant-store", "Merchant store"],
      ["storefront", "Storefront"],
      ["claims", "Claims"],
    ],
  },
  {
    label: "Automation",
    items: [
      ["agents", "Agents"],
      ["workflows", "Workflows"],
      ["router", "Router"],
      ["intelligence", "Intelligence"],
    ],
  },
  {
    label: "Growth",
    items: [
      ["rewards", "Rewards"],
      ["invite", "Invite"],
      ["leaderboards", "Leaderboards"],
      ["partners", "Partners"],
    ],
  },
  {
    label: "Developers",
    items: [
      ["developers", "Developers"],
      ["connections", "Connections"],
    ],
  },
] as const;

export const ACCOUNT = [
  ["settings", "Settings"],
  ["notifications", "Notifications"],
  ["admin", "Admin"],
] as const;

export const BOTTOM = [
  ["overview", "Overview"],
  ["wallet", "Wallet"],
  ["invoices", "Invoices"],
  ["agents", "Agents"],
] as const;

const SECTION_IDS = new Set<string>([...GROUPS.flatMap((group) => group.items.map((item) => item[0])), ...ACCOUNT.map((item) => item[0])]);

export function isSection(value: string): boolean {
  return SECTION_IDS.has(value);
}

export function sectionLabel(value: string): string {
  for (const group of GROUPS) {
    for (const [id, label] of group.items) {
      if (id === value) return label;
    }
  }
  for (const [id, label] of ACCOUNT) {
    if (id === value) return label;
  }
  return "Workspace";
}
