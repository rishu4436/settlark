import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const money = (name: string) => numeric(name, { precision: 78, scale: 0 });
const ts = (name: string) => timestamp(name, { withTimezone: true });

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email"),
  emailVerifiedAt: ts("email_verified_at"),
  displayName: text("display_name").notNull().default(""),
  alias: text("alias"),
  leaderboardOptIn: boolean("leaderboard_opt_in").notNull().default(false),
  onboardingRole: text("onboarding_role").notNull().default("individual"),
  onboardingCompletedAt: ts("onboarding_completed_at"),
  // Platform-level role, separate from organization roles. Only "operator" grants platform capabilities.
  platformRole: text("platform_role"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const wallets = pgTable(
  "wallets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    address: text("address").notNull(),
    chainId: integer("chain_id").notNull(),
    verifiedAt: ts("verified_at").notNull().defaultNow(),
    isPrimary: boolean("is_primary").notNull().default(false),
  },
  (t) => [uniqueIndex("wallets_chain_address").on(t.chainId, t.address)],
);

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  tokenHash: text("token_hash").notNull(),
  csrfToken: text("csrf_token").notNull(),
  expiresAt: ts("expires_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const authChallenges = pgTable("auth_challenges", {
  id: uuid("id").primaryKey().defaultRandom(),
  address: text("address").notNull(),
  nonce: text("nonce").notNull().unique(),
  domain: text("domain").notNull(),
  chainId: integer("chain_id").notNull(),
  message: text("message").notNull(),
  expiresAt: ts("expires_at").notNull(),
  consumedAt: ts("consumed_at"),
});

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  ownerId: uuid("owner_id").notNull().references(() => users.id),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    userId: uuid("user_id").notNull().references(() => users.id),
    role: text("role").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("memberships_org_user").on(t.orgId, t.userId)],
);

export const workspaceInvites = pgTable("workspace_invites", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  email: text("email").notNull(),
  role: text("role").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  acceptedAt: ts("accepted_at"),
});

export const customers = pgTable("customers", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  name: text("name").notNull(),
  email: text("email"),
  notes: text("notes"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const workflows = pgTable("workflows", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  name: text("name").notNull(),
  status: text("status").notNull().default("draft"),
  publishedVersionId: uuid("published_version_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Immutable once published: edits create a new version row. contentHash commits to graph + economics. */
export const workflowVersions = pgTable(
  "workflow_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workflowId: uuid("workflow_id").notNull().references(() => workflows.id),
    version: integer("version").notNull(),
    graph: jsonb("graph").notNull(),
    price: money("price").notNull(),
    maxProviderCost: money("max_provider_cost").notNull(),
    feeBps: integer("fee_bps").notNull(),
    minMarginBps: integer("min_margin_bps").notNull(),
    contentHash: text("content_hash"),
    createdBy: uuid("created_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
    publishedAt: ts("published_at"),
  },
  (t) => [uniqueIndex("workflow_versions_wf_version").on(t.workflowId, t.version)],
);

export const merchantStores = pgTable("merchant_stores", {
  orgId: uuid("org_id").primaryKey().references(() => organizations.id),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  telegramEnabled: boolean("telegram_enabled").notNull().default(false),
});

export const products = pgTable("products", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  price: money("price").notNull(),
  kind: text("kind").notNull(),
  workflowId: uuid("workflow_id").references(() => workflows.id),
  active: boolean("active").notNull().default(true),
  merchantListing: boolean("merchant_listing").notNull().default(false),
  slug: text("slug").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const invoices = pgTable("invoices", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  customerId: uuid("customer_id").references(() => customers.id),
  number: text("number").notNull(),
  publicToken: text("public_token").notNull().unique(),
  status: text("status").notNull().default("draft"),
  dueAt: ts("due_at"),
  memo: text("memo").notNull().default(""),
  termsHash: text("terms_hash"),
  paymentId: text("payment_id"),
  paymentRef: text("payment_ref"),
  amount: money("amount").notNull(),
  recipient: text("recipient").notNull(),
  chainId: integer("chain_id").notNull(),
  version: integer("version").notNull().default(1),
  txHash: text("tx_hash"),
  createdAt: ts("created_at").notNull().defaultNow(),
  issuedAt: ts("issued_at"),
  paidAt: ts("paid_at"),
  // Wallet-first invoices: who it is billed to (payer wallet, optional for open pay links) and who created it.
  payerAddress: text("payer_address"),
  creatorAddress: text("creator_address"),
  subtotal: money("subtotal"),
  discount: money("discount").notNull().default("0"),
  taxBps: integer("tax_bps").notNull().default(0),
  acceptedTokens: jsonb("accepted_tokens").$type<string[]>(),
  senderName: text("sender_name"),
  senderDetails: text("sender_details"),
  // Lifecycle (0005): the payer wallet bound on chain (null = open link, OPEN_PAYER), who actually paid (from the Paid
  // event), publication/cancellation tx hashes for recovery, a client idempotency key, and the privacy switch.
  expectedPayer: text("expected_payer"),
  paidByAddress: text("paid_by_address"),
  idempotencyKey: text("idempotency_key"),
  publishTxHash: text("publish_tx_hash"),
  publishSubmittedAt: ts("publish_submitted_at"),
  cancelTxHash: text("cancel_tx_hash"),
  cancelSubmittedAt: ts("cancel_submitted_at"),
  pendingPayTxHash: text("pending_pay_tx_hash"),
  pendingPaySubmittedAt: ts("pending_pay_submitted_at"),
  lastSyncError: text("last_sync_error"),
  detailsPublic: boolean("details_public").notNull().default(true),
}, (t) => [uniqueIndex("invoices_creator_idempotency").on(t.creatorAddress, t.idempotencyKey)]);

export const invoiceLines = pgTable("invoice_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
  invoiceId: uuid("invoice_id").notNull().references(() => invoices.id),
  description: text("description").notNull(),
  quantity: money("quantity").notNull(),
  unitPrice: money("unit_price").notNull(),
});

export const checkouts = pgTable("checkouts", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  productId: uuid("product_id").references(() => products.id),
  publicToken: text("public_token").notNull().unique(),
  amount: money("amount").notNull(),
  recipient: text("recipient").notNull(),
  chainId: integer("chain_id").notNull(),
  status: text("status").notNull().default("open"),
  expiresAt: ts("expires_at").notNull(),
  merchantAvailableUntil: ts("merchant_available_until"),
  successUrl: text("success_url"),
  paymentId: text("payment_id"),
  paymentRef: text("payment_ref"),
  termsHash: text("terms_hash").notNull(),
  txHash: text("tx_hash"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const orders = pgTable("orders", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  workflowVersionId: uuid("workflow_version_id").references(() => workflowVersions.id),
  buyerUserId: uuid("buyer_user_id").references(() => users.id),
  payerAddress: text("payer_address"),
  status: text("status").notNull(),
  ledger: text("ledger").notNull(),
  gross: money("gross").notNull(),
  maxProviderCost: money("max_provider_cost").notNull(),
  fee: money("fee").notNull(),
  minMarginBps: integer("min_margin_bps").notNull(),
  chainId: integer("chain_id").notNull(),
  orderKey: text("order_key").notNull().unique(),
  orderRef: text("order_ref"),
  planHash: text("plan_hash"),
  recipientsHash: text("recipients_hash"),
  outputHash: text("output_hash"),
  receiptHash: text("receipt_hash"),
  deliverable: jsonb("deliverable"),
  policyVersion: integer("policy_version").notNull().default(1),
  workflowHash: text("workflow_hash"),
  agentAddress: text("agent_address"),
  expiry: ts("expiry"),
  deliveryHash: text("delivery_hash"),
  txFund: text("tx_fund"),
  txSettle: text("tx_settle"),
  txRefund: text("tx_refund"),
  plan: jsonb("plan"),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const orderEvents = pgTable("order_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").notNull().references(() => orders.id),
  status: text("status").notNull(),
  source: text("source").notNull(),
  detail: jsonb("detail"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const providers = pgTable("providers", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  name: text("name").notNull(),
  serviceType: text("service_type").notNull(),
  payoutAddress: text("payout_address").notNull(),
  walletVerified: boolean("wallet_verified").notNull().default(false),
  endpoint: text("endpoint"),
  outputSchema: text("output_schema").notNull(),
  price: money("price").notNull(),
  timeoutMs: integer("timeout_ms").notNull().default(8000),
  availabilityBps: integer("availability_bps").notNull().default(10000),
  active: boolean("active").notNull().default(true),
  attestation: text("attestation").notNull().default("merchant"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const providerSecrets = pgTable("provider_secrets", {
  id: uuid("id").primaryKey().defaultRandom(),
  providerId: uuid("provider_id").notNull().references(() => providers.id),
  ciphertext: text("ciphertext").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const quotes = pgTable("quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").references(() => orders.id),
  providerId: uuid("provider_id").notNull().references(() => providers.id),
  amount: money("amount").notNull(),
  expiresAt: ts("expires_at").notNull(),
  nonce: text("nonce").notNull().unique(),
  signature: text("signature"),
  outputSchema: text("output_schema").notNull(),
  accepted: boolean("accepted").notNull().default(false),
  nodeId: text("node_id"),
  role: text("role"),
  body: jsonb("body"),
  consumedAt: ts("consumed_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const workflowRuns = pgTable(
  "workflow_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id").references(() => orders.id),
    versionId: uuid("version_id").references(() => workflowVersions.id),
    mode: text("mode").notNull(),
    status: text("status").notNull(),
    output: jsonb("output"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workflow_runs_order_mode").on(t.orderId, t.mode)],
);

export const workflowSteps = pgTable(
  "workflow_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id").notNull().references(() => workflowRuns.id),
    nodeId: text("node_id").notNull(),
    status: text("status").notNull(),
    detail: jsonb("detail"),
    cost: money("cost"),
    providerKey: text("provider_key"),
    recipient: text("recipient"),
    quoteNonce: text("quote_nonce"),
    output: jsonb("output"),
    outputHash: text("output_hash"),
    receipt: jsonb("receipt"),
    attempts: integer("attempts").notNull().default(0),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workflow_steps_run_node").on(t.runId, t.nodeId)],
);

export const agentGrants = pgTable("agent_grants", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  userId: uuid("user_id").notNull().references(() => users.id),
  agentAddress: text("agent_address").notNull(),
  chainId: integer("chain_id").notNull(),
  policyVersion: integer("policy_version").notNull(),
  maxPerAction: money("max_per_action").notNull(),
  aggregateCap: money("aggregate_cap").notNull(),
  spent: money("spent").notNull().default("0"),
  expiry: ts("expiry").notNull(),
  revokedAt: ts("revoked_at"),
  txRevoke: text("tx_revoke"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const agentGrantReservations = pgTable("agent_grant_reservations", {
  orderId: uuid("order_id").primaryKey().references(() => orders.id),
  grantId: uuid("grant_id").notNull().references(() => agentGrants.id),
  reservedAmount: money("reserved_amount").notNull(),
  chargedAmount: money("charged_amount").notNull().default("0"),
  status: text("status").notNull().default("reserved"),
}, (t) => [index("agent_grant_reservations_capacity").on(t.grantId, t.status)]);

export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payload: jsonb("payload").notNull(),
    status: text("status").notNull().default("pending"),
    leaseOwner: text("lease_owner"),
    leaseUntil: ts("lease_until"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(8),
    lastError: text("last_error"),
    runAfter: ts("run_after").notNull().defaultNow(),
    createdAt: ts("created_at").notNull().defaultNow(),
    // Dead-job recovery (0005): when it died, and how many times it was put back (capped by the worker).
    deadAt: ts("dead_at"),
    requeues: integer("requeues").notNull().default(0),
  },
  (t) => [uniqueIndex("jobs_idempotency").on(t.idempotencyKey)],
);

export const notifications = pgTable("notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  readAt: ts("read_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const apiKeys = pgTable("api_keys", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  hash: text("hash").notNull(),
  scopes: text("scopes").notNull(),
  expiresAt: ts("expires_at"),
  lastUsedAt: ts("last_used_at"),
  revokedAt: ts("revoked_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const webhookEndpoints = pgTable("webhook_endpoints", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  url: text("url").notNull(),
  secretCipher: text("secret_cipher").notNull(),
  events: text("events").notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const webhookDeliveries = pgTable("webhook_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  endpointId: uuid("endpoint_id").notNull().references(() => webhookEndpoints.id),
  eventId: text("event_id").notNull(),
  payload: jsonb("payload").notNull(),
  status: text("status").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  nextAttempt: ts("next_attempt").notNull().defaultNow(),
  responseStatus: integer("response_status"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const seasons = pgTable("seasons", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  ledger: text("ledger").notNull(),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
});

export const missionRules = pgTable("mission_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  seasonId: uuid("season_id").notNull().references(() => seasons.id),
  mission: text("mission").notNull(),
  points: money("points").notNull(),
  ruleVersion: text("rule_version").notNull(),
  active: boolean("active").notNull().default(true),
});

export const pointsLedger = pgTable(
  "points_ledger",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    seasonId: uuid("season_id").notNull().references(() => seasons.id),
    mission: text("mission").notNull(),
    points: money("points").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    eventKey: text("event_key").notNull(),
    ruleVersion: text("rule_version").notNull(),
    status: text("status").notNull(),
    reason: text("reason").notNull().default(""),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("points_idempotency").on(t.idempotencyKey),
    index("points_season_rank").on(t.seasonId, t.status, t.userId),
    index("points_user_history").on(t.userId, t.createdAt, t.id),
    index("points_event_lookup").on(t.eventKey),
  ],
);

export const referralCodes = pgTable("referral_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id).unique(),
  code: text("code").notNull().unique(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const referralAttributions = pgTable("referral_attributions", {
  id: uuid("id").primaryKey().defaultRandom(),
  codeId: uuid("code_id").notNull().references(() => referralCodes.id),
  inviteeUserId: uuid("invitee_user_id").notNull().references(() => users.id).unique(),
  status: text("status").notNull().default("captured"),
  capturedAt: ts("captured_at").notNull().defaultNow(),
  qualifiedAt: ts("qualified_at"),
});

export const redemptionCodes = pgTable("redemption_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  seasonId: uuid("season_id").notNull().references(() => seasons.id),
  codeHash: text("code_hash").notNull().unique(),
  points: money("points").notNull(),
  maxUses: integer("max_uses").notNull(),
  uses: integer("uses").notNull().default(0),
  expiresAt: ts("expires_at").notNull(),
});

export const partners = pgTable("partners", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  orgName: text("org_name").notNull(),
  status: text("status").notNull().default("pending"),
  termsVersion: text("terms_version").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const partnerCommissions = pgTable(
  "partner_commissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    partnerId: uuid("partner_id").notNull().references(() => partners.id),
    feeBase: money("fee_base").notNull(),
    commission: money("commission").notNull(),
    yearIndex: integer("year_index").notNull(),
    status: text("status").notNull().default("illustrative"),
    ledger: text("ledger").notNull(),
    eventKey: text("event_key").notNull(),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("partner_event").on(t.eventKey)],
);

export const riskReviews = pgTable("risk_reviews", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id"),
  userId: uuid("user_id").references(() => users.id),
  subjectType: text("subject_type").notNull(),
  subjectId: text("subject_id").notNull(),
  reasons: jsonb("reasons").notNull(),
  status: text("status").notNull().default("open"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id"),
  actorId: uuid("actor_id"),
  action: text("action").notNull(),
  target: text("target").notNull(),
  metadata: jsonb("metadata"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const claimLinks = pgTable("claim_links", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  claimKey: text("claim_key").notNull().unique(),
  claimRef: text("claim_ref"),
  funder: text("funder"),
  recipient: text("recipient").notNull(),
  amount: money("amount").notNull(),
  expiry: ts("expiry").notNull(),
  secretHash: text("secret_hash").notNull(),
  status: text("status").notNull().default("funded"),
  txHash: text("tx_hash"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const payrollBatches = pgTable("payroll_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  status: text("status").notNull().default("draft"),
  total: money("total").notNull(),
  rowCount: integer("row_count").notNull(),
  approvedBy: uuid("approved_by"),
  batchKey: text("batch_key"),
  rowsHash: text("rows_hash"),
  payer: text("payer"),
  expiry: ts("expiry"),
  txHash: text("tx_hash"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const payrollRows = pgTable("payroll_rows", {
  id: uuid("id").primaryKey().defaultRandom(),
  batchId: uuid("batch_id").notNull().references(() => payrollBatches.id),
  recipient: text("recipient").notNull(),
  amount: money("amount").notNull(),
  status: text("status").notNull().default("pending"),
  txHash: text("tx_hash"),
});

export const subscriptions = pgTable("subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  payer: text("payer").notNull(),
  merchant: text("merchant").notNull(),
  executor: text("executor").notNull(),
  amount: money("amount").notNull(),
  periodSeconds: integer("period_seconds").notNull(),
  cap: money("cap").notNull(),
  charged: money("charged").notNull().default("0"),
  nextDue: ts("next_due"),
  expiry: ts("expiry").notNull(),
  active: boolean("active").notNull().default(true),
  subKey: text("sub_key").notNull().unique(),
  subRef: text("sub_ref"),
  chainId: integer("chain_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const chainEvents = pgTable(
  "chain_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chainId: integer("chain_id").notNull(),
    contract: text("contract").notNull(),
    txHash: text("tx_hash").notNull(),
    logIndex: integer("log_index").notNull(),
    blockNumber: integer("block_number").notNull(),
    blockHash: text("block_hash").notNull(),
    eventName: text("event_name").notNull(),
    payload: jsonb("payload").notNull(),
    removed: boolean("removed").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("chain_event_log").on(t.chainId, t.txHash, t.logIndex)],
);

export const txSubmissions = pgTable(
  "tx_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chainId: integer("chain_id").notNull(),
    signer: text("signer").notNull(),
    nonce: integer("nonce"),
    txHash: text("tx_hash"),
    intentKey: text("intent_key").notNull(),
    status: text("status").notNull(),
    payload: jsonb("payload"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("tx_intent").on(t.intentKey)],
);

export const indexerCheckpoints = pgTable(
  "indexer_checkpoints",
  {
    chainId: integer("chain_id").notNull(),
    contract: text("contract").notNull(),
    lastBlock: integer("last_block").notNull(),
    lastHash: text("last_hash").notNull(),
  },
  (t) => [primaryKey({ columns: [t.chainId, t.contract] })],
);

export const rateBuckets = pgTable("rate_buckets", {
  key: text("key").primaryKey(),
  windowStart: ts("window_start").notNull(),
  count: integer("count").notNull(),
});

export const devOutbox = pgTable("dev_outbox", {
  id: uuid("id").primaryKey().defaultRandom(),
  toAddress: text("to_address").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const approvals = pgTable("approvals", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => organizations.id),
  kind: text("kind").notNull(),
  subjectId: text("subject_id").notNull(),
  status: text("status").notNull().default("pending"),
  requestedBy: uuid("requested_by"),
  decidedBy: uuid("decided_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const receipts = pgTable("receipts", {
  id: uuid("id").primaryKey().defaultRandom(),
  orderId: uuid("order_id").references(() => orders.id),
  payload: jsonb("payload").notNull(),
  outputHash: text("output_hash").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** Shared, persistent fixed-window rate limiter (works across serverless instances). */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").notNull(),
    windowStart: ts("window_start").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.key, t.windowStart] })],
);

/** One handle per wallet address (checksummed). Handles are lowercase and globally unique. */
export const usernames = pgTable(
  "usernames",
  {
    address: text("address").primaryKey(),
    handle: text("handle").notNull(),
    userId: uuid("user_id").references(() => users.id),
    claimedAt: ts("claimed_at").notNull().defaultNow(),
    changedAt: ts("changed_at"),
    /** How wallet ownership was proven: "signature" (one-time, domain-bound claim) or "session" (SIWE sign-in). */
    proof: text("proof"),
    /** Real-world business identity review. Separate from wallet ownership; null until reviewed. */
    businessVerifiedAt: ts("business_verified_at"),
    businessName: text("business_name"),
  },
  (t) => [uniqueIndex("usernames_handle_unique").on(t.handle)],
);

/** One-time, domain-bound nonces for username claim signatures. consumed_at flips once; replays fail. */
export const usernameClaimNonces = pgTable("username_claim_nonces", {
  nonce: text("nonce").primaryKey(),
  address: text("address").notNull(),
  handle: text("handle").notNull(),
  domain: text("domain").notNull(),
  chainId: integer("chain_id").notNull(),
  message: text("message").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  consumedAt: ts("consumed_at"),
});

/** A handle given up by a wallet stays reserved for that wallet until hold_until. */
export const usernameReleases = pgTable("username_releases", {
  handle: text("handle").primaryKey(),
  previousAddress: text("previous_address").notNull(),
  holdUntil: ts("hold_until").notNull(),
});

/** Saved contacts per wallet (owner). */
export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerAddress: text("owner_address").notNull(),
    address: text("address").notNull(),
    label: text("label").notNull().default(""),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("contacts_owner_address_unique").on(t.ownerAddress, t.address)],
);

/** Per-wallet defaults used when creating invoices. */
export const accountPrefs = pgTable("account_prefs", {
  address: text("address").primaryKey(),
  acceptedTokens: jsonb("accepted_tokens").$type<string[]>().notNull().default(["tUSD8"]),
  defaultNote: text("default_note"),
  senderName: text("sender_name"),
  senderDetails: text("sender_details"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

// Agent Pay credentials are scoped to one owner, one verified chain and one agent.
export const agentPayCredentials = pgTable("agent_pay_credentials", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull().references(() => users.id),
  owner: text("owner").notNull(),
  agent: text("agent").notNull(),
  chainId: integer("chain_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
  createdAt: ts("created_at").notNull().defaultNow(),
}, (t) => [uniqueIndex("agent_pay_credentials_hash").on(t.tokenHash)]);

export const agentPayQuotes = pgTable("agent_pay_quotes", {
  id: uuid("id").primaryKey().defaultRandom(),
  credentialId: uuid("credential_id").notNull().references(() => agentPayCredentials.id),
  serviceId: text("service_id").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  inputHash: text("input_hash").notNull(),
  chainId: integer("chain_id").notNull(),
  token: text("token").notNull(),
  vault: text("vault").notNull(),
  owner: text("owner").notNull(),
  agent: text("agent").notNull(),
  recipient: text("recipient").notNull(),
  amount: money("amount").notNull(),
  paymentRef: text("payment_ref").notNull(),
  epoch: money("epoch"),
  deadline: money("deadline"),
  txHash: text("tx_hash"),
  blockNumber: money("block_number"),
  blockHash: text("block_hash"),
  verifiedAt: ts("verified_at"),
  expiresAt: ts("expires_at").notNull(),
  resultJson: jsonb("result_json"),
  resultHash: text("result_hash"),
  deliveredAt: ts("delivered_at"),
  deliveryError: text("delivery_error"),
  deliveryLease: uuid("delivery_lease"),
  deliveryAvailableAt: ts("delivery_available_at"),
  deliveryAttempts: integer("delivery_attempts").notNull().default(0),
  resultHashVersion: text("result_hash_version"),
  candidateTxHash: text("candidate_tx_hash"),
  candidateSubmittedAt: ts("candidate_submitted_at"),
}, (t) => [
  uniqueIndex("agent_pay_quotes_idempotency").on(t.credentialId, t.idempotencyKey),
  uniqueIndex("agent_pay_quotes_payment_ref").on(t.chainId, t.vault, t.paymentRef),
  uniqueIndex("agent_pay_quotes_tx").on(t.chainId, t.txHash),
]);
