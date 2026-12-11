import type { Sql } from "./db.js";
import { PermanentJobError } from "./errors.js";
import type { OrderRow } from "./orders.js";

type Scope = Pick<OrderRow, "id" | "org_id" | "agent_address" | "chain_id" | "max_provider_cost">;
type Reservation = { grant_id: string; reserved_amount: string; charged_amount: string; status: string };
const DENIED = "no active agent grant covers this order (revoked, expired, or over its caps)";

export async function reserveGrant(sql: Sql, order: Scope, policyVersion: number, perAction: bigint): Promise<void> {
  await sql.begin(async (tx) => {
    const [current] = await tx<{ status: string }[]>`select status from orders where id = ${order.id} for update`;
    if (!current || !["FUNDED", "RUNNING", "RETRY_WAIT", "DELIVERY_VERIFIED", "SETTLEMENT_SUBMITTED"].includes(current.status)) {
      throw new PermanentJobError("order cannot reserve grant capacity in its current state");
    }
    const [existing] = await tx<Reservation[]>`select * from agent_grant_reservations where order_id = ${order.id}`;
    if (existing && existing.status !== "reserved") throw new PermanentJobError("grant reservation is already final");
    const grants = await tx<{ id: string; aggregate_cap: string; spent: string }[]>`
      select id, aggregate_cap, spent from agent_grants
      where org_id = ${order.org_id} and lower(agent_address) = lower(${order.agent_address ?? ""})
        and chain_id = ${order.chain_id} and policy_version = ${policyVersion}
        and max_per_action >= ${perAction.toString()} and revoked_at is null and expiry > clock_timestamp()
        and (${existing?.grant_id ?? null}::uuid is null or id = ${existing?.grant_id ?? null}::uuid)
      order by id for update
    `;
    if (!grants.length) throw new PermanentJobError(DENIED);
    if (existing) return;
    // Pre-upgrade submitted orders already booked spend. Leave their accounting to the rollout reconciliation.
    if (current.status === "SETTLEMENT_SUBMITTED") return;
    const need = BigInt(order.max_provider_cost);
    for (const grant of grants) {
      const [capacity] = await tx<{ reserved: string }[]>`
        select coalesce(sum(reserved_amount), 0)::text as reserved
        from agent_grant_reservations where grant_id = ${grant.id} and status = 'reserved'
      `;
      if (BigInt(grant.spent) + BigInt(capacity!.reserved) + need > BigInt(grant.aggregate_cap)) continue;
      await tx`
        insert into agent_grant_reservations (order_id, grant_id, reserved_amount)
        values (${order.id}, ${grant.id}, ${need.toString()})
      `;
      return;
    }
    // Another unresolved order may still hold capacity. The job may retry with its existing backoff.
    throw new Error("agent grant capacity is currently unavailable");
  });
}

export async function finalizeGrantReservation(sql: Sql, orderId: string, amount: bigint, status: "settled" | "released"): Promise<void> {
  await sql.begin(async (tx) => {
    const [reservation] = await tx<Reservation[]>`select * from agent_grant_reservations where order_id = ${orderId} for update`;
    if (!reservation) return;
    if (reservation.status === status && BigInt(reservation.charged_amount) === amount) return;
    if (reservation.status !== "reserved" || amount < 0n || amount > BigInt(reservation.reserved_amount)) {
      throw new Error("Canonical grant outcome requires operator reconciliation");
    }
    await tx`update agent_grants set spent = spent + ${amount.toString()} where id = ${reservation.grant_id}`;
    await tx`update agent_grant_reservations set status = ${status}, charged_amount = ${amount.toString()} where order_id = ${orderId}`;
  });
}
