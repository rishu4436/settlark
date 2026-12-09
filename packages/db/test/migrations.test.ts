import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { createTestDatabase, testDatabaseAvailable } from "../src/testing";

const run = testDatabaseAvailable() ? describe : describe.skip;

run("migrations on real Postgres", () => {
  let db: { url: string; drop: () => Promise<void> };
  let sql: ReturnType<typeof postgres>;
  beforeAll(async () => {
    db = await createTestDatabase();
    sql = postgres(db.url, { max: 2, onnotice: () => {} });
  }, 60_000);
  afterAll(async () => {
    await sql?.end();
    await db?.drop();
  });

  async function seedOrg() {
    const [user] = await sql<{ id: string }[]>`insert into users (display_name) values ('t') returning id`;
    const [org] = await sql<{ id: string }[]>`insert into organizations (name, slug, owner_id) values ('o', ${"o" + Math.random()}, ${user!.id}) returning id`;
    return { userId: user!.id, orgId: org!.id };
  }

  it("applies every migration and exposes the remediation columns", async () => {
    const cols = await sql<{ table_name: string; column_name: string }[]>`
      select table_name, column_name from information_schema.columns
      where table_schema = 'public' and (table_name, column_name) in (
        ('users','platform_role'),('orders','order_ref'),('orders','plan_hash'),('workflow_versions','content_hash'),
        ('workflow_steps','receipt'),('payroll_batches','rows_hash'),('risk_reviews','org_id'))
    `;
    expect(cols).toHaveLength(7);
  });

  it("enforces one row per workflow version number", async () => {
    const { orgId } = await seedOrg();
    const [wf] = await sql<{ id: string }[]>`insert into workflows (org_id, name) values (${orgId}, 'w') returning id`;
    await sql`insert into workflow_versions (workflow_id, version, graph, price, max_provider_cost, fee_bps, min_margin_bps) values (${wf!.id}, 1, '{}', 1, 0, 0, 0)`;
    await expect(
      sql`insert into workflow_versions (workflow_id, version, graph, price, max_provider_cost, fee_bps, min_margin_bps) values (${wf!.id}, 1, '{}', 1, 0, 0, 0)`,
    ).rejects.toThrow(/workflow_versions_wf_version/);
  });

  it("enforces idempotent jobs, single-use quote nonces and one step per node", async () => {
    await sql`insert into jobs (type, idempotency_key, payload) values ('x', 'k1', '{}')`;
    const dup = await sql`insert into jobs (type, idempotency_key, payload) values ('x', 'k1', '{}') on conflict (idempotency_key) do nothing returning id`;
    expect(dup).toHaveLength(0);
    const { orgId } = await seedOrg();
    const [p] = await sql<{ id: string }[]>`insert into providers (org_id, name, service_type, payout_address, output_schema, price) values (${orgId}, 'p', 's', '0x1', 'stats.v1', 1) returning id`;
    await sql`insert into quotes (provider_id, amount, expires_at, nonce, output_schema) values (${p!.id}, 1, now(), 'n1', 'stats.v1')`;
    await expect(sql`insert into quotes (provider_id, amount, expires_at, nonce, output_schema) values (${p!.id}, 1, now(), 'n1', 'stats.v1')`).rejects.toThrow(/quotes_nonce_unique/);
    const [run1] = await sql<{ id: string }[]>`insert into workflow_runs (mode, status) values ('live', 'running') returning id`;
    await sql`insert into workflow_steps (run_id, node_id, status) values (${run1!.id}, 'market', 'pending')`;
    await expect(sql`insert into workflow_steps (run_id, node_id, status) values (${run1!.id}, 'market', 'pending')`).rejects.toThrow(/workflow_steps_run_node/);
  });

  it("stores 78-digit money exactly", async () => {
    const [r] = await sql<{ v: string }[]>`select ${"115792089237316195423570985008687907853269984665640564039457584007913129639935"}::numeric(78,0)::text as v`;
    expect(r!.v).toBe("115792089237316195423570985008687907853269984665640564039457584007913129639935");
  });
});
