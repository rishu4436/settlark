export const STUDIO_SECTIONS = {
  overview: { label: "Overview", detail: "See what’s ready and what needs your attention." },
  "merchant-store": { label: "Merchant store", detail: "Publish products, share your shop, and manage checkout." },
  checkout: { label: "Checkout links", detail: "Create a payment link for a specific amount." },
  workflows: { label: "Workflows", detail: "Build and manage programmable settlement workflows." },
  transactions: { label: "Activity", detail: "Review payments and settlement history." },
  tools: { label: "All tools", detail: "Find specialist tools and workspace settings." },
  wallet: { label: "Wallet", detail: "View balances and send testnet tokens." },
  invoices: { label: "Studio invoices", detail: "Manage the invoices issued by this workspace." },
  storefront: { label: "Legacy storefront", detail: "Manage listings created with the original storefront." },
  claims: { label: "Claims", detail: "Create and manage prepaid claim links." },
  payroll: { label: "Payroll", detail: "Prepare and review batches of payments." },
  security: { label: "Security", detail: "Review security controls for your workspace." },
  agents: { label: "Agent grants", detail: "Manage the spending limits for Studio agents." },
  router: { label: "Routing", detail: "Manage providers and quote routing." },
  intelligence: { label: "Intelligence", detail: "Review workflow and routing information." },
  rewards: { label: "Rewards", detail: "View your SETTLARK Points and missions." },
  invite: { label: "Invites", detail: "Share invites and track referrals." },
  leaderboards: { label: "Leaderboards", detail: "View season rankings for opted-in accounts." },
  partners: { label: "Partners", detail: "Review partner applications and offers." },
  developers: { label: "Developer tools", detail: "Manage API keys and developer access." },
  connections: { label: "Connections", detail: "Set up webhooks and integrations." },
  settings: { label: "Settings", detail: "Manage your account and organization." },
  notifications: { label: "Notifications", detail: "See updates for your workspace." },
  admin: { label: "Administration", detail: "Review platform operations with an operator account." },
} as const;

export type StudioSection = keyof typeof STUDIO_SECTIONS;

export const STUDIO_PRIMARY = ["overview", "merchant-store", "checkout", "workflows", "transactions"] as const;

export const STUDIO_GROUPS = [
  { label: "Payments", items: ["transactions", "invoices", "wallet", "payroll", "claims", "storefront"] },
  { label: "Automation and integrations", items: ["agents", "router", "intelligence", "developers", "connections"] },
  { label: "Account and growth", items: ["settings", "notifications", "security", "rewards", "invite", "leaderboards", "partners", "admin"] },
] as const satisfies readonly { label: string; items: readonly StudioSection[] }[];

export function isSection(value: string): value is StudioSection {
  return Object.hasOwn(STUDIO_SECTIONS, value);
}

export function sectionLabel(value: string): string {
  return isSection(value) ? STUDIO_SECTIONS[value].label : "Studio";
}

export function studioHref(section: StudioSection): string {
  return section === "overview" ? "/studio" : `/studio/${section}`;
}
