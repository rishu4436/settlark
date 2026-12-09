import { keccak256, stringToBytes, type Hex, type PublicClient } from "viem";
import type { WatchedContract } from "./abi.js";
import { FINALITY_BLOCKS } from "./abi.js";
import type { Sql } from "./db.js";
import { enqueueJob } from "./jobs.js";
import { applyChainStatus, type OrderRow } from "./orders.js";
import type { StoredEvent, VerifiedLog } from "./verifyLog.js";
import { verifyStoredLog } from "./verifyLog.js";
import { contractAbi } from "./indexer.js";
import { queueOrgWebhook } from "./webhooks.js";

async function mark(sql: Sql, id: string, patch: Record<string, string>): Promise<void> {
  await sql`update chain_events set payload = payload || ${sql.json(patch)} where id = ${id}`;
}

async function orderByKey(sql: Sql, orderKey: string): Promise<OrderRow | null> {
  const rows = await sql<OrderRow[]>`
    select id, status, ledger, gross, max_provider_cost, fee, min_margin_bps, chain_id, order_key, plan, payer_address, agent_address, org_id
    from orders
    where lower(order_key) = lower(${orderKey})
    limit 1
  `;
  return rows[0] ?? null;
}

async function applyVerified(sql: Sql, log: VerifiedLog, stored: StoredEvent): Promise<{ matched: boolean; orgId: string | null }> {
  const hash = log.transactionHash;
  const detail = { txHash: hash, logIndex: log.logIndex, blockNumber: log.blockNumber.toString(), source: "eth_getLogs" };
  void stored;
  if (log.eventName === "Paid") {
    const paymentId = String(log.args.paymentId ?? "");
    const invoices = await sql`
      update invoices
      set status = 'paid', paid_at = now(), tx_hash = ${hash}
      where lower(payment_id) = lower(${paymentId}) and status <> 'paid'
      returning id
    `;
    const checkouts = await sql`
      update checkouts
      set status = 'paid', tx_hash = ${hash}
      where lower(payment_id) = lower(${paymentId}) and status <> 'paid'
      returning id
    `;
    const orgs = await sql<{ org_id: string }[]>`
      select org_id from checkouts where lower(payment_id) = lower(${paymentId})
      union all
      select org_id from invoices where lower(payment_id) = lower(${paymentId})
      limit 1
    `;
    return { matched: invoices.length + checkouts.length > 0, orgId: orgs[0]?.org_id ?? null };
  }
  if (log.eventName === "OrderFunded" || log.eventName === "OrderSettled" || log.eventName === "OrderRefunded") {
    const order = await orderByKey(sql, String(log.args.orderId ?? ""));
    if (!order) return { matched: false, orgId: null };
    const target = log.eventName === "OrderFunded" ? "FUNDED" : log.eventName === "OrderSettled" ? "SETTLED" : BigInt(String(log.args.spentKept ?? "0")) > 0n ? "PARTIAL_COST_INCURRED" : "REFUNDED";
    const result = await applyChainStatus(sql, order, target, detail);
    if (result !== "blocked") {
      if (target === "FUNDED") await sql`update orders set tx_fund = ${hash} where id = ${order.id} and tx_fund is null`;
      if (target === "SETTLED") await sql`update orders set tx_settle = ${hash} where id = ${order.id} and tx_settle is null`;
      if (target === "REFUNDED" || target === "PARTIAL_COST_INCURRED") {
        await sql`update orders set tx_refund = ${hash} where id = ${order.id} and tx_refund is null`;
      }
    }
    return { matched: result !== "blocked", orgId: order.org_id };
  }
  if (log.eventName === "Charged") {
    const nextDue = Number(log.args.nextDue ?? 0);
    const updated = await sql`
      update subscriptions
      set charged = ${String(log.args.chargedTotal ?? "0")},
          next_due = ${Number.isFinite(nextDue) ? new Date(nextDue * 1000) : null}
      where lower(sub_key) = lower(${String(log.args.subId ?? "")})
      returning id
    `;
    const org = await sql<{ org_id: string }[]>`
      select org_id from subscriptions where lower(sub_key) = lower(${String(log.args.subId ?? "")}) limit 1
    `;
    return { matched: updated.length > 0, orgId: org[0]?.org_id ?? null };
  }
  if (log.eventName === "BatchExecuted") {
    const batchId = String(log.args.batchId ?? "").toLowerCase();
    const batches = await sql<{ id: string; status: string }[]>`
      select id, status from payroll_batches
      where status in ('approved', 'submitted', 'executed')
      order by created_at desc
      limit 100
    `;
    const match = batches.find((batch) => keccak256(stringToBytes(batch.id)).toLowerCase() === batchId);
    if (!match) return { matched: false, orgId: null };
    await sql`update payroll_batches set status = 'executed', tx_hash = ${hash} where id = ${match.id}`;
    await sql`update payroll_rows set status = 'executed', tx_hash = ${hash} where batch_id = ${match.id}`;
    const org = await sql<{ org_id: string }[]>`select org_id from payroll_batches where id = ${match.id}`;
    return { matched: true, orgId: org[0]?.org_id ?? null };
  }
  if (log.eventName === "Claimed") {
    const updated = await sql`
      update claim_links set status = 'claimed', tx_hash = ${hash}
      where lower(claim_key) = lower(${String(log.args.claimId ?? "")})
      returning id
    `;
    const org = await sql<{ org_id: string }[]>`
      select org_id from claim_links where lower(claim_key) = lower(${String(log.args.claimId ?? "")}) limit 1
    `;
    return { matched: updated.length > 0, orgId: org[0]?.org_id ?? null };
  }
  return { matched: false, orgId: null };
}

async function enqueueReward(sql: Sql, stored: StoredEvent): Promise<void> {
  if (stored.event_name !== "OrderSettled" && stored.event_name !== "Paid") return;
  await enqueueJob(sql, "reward", `reward:${stored.chain_id}:${stored.tx_hash}:${stored.log_index}`, { chainEventId: stored.id });
}

export async function applyFinalEvents(sql: Sql, client: PublicClient, chainId: number, contracts: WatchedContract[]): Promise<number> {
  const head = await client.getBlockNumber();
  const finalBlock = head >= FINALITY_BLOCKS ? Number(head - FINALITY_BLOCKS) : -1;
  const rows = await sql<StoredEvent[]>`
    select id, chain_id, contract, tx_hash, log_index, block_number, block_hash, event_name, removed, created_at
    from chain_events
    where chain_id = ${chainId}
      and removed = false
      and block_number <= ${finalBlock}
      and payload->>'effectsAppliedAt' is null
      and (
        payload->>'effectsCheckedAt' is null
        or (payload->>'effectsCheckedAt')::timestamptz < now() - interval '2 minutes'
      )
    order by block_number asc, log_index asc
    limit 20
  `;
  let applied = 0;
  for (const row of rows) {
    const abi = contractAbi(contracts, row.contract);
    if (!abi) {
      await mark(sql, row.id, { effectsCheckedAt: new Date().toISOString() });
      continue;
    }
    const verified = await verifyStoredLog(client, abi, row, head);
    if (!verified) {
      await mark(sql, row.id, { effectsCheckedAt: new Date().toISOString() });
      continue;
    }
    const appliedEvent = await applyVerified(sql, verified, row);
    if (verified.eventName === "OrderSettled" || verified.eventName === "Paid") {
      await enqueueReward(sql, { ...row, event_name: verified.eventName });
      if (appliedEvent.orgId) {
        await queueOrgWebhook(sql, appliedEvent.orgId, `${row.chain_id}:${row.tx_hash}:${row.log_index}`, {
          type: "payment.confirmed",
          chainId: row.chain_id,
          txHash: verified.transactionHash,
          logIndex: verified.logIndex,
          event: verified.eventName,
        });
      }
    }
    const matched = appliedEvent.matched;
    if (matched || verified.eventName === "Undecoded") {
      await mark(sql, row.id, { effectsAppliedAt: new Date().toISOString() });
      if (matched) applied += 1;
    } else {
      const created = new Date(row.created_at).getTime();
      if (Date.now() - created > 24 * 60 * 60 * 1000) {
        await mark(sql, row.id, { effectsAppliedAt: new Date().toISOString(), effectsNote: "no matching record" });
      } else {
        await mark(sql, row.id, { effectsCheckedAt: new Date().toISOString() });
      }
    }
  }
  return applied;
}

export async function enqueueAgentOrders(sql: Sql): Promise<void> {
  const rows = await sql<{ id: string }[]>`
    select id from orders where status = 'FUNDED' and ledger = 'aevum' order by updated_at asc limit 20
  `;
  for (const row of rows) await enqueueJob(sql, "agent_settle", `agent:${row.id}`, { orderId: row.id });
}

export async function enqueueFlaggedWork(sql: Sql, payroll: boolean, subscription: boolean): Promise<void> {
  if (payroll) {
    const batches = await sql<{ id: string }[]>`
      select id from payroll_batches where status = 'approved' order by created_at asc limit 20
    `;
    for (const batch of batches) await enqueueJob(sql, "payroll", `payroll:${batch.id}`, { batchId: batch.id });
  }
  if (subscription) {
    const subs = await sql<{ id: string }[]>`
      select id from subscriptions
      where active = true and (next_due is null or next_due <= now())
      order by created_at asc
      limit 20
    `;
    for (const sub of subs) await enqueueJob(sql, "subscription", `subscription:${sub.id}`, { subscriptionId: sub.id });
  }
}

export type { Hex };
