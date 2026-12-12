/**
 * Web API integration tests: real route handler (handleApi) against a throwaway Postgres database with migrations
 * applied. Sessions are real rows; requests carry the session cookie, CSRF header and org selector exactly as a browser
 * would. Skipped (visibly) without TEST_DATABASE_URL.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Server components read cookies through next/headers; outside a Next request we provide an in-memory jar.
vi.mock("next/headers", () => {
  const jar = new Map<string, string>();
  return {
    cookies: async () => ({
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
      set: (name: string, value: string) => void jar.set(name, value),
    }),
  };
});
import { RESEARCH_REPORT_TEMPLATE } from "@settlark/core";
import { createTestDatabase, testDatabaseAvailable } from "@settlark/db/testing";

const enabled = testDatabaseAvailable();
const ORIGIN = "http://localhost:3000";
const MERCHANT = "0x1111111111111111111111111111111111111111";
const CHECKOUT = "0x2222222222222222222222222222222222222222";

type Actor = { userId: string; token: string; csrf: string };

let drop: (() => Promise<void>) | null = null;
let handleApi: (request: Request, path: string[]) => Promise<Response>;
let HttpError: new (...args: never[]) => Error & { status: number; code?: string };
let sql: import("postgres").Sql;

async function call(actor: Actor | null, method: string, route: string, body?: unknown, org?: string) {
  const headers = new Headers({ origin: ORIGIN });
  if (actor) {
    headers.set("cookie", `sl_session=${actor.token}; sl_csrf=${actor.csrf}`);
    headers.set("x-settlark-csrf", actor.csrf);
  }
  if (org) headers.set("x-settlark-org", org);
  if (body !== undefined) headers.set("content-type", "application/json");
  const request = new Request(`${ORIGIN}/api/v1/${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  try {
    const response = await handleApi(request, route.split("?")[0]!.split("/"));
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, body: { error: error.message, code: error.code } as Record<string, any> };
    throw error;
  }
}

async function actor(email: string, platformRole: string | null = null): Promise<Actor> {
  const [user] = await sql<{ id: string }[]>`insert into users (email, platform_role) values (${email}, ${platformRole}) returning id`;
  const token = randomBytes(32).toString("base64url");
  const csrf = randomBytes(24).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await sql`insert into sessions (user_id, token_hash, csrf_token, expires_at) values (${user!.id}, ${tokenHash}, ${csrf}, now() + interval '1 day')`;
  return { userId: user!.id, token, csrf };
}

async function orgOf(owner: Actor, name: string): Promise<string> {
  const res = await call(owner, "POST", "org", { name });
  expect(res.status).toBe(200);
  return res.body.organization.id as string;
}

async function member(orgId: string, who: Actor, role: string) {
  await sql`insert into memberships (org_id, user_id, role) values (${orgId}, ${who.userId}, ${role})`;
}

describe.skipIf(!enabled)("web API (real handler + Postgres)", () => {
  let alice: Actor; // owner of org A
  let bob: Actor; // owner of org B
  let viewer: Actor; // viewer in org A
  let multi: Actor; // member of A and B
  let operator: Actor; // platform operator, no org
  let orgA: string;
  let orgB: string;

  beforeAll(async () => {
    const db = await createTestDatabase();
    drop = db.drop;
    process.env.DATABASE_URL = db.url;
    process.env.APP_ORIGIN = ORIGIN;
    process.env.CHAIN_ID = "31337";
    process.env.NEXT_PUBLIC_CHAIN_ID = "31337";
    process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS = CHECKOUT;
    process.env.SETTLARK_ENV = "development";
    ({ handleApi } = await import("../src/server/api"));
    ({ HttpError } = (await import("../src/server/http")) as never);
    const postgres = (await import("postgres")).default;
    sql = postgres(db.url, { max: 2, onnotice: () => {} });
    // Bootstrap migrations + seasons through the handler's own readiness path.
    expect((await call(null, "GET", "auth/me")).status).toBeLessThan(500);
    alice = await actor("alice@example.test");
    bob = await actor("bob@example.test");
    viewer = await actor("viewer@example.test");
    multi = await actor("multi@example.test");
    operator = await actor("ops@example.test", "operator");
    orgA = await orgOf(alice, "Org A");
    orgB = await orgOf(bob, "Org B");
    await member(orgA, viewer, "viewer");
    await member(orgA, multi, "finance");
    await member(orgB, multi, "finance");
  }, 60_000);

  it("publishes a tenant-owned catalogue and limits Telegram to public physical products", async () => {
    const store = { name: "Alice Shop", slug: "alice-shop", description: "Handmade goods", telegramEnabled: true };
    const product = { name: "Notebook", description: "", kind: "physical", price: "2.5" };
    expect((await call(viewer, "POST", "merchant-store", store)).status).toBe(403);
    expect((await call(alice, "POST", "merchant-store", store)).status).toBe(201);
    expect((await call(bob, "POST", "merchant-store", store)).status).toBe(409);
    expect((await call(bob, "POST", "merchant-store", { ...store, slug: "other-shop" })).status).toBe(201);
    expect((await call(alice, "POST", "merchant-store/products", { ...product, price: "0" })).status).toBe(400);
    const added = await call(alice, "POST", "merchant-store/products", product);
    const digital = await call(alice, "POST", "merchant-store/products", { ...product, name: "Digital planner", kind: "digital" });
    expect(added.status).toBe(201);
    expect(digital.status).toBe(201);
    expect((await call(null, "GET", "public/merchant-store/alice-shop")).body.products).toEqual([]);
    expect((await call(bob, "PATCH", `merchant-store/products/${added.body.id}`, { active: true })).status).toBe(404);
    for (const { body } of [added, digital]) {
      expect((await call(alice, "PATCH", `merchant-store/products/${body.id}`, { active: true })).status).toBe(200);
    }
    const available = await call(null, "GET", "public/merchant-store/alice-shop");
    expect(available.body.products).toHaveLength(2);
    expect(available.body.store).not.toHaveProperty("orgId");
    expect((await call(null, "GET", "public/store/alice-shop")).body.products).toEqual([]);
    expect((await call(null, "GET", "public/merchant-store/alice-shop?channel=telegram")).body.products).toEqual([
      expect.objectContaining({ name: "Notebook", price: "2500000", payPath: null }),
    ]);

    const secret = randomBytes(32).toString("base64url");
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "SettlarkFixtureBot");
    vi.stubEnv("TELEGRAM_WEBHOOK_SECRET", secret);
    vi.stubEnv("APP_ORIGIN", "https://shop.example.test");
    try {
      const { handleTelegramStore } = await import("../src/server/telegram-store");
      const webhook = (header: string, chatType = "private") => handleTelegramStore(new Request("https://shop.example.test/api/telegram/store", {
        method: "POST",
        headers: { "x-telegram-bot-api-secret-token": header, "content-type": "application/json" },
        body: JSON.stringify({ update_id: 1, message: { text: "/start alice-shop", chat: { id: 42, type: chatType } } }),
      }));
      expect((await webhook("wrong")).status).toBe(401);
      expect(await (await webhook(secret, "group")).json()).toEqual({ ok: true });
      const reply = await (await webhook(secret)).json();
      expect(reply).toMatchObject({ method: "sendMessage", chat_id: 42 });
      expect(reply.text).toContain("Notebook");
      expect(reply.text).not.toContain("Digital planner");
      expect(reply.reply_markup.inline_keyboard[0][0].url).toBe("https://shop.example.test/shops/alice-shop?channel=telegram");
    } finally {
      vi.unstubAllEnvs();
    }
    expect((await call(alice, "PATCH", `merchant-store/products/${added.body.id}`, { active: false })).status).toBe(200);
    expect((await call(null, "GET", "public/merchant-store/alice-shop?channel=telegram")).body.products).toEqual([]);
    expect((await call(alice, "PATCH", "merchant-store", { ...store, telegramEnabled: false })).status).toBe(200);
    expect((await call(null, "GET", "public/merchant-store/alice-shop?channel=telegram")).status).toBe(404);
  });

  it("returns the same not-found response for malformed and unknown public claim IDs", async () => {
    const malformed = await call(null, "GET", "public/claims/smoke-id");
    const missing = await call(null, "GET", "public/claims/90a7b1dc-c3a4-44a1-9f7e-af3781edf683");
    expect(malformed).toEqual(missing);
    expect(malformed.status).toBe(404);
  });

  afterAll(async () => {
    await sql?.end();
    const { getDb } = await import("@settlark/db");
    void getDb;
    await drop?.();
  });

  it("rejects unauthenticated, cross-origin and CSRF-less writes", async () => {
    expect((await call(null, "GET", "invoices")).status).toBe(401);
    const forged = new Request(`${ORIGIN}/api/v1/invoices`, {
      method: "POST",
      headers: { cookie: `sl_session=${alice.token}`, "content-type": "application/json", origin: ORIGIN },
      body: "{}",
    });
    await expect(handleApi(forged, ["invoices"])).rejects.toMatchObject({ status: 403, code: "csrf" });
    const crossSite = new Request(`${ORIGIN}/api/v1/invoices`, {
      method: "POST",
      headers: { cookie: `sl_session=${alice.token}`, "x-settlark-csrf": alice.csrf, "content-type": "application/json", origin: "https://evil.example" },
      body: "{}",
    });
    await expect(handleApi(crossSite, ["invoices"])).rejects.toMatchObject({ status: 403, code: "origin" });
  });

  it("isolates tenants: org B cannot read or issue org A's invoice", async () => {
    const created = await call(alice, "POST", "invoices", { recipient: MERCHANT, lines: [{ description: "Design", quantity: "2", unitPrice: "1.50" }] });
    expect(created.status).toBe(200);
    expect(created.body.invoice.amount).toBe("3000000");
    const id = created.body.invoice.id as string;
    const listB = await call(bob, "GET", "invoices");
    expect(listB.body.invoices.map((i: { id: string }) => i.id)).not.toContain(id);
    const issueByB = await call(bob, "POST", `invoices/${id}/issue`);
    expect(issueByB.status).toBe(404);
    // A member of org B cannot select org A.
    const select = await call(bob, "GET", "invoices", undefined, orgA);
    expect(select.status).toBe(403);
  });

  it("requires an explicit org for multi-org members and honours the selection", async () => {
    expect((await call(multi, "GET", "invoices")).body.code).toBe("select_org");
    const a = await call(multi, "GET", "invoices", undefined, orgA);
    const b = await call(multi, "GET", "invoices", undefined, orgB);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.invoices.length).toBeGreaterThan(0);
    expect(b.body.invoices.length).toBe(0);
  });

  it("denies writes to a viewer and allows reads", async () => {
    expect((await call(viewer, "GET", "invoices")).status).toBe(200);
    const write = await call(viewer, "POST", "invoices", { recipient: MERCHANT, lines: [{ description: "x", quantity: "1", unitPrice: "1" }] });
    expect(write.status).toBe(403);
    expect(write.body.code).toBe("role");
    const wf = await call(viewer, "POST", "workflows", { name: "nope", graph: RESEARCH_REPORT_TEMPLATE });
    expect(wf.status).toBe(403);
  });

  it("issues an invoice with an owner-scoped paymentId and a terms hash", async () => {
    const created = await call(alice, "POST", "invoices", { recipient: MERCHANT, lines: [{ description: "Audit", quantity: "1", unitPrice: "5" }] });
    const issued = await call(alice, "POST", `invoices/${created.body.invoice.id}/issue`);
    expect(issued.status).toBe(200);
    expect(issued.body.paymentId).toMatch(/^0x[0-9a-f]{64}$/);
    expect(issued.body.paymentRef).toMatch(/^0x[0-9a-f]{64}$/);
    expect(issued.body.termsHash).toMatch(/^0x[0-9a-f]{64}$/);
    const { paymentIdOf } = await import("@settlark/chain");
    expect(paymentIdOf(31337, CHECKOUT, MERCHANT, issued.body.paymentRef)).toBe(issued.body.paymentId);
    // Preparing terms is idempotent and does NOT mark the invoice issued: that needs the terms read back from chain.
    const again = await call(alice, "POST", `invoices/${created.body.invoice.id}/issue`);
    expect(again.status).toBe(200);
    expect(again.body.paymentId).toBe(issued.body.paymentId);
    const [row] = await sql<{ status: string }[]>`select status from invoices where id = ${created.body.invoice.id}`;
    expect(row!.status).toBe("draft");
  });

  it("restricts admin routes to platform operators, not org owners", async () => {
    expect((await call(alice, "GET", "admin/reviews")).status).toBe(403);
    expect((await call(alice, "POST", "admin/codes", { code: "X", points: 10 })).status).toBe(403);
    expect((await call(operator, "GET", "admin/reviews")).status).toBe(200);
  });

  it("keeps published workflow versions immutable and takes order economics from the published version", async () => {
    const wf = await call(alice, "POST", "workflows", { name: "Research", graph: RESEARCH_REPORT_TEMPLATE });
    expect(wf.status).toBe(200);
    const id = wf.body.workflow.id as string;
    const early = await call(alice, "POST", "orders", { workflowId: id });
    expect(early.status).toBe(409);
    const pub = await call(alice, "POST", `workflows/${id}/publish`);
    expect(pub.status).toBe(200);
    expect(pub.body.contentHash).toMatch(/^0x[0-9a-f]{64}$/);
    const edit = await call(alice, "PATCH", `workflows/${id}`, { price: "3" });
    expect(edit.body).toMatchObject({ ok: true, version: 2, draft: true });
    const [v1] = await sql<{ price: string; content_hash: string }[]>`select price::text, content_hash from workflow_versions where workflow_id = ${id} and version = 1`;
    expect(v1!.price).toBe("2000000");
    expect(v1!.content_hash).toBe(pub.body.contentHash);
    // Client-supplied economics are ignored; the order uses the published v1.
    const order = await call(alice, "POST", "orders", { workflowId: id, gross: "999", fee: "0" });
    expect(order.status).toBe(200);
    expect(order.body.order.gross).toBe("2000000");
    expect(order.body.order.fee).toBe("20000");
    expect(order.body.order.workflowHash).toBe(pub.body.contentHash);
    expect(order.body.order.status).toBe("QUOTED");
    // Another org cannot order this workflow.
    expect((await call(bob, "POST", "orders", { workflowId: id })).status).toBe(409);
  });

  it("refuses to publish economics that break the margin floor", async () => {
    const wf = await call(alice, "POST", "workflows", { name: "Thin", graph: RESEARCH_REPORT_TEMPLATE });
    const bad = await call(alice, "PATCH", `workflows/${wf.body.workflow.id}`, { maxProviderCost: "1.9" });
    expect(bad.status).toBe(422);
  });

  it("fails closed when on-chain config is missing (plan without escrow address)", async () => {
    const wf = await call(alice, "POST", "workflows", { name: "Plan", graph: RESEARCH_REPORT_TEMPLATE });
    await call(alice, "POST", `workflows/${wf.body.workflow.id}/publish`);
    const order = await call(alice, "POST", "orders", { workflowId: wf.body.workflow.id });
    const plan = await call(alice, "POST", `orders/${order.body.order.id}/plan`, { payer: MERCHANT, merchant: MERCHANT });
    expect(plan.status).toBe(503);
  });

  it("rejects malformed and unknown payment confirmations without touching records", async () => {
    expect((await call(null, "POST", "payments/confirm", { kind: "invoice", id: "x", txHash: "0x12" })).status).toBe(400);
    expect((await call(null, "POST", "payments/confirm", { kind: "bogus", id: "x", txHash: `0x${"ab".repeat(32)}` })).status).toBe(400);
  });
  it("consumes a challenge exactly once under concurrent verification", async () => {
    const { privateKeyToAccount, generatePrivateKey } = await import("viem/accounts");
    const account = privateKeyToAccount(generatePrivateKey()); // ephemeral, in-memory test key
    const challenge = await call(null, "POST", "auth/challenge", { address: account.address, chainId: 31337 });
    expect(challenge.status).toBe(200);
    const message = challenge.body.message as string;
    const signature = await account.signMessage({ message });
    const results = await Promise.all([1, 2, 3].map(() => call(null, "POST", "auth/verify", { message, signature })));
    const winners = results.filter((r) => r.status === 200);
    expect(winners.length).toBe(1);
    expect(results.filter((r) => r.status === 401).length).toBe(2);
    const replay = await call(null, "POST", "auth/verify", { message, signature });
    expect(replay.status).toBe(401);
    const wallets = await sql<{ n: number }[]>`select count(*)::int as n from wallets where lower(address) = lower(${account.address})`;
    expect(wallets[0]!.n).toBe(1);
  });

  it("rate-limits sign-in challenges per client in shared Postgres storage", async () => {
    const address = "0x3333333333333333333333333333333333333333";
    const statuses: number[] = [];
    const fixedTime = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(fixedTime);
    vi.stubEnv("VERCEL", "1");
    try {
      for (let i = 0; i < 22; i++) {
        const headers = new Headers({ origin: ORIGIN, "content-type": "application/json", "x-vercel-forwarded-for": "203.0.113.9" });
        const request = new Request(`${ORIGIN}/api/v1/auth/challenge`, { method: "POST", headers, body: JSON.stringify({ address, chainId: 31337 }) });
        try {
          statuses.push((await handleApi(request, ["auth", "challenge"])).status);
        } catch (error) {
          statuses.push((error as { status: number }).status);
        }
      }
    } finally {
      clock.mockRestore();
      vi.unstubAllEnvs();
    }
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(20)).toEqual([429, 429]);
  });
});
