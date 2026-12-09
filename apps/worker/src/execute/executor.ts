import { getAddress, isAddress, isHex, type Address, type Hex } from "viem";
import {
  assertWorkflowGraph,
  canonicalJson,
  deriveSettlement,
  executionOrder,
  receiptDigest,
  sha256Hex,
  SettlementError,
  validateOutput,
  verifyReceipt,
  type FundedTerms,
  type QuoteBody,
  type SignedQuote,
  type SignedReceipt,
  type WorkflowGraph,
} from "@settlark/core";
import { toJson, type Sql } from "../db.js";
import { PermanentJobError } from "../errors.js";
import { appTransition, type OrderRow } from "../orders.js";
import { settleCalldata, type ChainPort } from "./chainPort.js";
import { ProviderCallError, planHashOf, type ProviderTransport, type StoredPlan } from "@settlark/agent";

export type ProviderRecord = { id: string; endpoint: string; payoutAddress: string; secret: string; active: boolean };

export type ExecutorDeps = {
  sql: Sql;
  chain: ChainPort;
  transport: ProviderTransport;
  provider: (providerId: string) => Promise<ProviderRecord | null>;
  nowMs?: () => number;
  maxPrimaryAttempts?: number;
};

export type ExecOrderRow = OrderRow & {
  workflow_version_id: string | null;
  plan_hash: string | null;
  recipients_hash: string | null;
  workflow_hash: string | null;
};

type StepRow = {
  id: string;
  node_id: string;
  status: string;
  attempts: number;
  output: unknown;
  receipt: SignedReceipt | null;
  recipient: string | null;
  cost: string | null;
  provider_key: string | null;
};

const ESCROW_RUNNABLE = new Set(["Funded", "Running"]);

function parsePlan(order: ExecOrderRow): StoredPlan {
  const plan = order.plan as StoredPlan | null;
  if (!plan || plan.ok !== true || !plan.escrow || !Array.isArray(plan.selections) || !plan.signatures) throw new PermanentJobError("order has no accepted plan");
  if (!order.plan_hash || planHashOf(plan).toLowerCase() !== order.plan_hash.toLowerCase() || plan.planHash.toLowerCase() !== order.plan_hash.toLowerCase()) {
    throw new PermanentJobError("stored plan does not match the plan hash recorded at funding");
  }
  return plan;
}

async function loadGraph(sql: Sql, order: ExecOrderRow): Promise<WorkflowGraph> {
  if (!order.workflow_version_id) throw new PermanentJobError("order has no workflow version");
  const rows = await sql<{ graph: WorkflowGraph; published_at: Date | null }[]>`
    select graph, published_at from workflow_versions where id = ${order.workflow_version_id}
  `;
  const row = rows[0];
  if (!row?.published_at) throw new PermanentJobError("workflow version is not published");
  assertWorkflowGraph(row.graph);
  return row.graph;
}

export async function checkGrant(sql: Sql, order: ExecOrderRow, plan: StoredPlan): Promise<{ id: string }> {
  const rows = await sql<{ id: string; max_per_action: string; aggregate_cap: string; spent: string }[]>`
    select id, max_per_action, aggregate_cap, spent from agent_grants
    where org_id = ${order.org_id}
      and lower(agent_address) = lower(${order.agent_address ?? ""})
      and chain_id = ${order.chain_id}
      and revoked_at is null
      and expiry > now()
    order by created_at desc
  `;
  const need = BigInt(order.max_provider_cost);
  const grant = rows.find((g) => BigInt(g.max_per_action) >= BigInt(plan.maxPerAction) && BigInt(g.aggregate_cap) - BigInt(g.spent) >= need);
  if (!grant) throw new PermanentJobError("no active agent grant covers this order (revoked, expired, or over its caps)");
  return grant;
}

/** Order must be live on chain, not revoked, and its on-chain terms must equal what the platform planned. */
export async function checkChain(deps: ExecutorDeps, order: ExecOrderRow, plan: StoredPlan) {
  const orderId = order.order_key as Hex;
  const onchain = await deps.chain.readOrder(orderId);
  const t = onchain.terms;
  const problems: string[] = [];
  if (onchain.status === "None") problems.push("order does not exist on chain");
  if (onchain.agentRevoked) problems.push("payer revoked the agent");
  if (getAddress(t.agent) !== deps.chain.agent) problems.push("worker signer is not the order agent");
  if (order.agent_address && getAddress(order.agent_address) !== getAddress(t.agent)) problems.push("agent differs from the platform record");
  if (t.grossPrice !== BigInt(order.gross)) problems.push("gross differs");
  if (t.maxProviderCost !== BigInt(order.max_provider_cost)) problems.push("provider budget differs");
  if (t.platformFee !== BigInt(order.fee)) problems.push("fee differs");
  if (t.minMarginBps !== Number(order.min_margin_bps)) problems.push("margin differs");
  if (t.workflowHash.toLowerCase() !== plan.workflowHash.toLowerCase()) problems.push("workflow hash differs");
  if (order.recipients_hash && t.recipientsHash.toLowerCase() !== order.recipients_hash.toLowerCase()) problems.push("recipient caps differ");
  if (t.maxPerAction < BigInt(plan.maxPerAction)) problems.push("per-action limit below plan");
  if (problems.length) throw new PermanentJobError(`on-chain order rejected: ${problems.join("; ")}`);
  return onchain;
}

async function ensureRun(sql: Sql, order: ExecOrderRow): Promise<string> {
  const inserted = await sql<{ id: string }[]>`
    insert into workflow_runs (order_id, version_id, mode, status)
    values (${order.id}, ${order.workflow_version_id}, 'live', 'running')
    on conflict (order_id, mode) do update set status = workflow_runs.status
    returning id
  `;
  return inserted[0]!.id;
}

async function stepFor(sql: Sql, runId: string, nodeId: string): Promise<StepRow> {
  await sql`insert into workflow_steps (run_id, node_id, status) values (${runId}, ${nodeId}, 'pending') on conflict (run_id, node_id) do nothing`;
  const rows = await sql<StepRow[]>`
    select id, node_id, status, attempts, output, receipt, recipient, cost, provider_key from workflow_steps where run_id = ${runId} and node_id = ${nodeId}
  `;
  return rows[0]!;
}

async function updateStep(sql: Sql, id: string, patch: Partial<{ status: string; attempts: number; output: unknown; receipt: unknown; recipient: string; cost: string; provider_key: string; quote_nonce: string; output_hash: string; detail: unknown }>) {
  await sql`
    update workflow_steps set
      status = coalesce(${patch.status ?? null}, status),
      attempts = coalesce(${patch.attempts ?? null}, attempts),
      output = coalesce(${patch.output === undefined ? null : sql.json(toJson(patch.output))}, output),
      receipt = coalesce(${patch.receipt === undefined ? null : sql.json(toJson(patch.receipt))}, receipt),
      recipient = coalesce(${patch.recipient ?? null}, recipient),
      cost = coalesce(${patch.cost ?? null}, cost),
      provider_key = coalesce(${patch.provider_key ?? null}, provider_key),
      quote_nonce = coalesce(${patch.quote_nonce ?? null}, quote_nonce),
      output_hash = coalesce(${patch.output_hash ?? null}, output_hash),
      detail = coalesce(${patch.detail === undefined ? null : sql.json(toJson(patch.detail))}, detail),
      updated_at = now()
    where id = ${id}
  `;
}

type Attempt = { ok: true; output: unknown; receipt: SignedReceipt; quote: QuoteBody } | { ok: false; reason: string; retryable: boolean };

async function attempt(deps: ExecutorDeps, order: ExecOrderRow, plan: StoredPlan, quote: QuoteBody, inputs: Record<string, unknown>): Promise<Attempt> {
  const provider = await deps.provider(quote.providerId);
  if (!provider || !provider.active) return { ok: false, reason: "provider is not active", retryable: false };
  if (provider.payoutAddress.toLowerCase() !== quote.recipient.toLowerCase()) return { ok: false, reason: "provider payout address changed since quoting", retryable: false };
  const signature = plan.signatures[quote.nonce];
  if (!signature) return { ok: false, reason: "plan has no signature for quote", retryable: false };
  const signed: SignedQuote = { body: quote, signature };
  let response: unknown;
  try {
    response = await deps.transport.post(provider.endpoint, "/execute", { quote: signed, orderId: order.order_key, inputs });
  } catch (error) {
    if (error instanceof ProviderCallError) return { ok: false, reason: error.message, retryable: error.retryable };
    return { ok: false, reason: "provider call failed", retryable: true };
  }
  const body = response as { output?: unknown; receipt?: unknown };
  const now = (deps.nowMs ?? Date.now)();
  const check = verifyReceipt(body.receipt, body.output, {
    secret: provider.secret,
    providerId: quote.providerId,
    orderId: order.order_key,
    nodeId: quote.nodeId,
    workflowHash: plan.workflowHash,
    quoteNonce: quote.nonce,
    amount: BigInt(quote.amount),
    outputSchema: quote.outputSchema,
    now,
    maxAgeMs: 10 * 60_000,
  });
  if (!check.ok) return { ok: false, reason: `receipt rejected: ${check.reason}`, retryable: false };
  const valid = validateOutput(quote.outputSchema, body.output);
  if (!valid.ok) return { ok: false, reason: `output rejected: ${valid.reason}`, retryable: false };
  return { ok: true, output: body.output, receipt: body.receipt as SignedReceipt, quote };
}

export type ExecutionResult =
  | { state: "settlement_submitted"; txHash: Hex | null; providerCost: bigint; rows: number }
  | { state: "failed"; reason: string }
  | { state: "already"; status: string }
  | { state: "expired" };

/**
 * Runs a funded order end to end: grant + chain checks, DAG execution with verified receipts, deliverable
 * validation, settlement derived from verified charges and on-chain state, and submission. SETTLED is only ever
 * written by the indexer from a final OrderSettled log.
 */
export async function executeOrder(deps: ExecutorDeps, order: ExecOrderRow): Promise<ExecutionResult> {
  const { sql } = deps;
  if (["SETTLED", "REFUNDED", "PARTIAL_COST_INCURRED", "CANCELLED", "FAILED", "REFUND_PENDING"].includes(order.status)) {
    return { state: "already", status: order.status };
  }
  if (order.ledger !== "aevum") throw new PermanentJobError("only aevum-ledger orders execute on chain");
  if (order.chain_id !== deps.chain.chainId) throw new PermanentJobError("order chain differs from the worker chain");
  if (!isHex(order.order_key) || order.order_key.length !== 66) throw new PermanentJobError("order key is not bytes32");
  if (!order.agent_address || !isAddress(order.agent_address)) throw new PermanentJobError("order has no agent");
  const plan = parsePlan(order);
  const graph = await loadGraph(sql, order);
  await checkGrant(sql, order, plan);
  const onchain = await checkChain(deps, order, plan);
  if (onchain.status === "Settled" || onchain.status === "Refunded" || onchain.status === "Partial") {
    return { state: "already", status: onchain.status };
  }
  if (!ESCROW_RUNNABLE.has(onchain.status)) throw new PermanentJobError(`escrow status ${onchain.status} is not runnable`);
  const chainNow = await deps.chain.now();
  if (onchain.terms.expiry <= chainNow + 120n) {
    return { state: "expired" };
  }

  if (order.status === "FUNDED") await appTransition(sql, order, "RUNNING", { intent: "execute" });
  if (order.status === "RETRY_WAIT") await appTransition(sql, order, "RUNNING", { intent: "resume" });

  const runId = await ensureRun(sql, order);
  const outputs: Record<string, unknown> = {};
  const verified: { nodeId: string; recipient: Address; amount: bigint; receipt: SignedReceipt }[] = [];
  const selections = new Map(plan.selections.map((s) => [s.nodeId, s]));
  const maxPrimary = deps.maxPrimaryAttempts ?? 2;

  if (order.status === "RUNNING") {
    for (const node of executionOrder(graph)) {
      if (node.type !== "execute") continue;
      const selection = selections.get(node.id);
      if (!selection) throw new PermanentJobError(`plan has no selection for node ${node.id}`);
      const step = await stepFor(sql, runId, node.id);
      if (step.status === "verified" && step.receipt && step.recipient && step.cost) {
        outputs[node.id] = step.output;
        verified.push({ nodeId: node.id, recipient: getAddress(step.recipient), amount: BigInt(step.cost), receipt: step.receipt });
        continue;
      }
      const inputs: Record<string, unknown> = {};
      for (const [id, value] of Object.entries(outputs)) inputs[id] = value;
      let result: Attempt | null = null;
      let used = selection.primary;
      if (step.status !== "primary_failed") {
        result = await attempt(deps, order, plan, selection.primary, inputs);
        const attempts = step.attempts + 1;
        if (!result.ok) {
          const exhausted = !result.retryable || attempts >= maxPrimary;
          await updateStep(sql, step.id, { attempts, status: exhausted ? "primary_failed" : "retry", detail: { primaryError: result.reason } });
          if (!exhausted) throw new Error(`node ${node.id}: ${result.reason} (will retry)`);
        }
      }
      if (!result || !result.ok) {
        if (!selection.fallback) {
          await updateStep(sql, step.id, { status: "failed" });
          return await failOrder(sql, order, `node ${node.id} failed and has no budget-safe fallback`);
        }
        used = selection.fallback;
        result = await attempt(deps, order, plan, selection.fallback, inputs);
        if (!result.ok) {
          await updateStep(sql, step.id, { status: "failed", detail: { fallbackError: result.reason } });
          if (result.retryable) throw new Error(`fallback for ${node.id}: ${result.reason} (will retry)`);
          return await failOrder(sql, order, `node ${node.id}: primary and fallback both failed verification`);
        }
      }
      await updateStep(sql, step.id, {
        status: "verified",
        output: result.output,
        receipt: result.receipt,
        recipient: getAddress(used.recipient),
        cost: used.amount,
        provider_key: used.providerId,
        quote_nonce: used.nonce,
        output_hash: result.receipt.body.outputHash,
        detail: { role: used === selection.primary ? "primary" : "fallback" },
      });
      outputs[node.id] = result.output;
      verified.push({ nodeId: node.id, recipient: getAddress(used.recipient), amount: BigInt(used.amount), receipt: result.receipt });
    }

    // Deliverable = output of the last paid node feeding validate/deliver. Validate it again before delivery.
    const paid = executionOrder(graph).filter((n) => n.type === "execute");
    const last = paid[paid.length - 1]!;
    const deliverable = outputs[last.id];
    const valid = validateOutput(last.outputSchema!, deliverable);
    if (!valid.ok) return await failOrder(sql, order, `deliverable failed validation: ${valid.reason}`);
    const outputHash = sha256Hex(canonicalJson(deliverable));
    const receiptHash = sha256Hex(canonicalJson(verified.map((v) => ({ nodeId: v.nodeId, digest: receiptDigest(v.receipt) }))));
    await sql`
      update orders set deliverable = ${sql.json(toJson(deliverable))}, output_hash = ${outputHash}, receipt_hash = ${receiptHash}, updated_at = now()
      where id = ${order.id}
    `;
    await sql`update workflow_runs set status = 'delivered', output = ${sql.json(toJson(deliverable))} where id = ${runId}`;
    await appTransition(sql, order, "DELIVERY_VERIFIED", { outputHash, receiptHash, nodes: verified.map((v) => v.nodeId) });
  }

  // Settlement: recompute from persisted verified steps (idempotent across retries) and fresh chain state.
  const steps = await sql<StepRow[]>`
    select id, node_id, status, attempts, output, receipt, recipient, cost, provider_key from workflow_steps where run_id = ${runId} and status = 'verified'
  `;
  const hashes = await sql<{ output_hash: string | null; receipt_hash: string | null }[]>`select output_hash, receipt_hash from orders where id = ${order.id}`;
  const outputHash = hashes[0]?.output_hash as Hex | null;
  const receiptHash = hashes[0]?.receipt_hash as Hex | null;
  if (!outputHash || !receiptHash) throw new PermanentJobError("delivery hashes missing");
  const fresh = await deps.chain.readOrder(order.order_key as Hex);
  const t = fresh.terms;
  const terms: FundedTerms = {
    gross: t.grossPrice,
    maxProviderCost: t.maxProviderCost,
    fee: t.platformFee,
    minMarginBps: BigInt(t.minMarginBps),
    merchant: t.merchant,
    feeRecipient: t.feeRecipient,
    payer: t.payer,
    caps: Object.entries(fresh.caps).map(([account, cap]) => ({ account: account as `0x${string}`, cap })),
  };
  let settlement;
  try {
    settlement = deriveSettlement(
      terms,
      { spent: fresh.spent, refunded: fresh.refunded, reserved: fresh.reserved, paidTo: Object.fromEntries(Object.entries(fresh.paidTo).filter(([, v]) => v > 0n)) },
      steps.map((s) => ({ recipient: getAddress(s.recipient!), amount: BigInt(s.cost!) })),
    );
  } catch (error) {
    if (error instanceof SettlementError) return await failOrder(sql, order, `settlement rejected before signing: ${error.message}`);
    throw error;
  }
  if (order.status === "DELIVERY_VERIFIED") {
    await sql.begin(async (tx) => {
      const grant = await checkGrant(tx as unknown as Sql, order, plan);
      await tx`update agent_grants set spent = spent + ${settlement.providerCost.toString()} where id = ${grant.id}`;
    });
    await appTransition(sql, order, "SETTLEMENT_SUBMITTED", { providerCost: settlement.providerCost.toString(), rows: settlement.rows.length });
  }
  const data = settleCalldata(order.order_key as Hex, settlement.rows, settlement.refundAmount, outputHash, receiptHash);
  const outcome = await deps.chain.send(`settle:${order.order_key}`, data, order.order_key as Hex);
  if (outcome.state === "reverted") return await failOrder(sql, order, "settlement transaction reverted");
  await sql`update orders set tx_settle = coalesce(tx_settle, ${outcome.txHash}) where id = ${order.id}`;
  return { state: "settlement_submitted", txHash: outcome.txHash, providerCost: settlement.providerCost, rows: settlement.rows.length };
}

async function failOrder(sql: Sql, order: ExecOrderRow, reason: string): Promise<ExecutionResult> {
  if (order.status === "RUNNING" || order.status === "DELIVERY_VERIFIED" || order.status === "SETTLEMENT_SUBMITTED") {
    await appTransition(sql, order, "FAILED", { reason });
  }
  if (order.status === "FAILED") await appTransition(sql, order, "REFUND_PENDING", { reason, refund: "payer may refund now; anyone may refund after expiry" });
  return { state: "failed", reason };
}
