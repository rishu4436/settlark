import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, testDatabaseAvailable } from "@settlark/db/testing";
import postgres from "postgres";
import { finalizeGrantReservation, reserveGrant } from "../src/grant-reservations.js";

describe.skipIf(!testDatabaseAvailable())("Studio grant reservations on PostgreSQL", () => {
  let scratch: Awaited<ReturnType<typeof createTestDatabase>>;
  let sql: ReturnType<typeof postgres>;
  let grantId: string;
  let orgId: string;
  const agent = "0x0000000000000000000000000000000000000011";

  beforeAll(async () => {
    scratch = await createTestDatabase();
    sql = postgres(scratch.url);
    const [user] = await sql`insert into users (display_name) values ('Reservation fixture') returning id`;
    const [org] = await sql`insert into organizations (owner_id, name, slug) values (${user!.id}, 'Fixture', 'grant-fixture') returning id`;
    orgId = org!.id;
    const [grant] = await sql`
      insert into agent_grants (org_id, user_id, agent_address, chain_id, policy_version, max_per_action, aggregate_cap, expiry)
      values (${orgId}, ${user!.id}, ${agent}, 44005, 1, 60, 100, now() + interval '1 day') returning id
    `;
    grantId = grant!.id;
  }, 60_000);
  afterAll(async () => { await sql?.end(); await scratch?.drop(); });

  async function order() {
    const [row] = await sql`
      insert into orders (org_id, status, ledger, order_key, chain_id, gross, max_provider_cost, fee, min_margin_bps, agent_address)
      values (${orgId}, 'FUNDED', 'aevum', ${crypto.randomUUID()}, 44005, 100, 60, 10, 1000, ${agent}) returning id
    `;
    return { id: row!.id as string, org_id: orgId, agent_address: agent, chain_id: 44005, max_provider_cost: "60" };
  }

  it("serializes competing orders and only converts a reservation to settled spend once", async () => {
    const orders = [await order(), await order()];
    const competing = await Promise.allSettled(orders.map((row) => reserveGrant(sql, row, 1, 60n)));
    expect(competing.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"]);
    const winner = orders[competing.findIndex((result) => result.status === "fulfilled")]!;
    const next = orders.find((row) => row.id !== winner.id)!;
    await reserveGrant(sql, winner, 1, 60n);
    const [unsettled] = await sql`select spent::text from agent_grants where id = ${grantId}`;
    expect(unsettled?.spent).toBe("0");
    await Promise.all([finalizeGrantReservation(sql, winner.id, 30n, "settled"), finalizeGrantReservation(sql, winner.id, 30n, "settled")]);
    await reserveGrant(sql, next, 1, 60n);
    await finalizeGrantReservation(sql, next.id, 5n, "released");
    const [charged] = await sql`select spent::text from agent_grants where id = ${grantId}`;
    expect(charged?.spent).toBe("35");
  });

  it("denies resumed execution under a revoked grant", async () => {
    const row = await order();
    await reserveGrant(sql, row, 1, 60n);
    await sql`update agent_grants set revoked_at = now() where id = ${grantId}`;
    try {
      await expect(reserveGrant(sql, row, 1, 60n)).rejects.toThrow(/active agent grant/);
    } finally {
      await sql`update agent_grants set revoked_at = null where id = ${grantId}`;
      await finalizeGrantReservation(sql, row.id, 0n, "released");
    }
  });
});
