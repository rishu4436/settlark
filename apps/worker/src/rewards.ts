import { decideAward, PAYMENT_ACTIVATION_MISSIONS, reviewDecision, RULE_VERSION, type MissionKey } from "@settlark/core";
import type { PublicClient } from "viem";
import type { WatchedContract } from "./abi.js";
import type { Sql } from "./db.js";
import type { JobRow } from "./jobs.js";
import { jobPayload } from "./jobs.js";
import { awardLedger, openSeason } from "./seasons.js";
import { contractAbi } from "./indexer.js";
import type { StoredEvent } from "./verifyLog.js";
import { verifyStoredLog } from "./verifyLog.js";

const PAYMENT = new Set<string>(PAYMENT_ACTIVATION_MISSIONS);

async function counterpartyCount(sql: Sql, payer: string, merchant: string): Promise<number> {
  const rows = await sql<{ n: number }[]>`
    select count(*)::int as n from chain_events
    where removed = false
      and created_at > now() - interval '1 day'
      and lower(payload->'args'->>'payer') = lower(${payer})
      and lower(payload->'args'->>'merchant') = lower(${merchant})
  `;
  return rows[0]?.n ?? 0;
}

async function referralsLastDay(sql: Sql, userId: string): Promise<number> {
  const rows = await sql<{ n: number }[]>`
    select count(*)::int as n
    from referral_attributions a
    join referral_codes c on c.id = a.code_id
    where c.user_id = ${userId} and a.captured_at > now() - interval '1 day'
  `;
  return rows[0]?.n ?? 0;
}

export async function handleReward(sql: Sql, client: PublicClient, contracts: WatchedContract[], head: bigint, job: JobRow): Promise<string> {
  const payload = jobPayload(job);
  const id = typeof payload.chainEventId === "string" ? payload.chainEventId : "";
  if (!id) return "reward job has no chain event";
  const rows = await sql<StoredEvent[]>`
    select id, chain_id, contract, tx_hash, log_index, block_number, block_hash, event_name, removed, created_at
    from chain_events where id = ${id}
  `;
  const stored = rows[0];
  if (!stored || stored.removed) return "event removed or missing";
  const abi = contractAbi(contracts, stored.contract);
  if (!abi) return "event contract is not configured";
  const log = await verifyStoredLog(client, abi, stored, head);
  if (!log) throw new Error("event is not final on the configured RPC");
  if (log.eventName !== "Paid" && log.eventName !== "OrderSettled") return "event is not reward-bearing";

  let userId: string | null = null;
  let orderLedger: string | null = null;
  let mission: MissionKey | null = null;
  let payer = "";
  let merchant = "";
  if (log.eventName === "Paid") {
    payer = String(log.args.payer ?? "");
    merchant = String(log.args.merchant ?? "");
    const paymentId = String(log.args.paymentId ?? "");
    const checkout = await sql<{ user_id: string }[]>`
      select org.owner_id as user_id
      from checkouts c
      join organizations org on org.id = c.org_id
      where lower(c.payment_id) = lower(${paymentId})
      limit 1
    `;
    if (checkout[0]) {
      userId = checkout[0].user_id;
      mission = "first_checkout_sale";
    } else {
      const invoice = await sql<{ user_id: string }[]>`
        select org.owner_id as user_id
        from invoices i
        join organizations org on org.id = i.org_id
        where lower(i.payment_id) = lower(${paymentId})
        limit 1
      `;
      if (invoice[0]) {
        userId = invoice[0].user_id;
        mission = "first_received_payment";
      }
    }
  } else {
    const orderId = String(log.args.orderId ?? "");
    const order = await sql<{ user_id: string; ledger: string; payer_address: string | null }[]>`
      select org.owner_id as user_id, o.ledger, o.payer_address
      from orders o
      join organizations org on org.id = o.org_id
      where lower(o.order_key) = lower(${orderId})
      limit 1
    `;
    if (order[0]) {
      userId = order[0].user_id;
      orderLedger = order[0].ledger;
      mission = "first_payout";
      payer = order[0].payer_address ?? "";
    }
    const funded = await sql<{ payload: { args?: { payer?: string; merchant?: string } } }[]>`
      select payload from chain_events
      where removed = false and event_name = 'OrderFunded' and lower(payload->'args'->>'orderId') = lower(${orderId})
      limit 1
    `;
    payer = funded[0]?.payload?.args?.payer ?? payer;
    merchant = funded[0]?.payload?.args?.merchant ?? "";
  }
  if (!userId || !mission) throw new Error("no user mapped for this log yet");
  const ledger = awardLedger(stored.chain_id, orderLedger);
  const season = await openSeason(sql, ledger);
  if (ledger === "sandbox" && season.ledger === "aevum") throw new Error("Sandbox never writes the aevum season");
  if (season.ledger !== ledger) throw new Error("Season ledger mismatch");

  const prior = await sql<{ mission: string; event_key: string; status: string }[]>`
    select mission, event_key, status from points_ledger
    where user_id = ${userId} and season_id = ${season.id} and status in ('credited', 'pending')
  `;
  const eventKey = `${stored.chain_id}:${stored.tx_hash}:${stored.log_index}`;
  const decision = decideAward({
    mission,
    userId,
    eventKey,
    seasonId: season.id,
    alreadyAwardedMissions: [...new Set(prior.map((row) => row.mission as MissionKey))],
    awardsForMission: prior.filter((row) => row.mission === mission).length,
    eventAlreadyUsedForPayment: prior.some((row) => row.event_key === eventKey && PAYMENT.has(row.mission)),
  });
  if (!decision.ok) return decision.reason;
  if (decision.ruleVersion !== RULE_VERSION) throw new Error("Rule version mismatch");
  const sameOwner = payer !== "" && merchant !== "" && payer.toLowerCase() === merchant.toLowerCase();
  const risk = reviewDecision({
    sameOwnerPayment: sameOwner,
    repeatedCounterpartyCount: payer && merchant ? await counterpartyCount(sql, payer, merchant) : 0,
    referralsLastDay: await referralsLastDay(sql, userId),
    accountsFromNetworkLastHour: 0,
    loopDetected: sameOwner,
  });
  const status = risk.hold ? "pending" : "credited";
  const reason = risk.hold ? risk.reasons.join("; ") : "";
  if (risk.hold) {
    await sql`
      insert into risk_reviews (user_id, subject_type, subject_id, reasons, status)
      values (${userId}, 'reward', ${eventKey}, ${sql.json(risk.reasons)}, 'open')
    `;
  }
  const inserted = await sql<{ id: string }[]>`
    insert into points_ledger (user_id, season_id, mission, points, idempotency_key, event_key, rule_version, status, reason)
    select ${userId}, s.id, ${mission}, ${decision.points.toString()}, ${decision.idempotencyKey}, ${eventKey}, ${RULE_VERSION}, ${status}, ${reason}
    from seasons s
    where s.id = ${season.id}
      and s.ledger = ${ledger}
      and not (${ledger} = 'sandbox' and s.ledger = 'aevum')
    on conflict (idempotency_key) do nothing
    returning id
  `;
  if (inserted.length === 0) {
    const existing = await sql`select id from points_ledger where idempotency_key = ${decision.idempotencyKey}`;
    if (existing.length === 0) throw new Error("Sandbox never writes the aevum season");
    return "award already recorded";
  }
  return risk.hold ? "award held for review" : "award credited";
}

/** An invoice that was published on chain earns the workspace owner "first_issued_invoice" once (idempotent). */
export async function awardFirstIssuedInvoice(sql: Sql, invoiceId: string): Promise<string> {
  const owner = await sql<{ user_id: string }[]>`
    select org.owner_id as user_id from invoices i join organizations org on org.id = i.org_id where i.id = ${invoiceId} limit 1
  `;
  const userId = owner[0]?.user_id;
  if (!userId) return "no owner";
  const season = await openSeason(sql, "aevum");
  const prior = await sql<{ mission: string; event_key: string }[]>`
    select mission, event_key from points_ledger where user_id = ${userId} and season_id = ${season.id} and status in ('credited', 'pending')
  `;
  const eventKey = `invoice:${invoiceId}`;
  const decision = decideAward({
    mission: "first_issued_invoice",
    userId,
    eventKey,
    seasonId: season.id,
    alreadyAwardedMissions: [...new Set(prior.map((row) => row.mission as MissionKey))],
    awardsForMission: prior.filter((row) => row.mission === "first_issued_invoice").length,
    eventAlreadyUsedForPayment: false,
  });
  if (!decision.ok) return decision.reason;
  await sql`
    insert into points_ledger (user_id, season_id, mission, points, idempotency_key, event_key, rule_version, status, reason)
    values (${userId}, ${season.id}, 'first_issued_invoice', ${decision.points.toString()}, ${decision.idempotencyKey}, ${eventKey}, ${RULE_VERSION}, 'credited', '')
    on conflict (idempotency_key) do nothing
  `;
  return "award credited";
}
