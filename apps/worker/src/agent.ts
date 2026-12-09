import { encodeFunctionData, getAddress, isAddress, isHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { escrowAbi } from "@settlark/chain";
import { requireSigner, submitLegacyCall } from "./chainTx.js";
import type { Sql } from "./db.js";
import type { Env } from "./env.js";
import { PermanentJobError } from "./errors.js";
import type { JobRow } from "./jobs.js";
import { jobPayload } from "./jobs.js";
import { appTransition, type OrderRow } from "./orders.js";
import { settlementFromPlan } from "./plan.js";

export async function handleAgent(sql: Sql, env: Env, job: JobRow): Promise<string> {
  const orderId = jobPayload(job).orderId;
  if (typeof orderId !== "string") throw new PermanentJobError("agent job has no order");
  const rows = await sql<OrderRow[]>`
    select id, status, ledger, gross, max_provider_cost, fee, min_margin_bps, chain_id, order_key, plan, payer_address, agent_address, org_id
    from orders where id = ${orderId}
  `;
  const order = rows[0];
  if (!order) throw new PermanentJobError("order not found");
  if (order.ledger !== "aevum") throw new PermanentJobError("agent runner only settles aevum ledger orders");
  if (order.chain_id !== env.chainId) throw new PermanentJobError("order chain does not match CHAIN_ID");
  if (order.status === "SETTLED" || order.status === "REFUNDED") return `order already ${order.status}`;
  const key = requireSigner(env, order.chain_id);
  if (!env.escrow) throw new PermanentJobError("ESCROW_ADDRESS is not configured");
  if (!order.agent_address || !isAddress(order.agent_address)) throw new PermanentJobError("order has no agent address");
  const signer = privateKeyToAccount(key).address;
  if (getAddress(order.agent_address) !== signer) throw new PermanentJobError("signer is not the order agent");
  const plan = settlementFromPlan(order);
  if (!isHex(order.order_key) || order.order_key.length !== 66) throw new PermanentJobError("order key is not bytes32");
  const orderKey = order.order_key as Hex;
  const data = encodeFunctionData({
    abi: escrowAbi,
    functionName: "settle",
    args: [orderKey, plan.rows.map((row) => ({ recipient: row.recipient, amount: row.amount, kind: row.kind })), plan.refundAmount, plan.deliveryHash],
  });
  if (order.status === "FUNDED") await appTransition(sql, order, "RUNNING", { intent: "settle" });
  if (order.status === "RUNNING") await appTransition(sql, order, "DELIVERY_VERIFIED", { intent: "settle" });
  if (order.status === "DELIVERY_VERIFIED") await appTransition(sql, order, "SETTLEMENT_SUBMITTED", { intent: "settle" });
  if (order.status !== "SETTLEMENT_SUBMITTED" && order.status !== "RETRY_WAIT") {
    throw new PermanentJobError(`cannot settle from ${order.status}`);
  }
  const outcome = await submitLegacyCall(sql, env, {
    chainId: order.chain_id,
    intentKey: `settle:${order.order_key}`,
    to: env.escrow,
    data,
    escrowOrder: orderKey,
    payload: {
      kind: "escrow.settle",
      orderId: order.id,
      rows: plan.rows.map((row) => ({ recipient: row.recipient, amount: row.amount.toString(), kind: row.kind })),
      refundAmount: plan.refundAmount.toString(),
      deliveryHash: plan.deliveryHash,
    },
  });
  if (outcome.state === "reverted") throw new PermanentJobError("settlement transaction reverted");
  if (outcome.state === "confirmed" || outcome.state === "observed") return "settlement observed; indexer records the order status";
  throw new Error("receipt missing; nonce and on-chain status were reconciled");
}
