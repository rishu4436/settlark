/** MCP tool authorization against a real migrated Postgres. Skipped without TEST_DATABASE_URL. */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDatabase, testDatabaseAvailable } from "@settlark/db/testing";

const enabled = testDatabaseAvailable();
let drop: (() => Promise<void>) | null = null;
let sql: import("postgres").Sql;
let callTool: (name: string, input: unknown) => Promise<unknown>;
let orgA = "";
let orgB = "";
let owner = "";
let viewer = "";

function as(userId: string, orgId: string) {
  process.env.SETTLARK_MCP_TOKEN = "local-test-token";
  process.env.SETTLARK_MCP_USER_ID = userId;
  process.env.SETTLARK_MCP_ORG_ID = orgId;
}

describe.skipIf(!enabled)("MCP tools", () => {
  beforeAll(async () => {
    const db = await createTestDatabase();
    drop = db.drop;
    process.env.DATABASE_URL = db.url;
    process.env.CHAIN_ID = "44005";
    const postgres = (await import("postgres")).default;
    sql = postgres(db.url, { max: 2, onnotice: () => {} });
    ({ callTool } = await import("../src/tools.js"));
    [{ id: owner }] = await sql<{ id: string }[]>`insert into users (email) values ('o@example.test') returning id` as never;
    [{ id: viewer }] = await sql<{ id: string }[]>`insert into users (email) values ('v@example.test') returning id` as never;
    [{ id: orgA }] = await sql<{ id: string }[]>`insert into organizations (name, slug, owner_id) values ('A', 'a', ${owner}) returning id` as never;
    [{ id: orgB }] = await sql<{ id: string }[]>`insert into organizations (name, slug, owner_id) values ('B', 'b', ${owner}) returning id` as never;
    await sql`insert into memberships (org_id, user_id, role) values (${orgA}, ${owner}, 'owner'), (${orgA}, ${viewer}, 'viewer')`;
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
    await drop?.();
  });

  const draft = { recipient: "0x1111111111111111111111111111111111111111", lines: [{ description: "Audit", quantity: "1", unitPrice: "2000000" }] };

  it("creates a draft for a commerce-capable role and never signs", async () => {
    as(owner, orgA);
    const result = (await callTool("create_invoice_draft", draft)) as { signed: boolean; invoice: { amount: string } };
    expect(result.signed).toBe(false);
    expect(result.invoice.amount).toBe("2000000");
  });

  it("denies a viewer and a non-member org", async () => {
    as(viewer, orgA);
    await expect(callTool("create_invoice_draft", draft)).rejects.toThrow(/cannot commerce.write/);
    await expect(callTool("create_workflow_draft", { name: "x" })).rejects.toThrow(/cannot workflows.write/);
    as(owner, orgB);
    await expect(callTool("invoices", {})).rejects.toThrow(/not a member/);
  });

  it("refuses key material and a wrong token", async () => {
    as(owner, orgA);
    await expect(callTool("invoices", { privateKey: "0x00" })).rejects.toThrow(/cannot sign/);
    await expect(callTool("invoices", { token: "wrong" })).rejects.toThrow(/does not map/);
  });

  it("links Agent Pay to the issuing user and gates unsigned writes by MCP role", async () => {
    const token = `sl_agent_${"m".repeat(43)}`;
    const addr = (x: string) => `0x${x.repeat(40)}`;
    const chainId = 44005;
    const checksum = createHash("sha256").update(token).digest("hex");
    await sql`insert into agent_pay_credentials (user_id, owner, agent, chain_id, token_hash, expires_at)
      values (${owner}, ${addr("1")}, ${addr("2")}, ${chainId}, ${checksum}, now() + interval '1 day')`;
    const outbound = vi.fn().mockResolvedValue(Response.json({
      owner: addr("1"), agent: addr("2"), chainId, token: addr("3"), vault: addr("4"), recipient: addr("5"),
      blockNumber: "42", balance: "1000000", frozen: false, allowed: true, epoch: "1", expiry: "4000000000",
      perPayment: "1000000", aggregateCap: "1000000", dailyCap: "1000000", spent: "0", active: true, remaining: "1000000",
    }));
    vi.stubEnv("SETTLARK_AGENT_PAY_API_KEY", token);
    vi.stubEnv("SETTLARK_API_URL", "https://example.test");
    vi.stubEnv("SETTLARK_AGENT_PAY_ORG_ID", orgA);
    vi.stubGlobal("fetch", outbound);
    try {
      as(viewer, orgA);
      await expect(callTool("agent_pay_budget", {})).rejects.toThrow(/not active for the mapped MCP user/);
      await expect(callTool("agent_pay_prepare", { quoteId: "quote" })).rejects.toThrow(/cannot orders.write/);
      expect(outbound).not.toHaveBeenCalled();
      as(owner, orgA);
      await expect(callTool("agent_pay_budget", {})).resolves.toMatchObject({ signed: false, budget: { remaining: "1000000" } });
      expect(outbound.mock.calls[0]![1].headers.get("authorization")).toBe(`Bearer ${token}`);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("lists only the mapped org's invoices", async () => {
    as(owner, orgA);
    const res = (await callTool("invoices", {})) as { invoices: unknown[] };
    expect(res.invoices.length).toBe(1);
  });
});
