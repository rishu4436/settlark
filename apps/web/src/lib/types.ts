export type AppConfig = {
  chainId: number;
  chainName: string;
  rpcUrl: string;
  explorer: string;
  faucet: string;
  token: { address: string; symbol: string; decimals: number };
  nativeSymbol: string;
  contracts: {
    checkout: string | null;
    escrow: string | null;
    claim: string | null;
    batch: string | null;
    subscription: string | null;
  };
  capabilities?: Record<string, string>;
  disclaimer?: string;
};

export type MeUser = {
  id: string;
  email: string | null;
  emailVerifiedAt: string | null;
  displayName: string;
  alias: string | null;
  leaderboardOptIn: boolean;
  onboardingRole: string;
  onboardingCompletedAt: string | null;
  createdAt?: string;
};

export type MeWallet = {
  id: string;
  address: string;
  chainId: number;
  isPrimary: boolean;
  verifiedAt?: string;
};

export type MeOrg = {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  createdAt?: string;
};

export type MeMembership = {
  id: string;
  orgId: string;
  userId: string;
  role: string;
};

export type Me = {
  user: MeUser | null;
  wallets?: MeWallet[];
  organization?: MeOrg | null;
  membership?: MeMembership | null;
  referralCode?: string | null;
};

export type InvoiceRow = {
  id: string;
  number: string;
  publicToken: string;
  status: string;
  amount: string;
  recipient: string;
  memo: string;
  chainId: number;
  paymentId: string | null;
  termsHash?: string | null;
  dueAt: string | null;
  txHash: string | null;
  createdAt?: string;
  version?: number;
};

export type InvoiceLine = {
  id?: string;
  description: string;
  quantity: string;
  unitPrice: string;
};

export type WorkflowRow = {
  id: string;
  name: string;
  status: string;
  createdAt?: string;
};

export type WorkflowNode = {
  id: string;
  type: "input" | "quote" | "execute" | "validate" | "fallback" | "aggregate" | "settle" | "deliver";
  label: string;
  serviceType?: string;
  costCap?: string;
  timeoutMs?: number;
  retries?: number;
  x?: number;
  y?: number;
};

export type WorkflowEdge = {
  from: string;
  to: string;
  when: "success" | "failure";
};

export type WorkflowGraph = {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
};

export const NODE_TYPES: WorkflowNode["type"][] = [
  "input",
  "quote",
  "execute",
  "validate",
  "fallback",
  "aggregate",
  "settle",
  "deliver",
];
