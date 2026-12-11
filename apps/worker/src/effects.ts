import { type Hex, type PublicClient } from "viem";
import { verifyEvent } from "@settlark/core";
import type { WatchedContract } from "./abi.js";
import { FINALITY_BLOCKS } from "./abi.js";
import { toJson, type Sql } from "./db.js";
import { enqueueJob } from "./jobs.js";
import { applyChainStatus, type OrderRow } from "./orders.js";
import { finalizeGrantReservation } from "./grant-reservations.js";
import type { StoredEvent, VerifiedLog } from "./verifyLog.js";
import { verifyStoredLog } from "./verifyLog.js";
import { contractAbi } from "./indexer.js";
import { queueOrgWebhook } from "./webhooks.js";
import { awardFirstIssuedInvoice } from "./rewards.js";

async function mark(sql: Sql, id: string, patch: Record<string, string>): Promise<void> {
  await sql`update chain_events set payload = payload || ${sql.json(patch)} where id = ${id}`;
}

type EffectOrder = OrderRow & { plan: unknown; output_hash: string | null; receipt_hash: string | null; workflow_hash: string | null };

async function orderByKey(sql: Sql, orderKey: string): Promise<EffectOrder | null> {
  const rows = await sql<EffectOrder[]>`
    select id, status, ledger, gross, max_provider_cost, fee, min_margin_bps, chain_id, order_key, plan, payer_address, agent_address, org_id,
      output_hash, receipt_hash, workflow_hash
    from orders
    where lower(order_key) = lower(${orderKey})
    limit 1
  `;
  return rows[0] ?? null;
}

type Applied = { matched: boolean; orgId: string | null; mismatch?: string[] };

function mismatch(result: ReturnType<typeof verifyEvent>, orgId: string | null): Applied | null {
  return result.ok ? null : { matched: false, orgId, mismatch: result.mismatches };
}

/** Escrow terms the platform asked the payer to fund (stored server-side at plan acceptance). */
function plannedTerms(order: EffectOrder): Record<string, string> | null {
  const plan = order.plan as { escrow?: { terms?: Record<string, string> } } | null;
  return plan?.escrow?.terms ?? null;
}

/**
 * Applies a FINAL, decoded log only when every business field matches the platform record. A valid event for a
 * different amount, merchant, payer, terms hash or row set is recorded as a mismatch and changes nothing.
 */
export async function applyVerified(sql: Sql, log: VerifiedLog, chain: { chainId: number; escrow: string | null }): Promise<Applied> {
  const hash = log.transactionHash;
  const detail = { txHash: hash, logIndex: log.logIndex, blockNumber: log.blockNumber.toString(), source: "eth_getLogs" };
  const decoded = { eventName: log.eventName, args: log.args };
  if (log.eventName === "Paid") {
    const paymentId = String(log.args.paymentId ?? "");
    const targets = await sql<{ kind: string; id: string; org_id: string; amount: string; recipient: string; terms_hash: string | null; status: string; chain_id: number }[]>`
      select 'invoice' as kind, id, org_id, amount::text, recipient, terms_hash, status, chain_id from invoices where lower(payment_id) = lower(${paymentId})
      union all
      select 'checkout' as kind, id, org_id, amount::text, recipient, terms_hash, status, chain_id from checkouts where lower(payment_id) = lower(${paymentId})
    `;
    if (targets.length !== 1) return { matched: false, orgId: null, mismatch: [targets.length ? "payment id is ambiguous" : "no payment record"] };
    const target = targets[0]!;
    if (target.chain_id !== chain.chainId) return { matched: false, orgId: target.org_id, mismatch: ["chain differs"] };
    if (!target.terms_hash) return { matched: false, orgId: target.org_id, mismatch: ["payment record has no terms hash"] };
    const bad = mismatch(
      verifyEvent(decoded, { event: "Paid", paymentId: paymentId as Hex, merchant: target.recipient, amount: BigInt(target.amount), termsHash: target.terms_hash as Hex }),
      target.org_id,
    );
    if (bad) return bad;
    if (target.kind === "invoice") {
      // Attribution: store the wallet that actually paid (from the event), separately from the billed payer. A bound
      // invoice paid by any other wallet is impossible on chain (UnexpectedPayer) and is recorded as a mismatch here.
      const actualPayer = String(log.args.payer ?? "");
      const bound = await sql<{ expected_payer: string | null }[]>`select expected_payer from invoices where id = ${target.id}`;
      const expected = bound[0]?.expected_payer;
      if (expected && expected.toLowerCase() !== actualPayer.toLowerCase()) return { matched: false, orgId: target.org_id, mismatch: ["payer differs from the bound payer"] };
      await sql`
        update invoices
        set status = 'paid', paid_at = coalesce(paid_at, now()), tx_hash = coalesce(tx_hash, ${hash}), paid_by_address = ${actualPayer}, pending_pay_tx_hash = null
        where id = ${target.id} and (status <> 'paid' or tx_hash is null or paid_by_address is null)
      `;
    } else {
      await sql`update checkouts set status = 'paid', tx_hash = ${hash} where id = ${target.id} and status <> 'paid'`;
    }
    return { matched: true, orgId: target.org_id };
  }
  if (log.eventName === "InvoiceCreated") {
    // Publication observed on chain: a draft/publishing invoice becomes issued only if every term matches the record.
    const paymentId = String(log.args.paymentId ?? "");
    const rows = await sql<{ id: string; org_id: string; status: string; amount: string; terms_hash: string | null; creator_address: string | null; expected_payer: string | null; chain_id: number }[]>`
      select id, org_id, status, amount::text, terms_hash, creator_address, expected_payer, chain_id from invoices where lower(payment_id) = lower(${paymentId})
    `;
    const inv = rows[0];
    if (!inv) return { matched: false, orgId: null };
    if (inv.chain_id !== chain.chainId) return { matched: false, orgId: inv.org_id, mismatch: ["chain differs"] };
    const problems: string[] = [];
    if (!inv.creator_address || String(log.args.merchant ?? "").toLowerCase() !== inv.creator_address.toLowerCase()) problems.push("merchant differs");
    if (String(log.args.amount ?? "") !== inv.amount) problems.push("amount differs");
    if (!inv.terms_hash || String(log.args.termsHash ?? "").toLowerCase() !== inv.terms_hash.toLowerCase()) problems.push("terms differ");
    const bound = (inv.expected_payer ?? "0x0000000000000000000000000000000000000000").toLowerCase();
    if (String(log.args.expectedPayer ?? "").toLowerCase() !== bound) problems.push("payer binding differs");
    if (problems.length) return { matched: false, orgId: inv.org_id, mismatch: problems };
    const issued = await sql<{ id: string }[]>`update invoices set status = 'issued', issued_at = coalesce(issued_at, now()), last_sync_error = null where id = ${inv.id} and status in ('draft', 'publishing') returning id`;
    // Rewards must never block applying a verified chain event.
    if (issued.length > 0) await awardFirstIssuedInvoice(sql, inv.id).catch(() => null);
    return { matched: true, orgId: inv.org_id };
  }
  if (log.eventName === "Cancelled") {
    const paymentId = String(log.args.paymentId ?? "");
    const rows = await sql<{ id: string; org_id: string; creator_address: string | null; recipient: string }[]>`
      select id, org_id, creator_address, recipient from invoices where lower(payment_id) = lower(${paymentId})
    `;
    const inv = rows[0];
    if (!inv) return { matched: false, orgId: null };
    const merchant = (inv.creator_address ?? inv.recipient).toLowerCase();
    if (String(log.args.merchant ?? "").toLowerCase() !== merchant) return { matched: false, orgId: inv.org_id, mismatch: ["merchant differs"] };
    await sql`
      update invoices set status = 'cancelled', cancel_tx_hash = coalesce(cancel_tx_hash, ${hash}), issued_at = coalesce(issued_at, now())
      where id = ${inv.id} and status in ('draft', 'publishing', 'issued', 'cancelling')
    `;
    return { matched: true, orgId: inv.org_id };
  }
  if (log.eventName === "OrderOpened" || log.eventName === "Reserved" || log.eventName === "Spent" || log.eventName === "ReserveReleased" || log.eventName === "AgentRevoked") {
    const order = await orderByKey(sql, String(log.args.orderId ?? ""));
    if (!order) return { matched: false, orgId: null };
    await sql`insert into order_events (order_id, status, source, detail) values (${order.id}, ${order.status}, 'chain', ${sql.json(toJson({ ...detail, event: log.eventName, args: log.args }))})`;
    return { matched: true, orgId: order.org_id };
  }
  if (log.eventName === "OrderFunded" || log.eventName === "OrderSettled" || log.eventName === "OrderRefunded") {
    const order = await orderByKey(sql, String(log.args.orderId ?? ""));
    if (!order) return { matched: false, orgId: null };
    if (order.chain_id !== chain.chainId) return { matched: false, orgId: order.org_id, mismatch: ["chain differs"] };
    if (log.eventName === "OrderFunded") {
      const planned = plannedTerms(order);
      if (!planned) return { matched: false, orgId: order.org_id, mismatch: ["order has no planned escrow terms"] };
      const bad = mismatch(
        verifyEvent(decoded, {
          event: "OrderFunded",
          orderId: order.order_key as Hex,
          payer: planned.payer!,
          merchant: planned.merchant!,
          agent: planned.agent!,
          grossPrice: BigInt(order.gross),
          maxProviderCost: BigInt(order.max_provider_cost),
          platformFee: BigInt(order.fee),
          minMarginBps: Number(order.min_margin_bps),
          expiry: BigInt(planned.expiry!),
          policyVersion: BigInt(planned.policyVersion!),
          workflowHash: planned.workflowHash as Hex,
        }),
        order.org_id,
      );
      if (bad) return bad;
    }
    if (log.eventName === "OrderSettled") {
      // The escrow derives deliveryHash from (orderId, outputHash, receiptHash); we compare those inputs directly.
      const bad = mismatch(
        verifyEvent(decoded, { event: "OrderSettled", orderId: order.order_key as Hex, maxProviderCost: BigInt(order.max_provider_cost), platformFee: BigInt(order.fee) }),
        order.org_id,
      );
      if (bad) return bad;
      if (order.output_hash && String(log.args.outputHash ?? "").toLowerCase() !== order.output_hash.toLowerCase()) {
        return { matched: false, orgId: order.org_id, mismatch: ["settled output hash differs from the verified deliverable"] };
      }
      if (order.receipt_hash && String(log.args.receiptHash ?? "").toLowerCase() !== order.receipt_hash.toLowerCase()) {
        return { matched: false, orgId: order.org_id, mismatch: ["settled receipt hash differs from the verified receipts"] };
      }
    }
    if (log.eventName === "OrderRefunded" && order.payer_address && String(log.args.payer ?? "").toLowerCase() !== order.payer_address.toLowerCase()) {
      return { matched: false, orgId: order.org_id, mismatch: ["refund payer differs"] };
    }
    const target = log.eventName === "OrderFunded" ? "FUNDED" : log.eventName === "OrderSettled" ? "SETTLED" : BigInt(String(log.args.spentKept ?? "0")) > 0n ? "PARTIAL_COST_INCURRED" : "REFUNDED";
    const result = await applyChainStatus(sql, order, target, detail);
    if (result !== "blocked") {
      if (target === "FUNDED") await sql`update orders set tx_fund = ${hash} where id = ${order.id} and tx_fund is null`;
      if (target === "SETTLED") {
        await finalizeGrantReservation(sql, order.id, BigInt(String(log.args.providerCost)), "settled");
        await sql`update orders set tx_settle = ${hash}, delivery_hash = ${String(log.args.deliveryHash ?? "")} where id = ${order.id}`;
      }
      if (target === "REFUNDED" || target === "PARTIAL_COST_INCURRED") {
        await finalizeGrantReservation(sql, order.id, BigInt(String(log.args.spentKept ?? "0")), "released");
        await sql`update orders set tx_refund = ${hash} where id = ${order.id} and tx_refund is null`;
      }
    }
    return { matched: result !== "blocked", orgId: order.org_id };
  }
  if (log.eventName === "Charged") {
    const subKey = String(log.args.subId ?? "");
    const subs = await sql<{ id: string; org_id: string; amount: string }[]>`select id, org_id, amount::text from subscriptions where lower(sub_key) = lower(${subKey})`;
    const sub = subs[0];
    if (!sub) return { matched: false, orgId: null };
    const bad = mismatch(verifyEvent(decoded, { event: "Charged", subId: subKey as Hex, amount: BigInt(sub.amount) }), sub.org_id);
    if (bad) return bad;
    const nextDue = Number(log.args.nextDue ?? 0);
    await sql`
      update subscriptions
      set charged = ${String(log.args.chargedTotal ?? "0")},
          next_due = ${Number.isFinite(nextDue) && nextDue > 0 ? new Date(nextDue * 1000) : null}
      where id = ${sub.id}
    `;
    return { matched: true, orgId: sub.org_id };
  }
  if (log.eventName === "BatchExecuted") {
    const batchKey = String(log.args.batchId ?? "");
    const batches = await sql<{ id: string; org_id: string; total: string; row_count: number; rows_hash: string | null; payer: string | null }[]>`
      select id, org_id, total::text, row_count, rows_hash, payer from payroll_batches
      where lower(batch_key) = lower(${batchKey}) and status in ('approved', 'submitted', 'executed')
    `;
    const batch = batches[0];
    if (!batch || !batch.rows_hash) return { matched: false, orgId: null };
    const payer = batch.payer ?? String(log.args.payer ?? "");
    const bad = mismatch(
      verifyEvent(decoded, { event: "BatchExecuted", batchId: batchKey as Hex, payer, total: BigInt(batch.total), rows: batch.row_count, rowsHash: batch.rows_hash as Hex }),
      batch.org_id,
    );
    if (bad) return bad;
    await sql`update payroll_batches set status = 'executed', tx_hash = ${hash} where id = ${batch.id}`;
    await sql`update payroll_rows set status = 'executed', tx_hash = ${hash} where batch_id = ${batch.id}`;
    return { matched: true, orgId: batch.org_id };
  }
  if (log.eventName === "Claimed") {
    const claimKey = String(log.args.claimId ?? "");
    const claims = await sql<{ id: string; org_id: string; recipient: string; amount: string }[]>`
      select id, org_id, recipient, amount::text from claim_links where lower(claim_key) = lower(${claimKey})
    `;
    const claim = claims[0];
    if (!claim) return { matched: false, orgId: null };
    const bad = mismatch(verifyEvent(decoded, { event: "Claimed", claimId: claimKey as Hex, recipient: claim.recipient, amount: BigInt(claim.amount) }), claim.org_id);
    if (bad) return bad;
    await sql`update claim_links set status = 'claimed', tx_hash = ${hash} where id = ${claim.id}`;
    return { matched: true, orgId: claim.org_id };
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
    const appliedEvent = await applyVerified(sql, verified, { chainId, escrow: contracts.find((c) => c.name === "escrow")?.address ?? null });
    if (appliedEvent.mismatch) {
      await mark(sql, row.id, { effectsAppliedAt: new Date().toISOString(), effectsNote: `business mismatch: ${appliedEvent.mismatch.join("; ")}` });
      continue;
    }
    if (appliedEvent.matched && (verified.eventName === "OrderSettled" || verified.eventName === "Paid")) {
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

/** Only funded orders with an accepted plan and a live, unrevoked grant for their agent are queued. The executor
 *  re-checks the grant, caps and on-chain state before any provider call or signature. */
export async function enqueueAgentOrders(sql: Sql): Promise<void> {
  const rows = await sql<{ id: string }[]>`
    select o.id from orders o
    where o.status in ('FUNDED', 'RUNNING', 'DELIVERY_VERIFIED', 'SETTLEMENT_SUBMITTED') and o.ledger = 'aevum' and o.plan_hash is not null
      and exists (
        select 1 from agent_grants g
        where g.org_id = o.org_id and lower(g.agent_address) = lower(o.agent_address) and g.chain_id = o.chain_id
          and g.revoked_at is null and g.expiry > now() and (g.aggregate_cap - g.spent) >= o.max_provider_cost
      )
    order by o.updated_at asc limit 20
  `;
  for (const row of rows) await enqueueJob(sql, "agent_execute", `agent:${row.id}`, { orderId: row.id });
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
