/**
 * Wallet-first API: usernames (validation, claim by session or EIP-191 signature, uniqueness, change rule), resolving
 * @username and 0x addresses, contacts, and invoices sent to a username then listed as Sent/Received.
 * Real handler + throwaway Postgres; skipped visibly without TEST_DATABASE_URL.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

vi.mock("next/headers", () => {
  const jar = new Map<string, string>();
  return {
    cookies: async () => ({
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
      set: (name: string, value: string) => void jar.set(name, value),
    }),
  };
});
import { handleClaimMessage } from "@settlark/core";
import { createTestDatabase, testDatabaseAvailable } from "@settlark/db/testing";

const enabled = testDatabaseAvailable();
const ORIGIN = "http://localhost:3000";
const CHECKOUT = "0x2222222222222222222222222222222222222222";
// Fresh throwaway keys per run; never funded.
const SIGNER = privateKeyToAccount(generatePrivateKey());
const OUTSIDER = privateKeyToAccount(generatePrivateKey());

type Actor = { userId: string; token: string; csrf: string; address: string };

let drop: (() => Promise<void>) | null = null;
let handleApi: (request: Request, path: string[]) => Promise<Response>;
let HttpError: new (...args: never[]) => Error & { status: number; code?: string };
let sql: import("postgres").Sql;

async function call(actor: Actor | null, method: string, route: string, body?: unknown) {
  const headers = new Headers({ origin: ORIGIN });
  if (actor) {
    headers.set("cookie", `sl_session=${actor.token}; sl_csrf=${actor.csrf}`);
    headers.set("x-settlark-csrf", actor.csrf);
  }
  if (body !== undefined) headers.set("content-type", "application/json");
  const request = new Request(`${ORIGIN}/api/v1/${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const pathOnly = route.split("?")[0]!;
  try {
    const response = await handleApi(request, pathOnly.split("/"));
    return { status: response.status, body: (await response.json()) as Record<string, any> };
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, body: { error: error.message, code: error.code } as Record<string, any> };
    throw error;
  }
}

async function walletActor(address: string): Promise<Actor> {
  const [user] = await sql<{ id: string }[]>`insert into users (display_name) values ('wallet user') returning id`;
  await sql`insert into wallets (user_id, address, chain_id, is_primary) values (${user!.id}, ${address}, 31337, true)`;
  const token = randomBytes(32).toString("base64url");
  const csrf = randomBytes(24).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await sql`insert into sessions (user_id, token_hash, csrf_token, expires_at) values (${user!.id}, ${tokenHash}, ${csrf}, now() + interval '1 day')`;
  return { userId: user!.id, token, csrf, address };
}

describe.skipIf(!enabled)("wallet-first API (real handler + Postgres)", () => {
  let merchant: Actor;
  let payer: Actor;

  beforeAll(async () => {
    const db = await createTestDatabase();
    drop = db.drop;
    process.env.DATABASE_URL = db.url;
    process.env.APP_ORIGIN = ORIGIN;
    process.env.CHAIN_ID = "31337";
    process.env.NEXT_PUBLIC_CHAIN_ID = "31337";
    process.env.NEXT_PUBLIC_CHECKOUT_ADDRESS = CHECKOUT;
    process.env.SETTLARK_ENV = "development";
    process.env.SETTLARK_RATE_LIMIT = "off";
    ({ handleApi } = await import("../src/server/api"));
    ({ HttpError } = (await import("../src/server/http")) as never);
    const postgres = (await import("postgres")).default;
    sql = postgres(db.url, { max: 2, onnotice: () => {} });
    expect((await call(null, "GET", "auth/me")).status).toBeLessThan(500);
    merchant = await walletActor("0x1111111111111111111111111111111111111111");
    payer = await walletActor(SIGNER.address);
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
    await drop?.();
  });

  it("validates handles and blocks reserved words", async () => {
    expect((await call(null, "GET", "usernames/check?handle=ab")).body).toMatchObject({ available: false });
    expect((await call(null, "GET", "usernames/check?handle=admin")).body).toMatchObject({ available: false, reason: "That name is reserved" });
    expect((await call(null, "GET", "usernames/check?handle=Nova_Studio")).body).toMatchObject({ handle: "nova_studio", available: true });
    expect((await call(merchant, "POST", "usernames/claim", { handle: "bad-name" })).status).toBe(400);
  });

  it("claims with the session wallet and enforces uniqueness", async () => {
    const claimed = await call(merchant, "POST", "usernames/claim", { handle: "@Nova_Studio" });
    expect(claimed.status).toBe(200);
    expect(claimed.body).toMatchObject({ handle: "nova_studio", address: merchant.address });
    expect((await call(null, "GET", "usernames/check?handle=nova_studio")).body.available).toBe(false);
    const clash = await call(payer, "POST", "usernames/claim", { handle: "nova_studio" });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("taken");
    const profile = await call(merchant, "GET", "me/profile");
    expect(profile.body).toMatchObject({ handle: "nova_studio", canChangeNow: true });
  });

  it("claims by a one-time, domain-bound signature and rejects forged, replayed, foreign-domain and legacy claims", async () => {
    const issued = await call(null, "GET", `usernames/claim-message?handle=river&address=${SIGNER.address}`);
    const message = String(issued.body.message);
    expect(message.startsWith("localhost:3000 wants you to claim a SETTLARK username")).toBe(true);
    expect(message).toMatch(/^Nonce: [0-9a-f]{32}$/m);
    expect(message).toMatch(/^URI: http:\/\/localhost:3000$/m);
    const forged = await OUTSIDER.signMessage({ message });
    expect((await call(null, "POST", "usernames/claim", { message, signature: forged })).status).toBe(401);
    // A message the server never issued (self-made nonce) is refused even with a valid signature.
    const selfMade = message.replace(/^Nonce: .*$/m, "Nonce: 0123456789abcdef0123456789abcdef");
    const selfMadeRes = await call(null, "POST", "usernames/claim", { message: selfMade, signature: await SIGNER.signMessage({ message: selfMade }) });
    expect(selfMadeRes.body.code).toBe("nonce");
    // A message bound to another site is refused.
    const foreign = handleClaimMessage({ domain: "evil.example", uri: "https://evil.example", handle: "river", address: SIGNER.address, chainId: 31337, nonce: "0123456789abcdef0123456789abcdef", issuedAt: new Date().toISOString(), expirationTime: new Date(Date.now() + 300_000).toISOString() });
    expect((await call(null, "POST", "usernames/claim", { message: foreign, signature: await SIGNER.signMessage({ message: foreign }) })).status).toBe(401);
    // The pre-audit format (no nonce, no domain) is no longer accepted.
    const legacy = ["SETTLARK username claim", "Handle: @river", `Wallet: ${SIGNER.address}`, "Chain ID: 31337", `Issued At: ${new Date().toISOString()}`, "This signature only links the handle to this wallet. It does not move tokens."].join("\n");
    expect((await call(null, "POST", "usernames/claim", { message: legacy, signature: await SIGNER.signMessage({ message: legacy }) })).status).toBe(400);
    const signature = await SIGNER.signMessage({ message });
    const ok = await call(null, "POST", "usernames/claim", { message, signature });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ handle: "river", address: SIGNER.address });
    // Replay of the exact same, valid signature fails: the nonce was consumed.
    const replay = await call(null, "POST", "usernames/claim", { message, signature });
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe("replay");
  });

  it("allows one change per cooldown and holds the old handle for its previous wallet", async () => {
    await sql`update usernames set claimed_at = now() - interval '8 days' where handle = 'nova_studio'`;
    const changed = await call(merchant, "POST", "usernames/claim", { handle: "nova_works" });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({ handle: "nova_works", changed: true, previous: "nova_studio" });
    const again = await call(merchant, "POST", "usernames/claim", { handle: "nova_three" });
    expect(again.status).toBe(429);
    const outsider = await walletActor(OUTSIDER.address);
    const held = await call(outsider, "POST", "usernames/claim", { handle: "nova_studio" });
    expect(held.status).toBe(409);
    expect(held.body.code).toBe("held");
  });

  it("resolves @username and addresses both ways, and flags unknown and invalid input", async () => {
    expect((await call(null, "GET", "usernames/resolve?q=%40River")).body).toEqual({ kind: "username", address: SIGNER.address, handle: "river" });
    const profile = await call(payer, "GET", "me/profile");
    expect(profile.body.identity).toMatchObject({ level: "wallet_verified", walletProof: "signature", businessVerifiedAt: null });
    expect((await call(null, "GET", `usernames/resolve?q=${SIGNER.address.toLowerCase()}`)).body).toEqual({ kind: "address", address: SIGNER.address, handle: "river" });
    expect((await call(null, "GET", "usernames/resolve?q=%40nobody_here")).body).toEqual({ kind: "unknown_username", handle: "nobody_here" });
    expect((await call(null, "GET", "usernames/resolve?q=0x123")).body.kind).toBe("invalid");
  });

  it("sends an invoice to @username, lists it under Sent and Received, and exposes it publicly with totals", async () => {
    const sent = await call(merchant, "POST", "invoices/send", {
      idempotencyKey: "test-key-0001",
      detailsPublic: true,
      to: "@river",
      lines: [{ description: "Logo design", quantity: "2", amount: "0.02" }, { description: "Revisions", quantity: "1", amount: "0.01" }],
      discount: "0.005",
      taxPercent: "10",
      note: "Thanks!",
      saveContact: true,
    });
    expect(sent.status).toBe(200);
    // subtotal 0.05, discount 0.005 -> 0.045, tax 10% -> 0.0045, total 0.0495 tUSD8
    expect(sent.body.totals).toMatchObject({ subtotal: "50000", discount: "5000", tax: "4500", total: "49500" });
    // A draft until the creator's wallet publishes; the payer does not see it yet.
    expect(sent.body.invoice).toMatchObject({ status: "draft", displayStatus: "draft", amount: "49500", expectedPayer: SIGNER.address });
    expect((await call(payer, "GET", "invoices/received")).body.invoices).toHaveLength(0);
    // Simulate the on-chain publication this test has no chain for (lifecycle.integration.test.ts covers it on anvil).
    await sql`update invoices set status = 'issued', issued_at = now() where id = ${sent.body.invoice.id}`;
    expect(sent.body.invoice.from).toEqual({ address: merchant.address, handle: "nova_works" });
    expect(sent.body.invoice.to).toEqual({ address: SIGNER.address, handle: "river" });
    expect(sent.body.invoice.paymentId).toMatch(/^0x[0-9a-f]{64}$/);

    const outbox = await call(merchant, "GET", "invoices/sent");
    expect(outbox.body.invoices).toHaveLength(1);
    const inbox = await call(payer, "GET", "invoices/received");
    expect(inbox.body.invoices.map((i: { id: string }) => i.id)).toEqual([sent.body.invoice.id]);
    expect((await call(payer, "GET", "invoices/sent")).body.invoices).toHaveLength(0);

    const token = String(sent.body.invoice.publicPath).split("/").pop()!;
    const pub = await call(null, "GET", `public/invoices/${token}`);
    expect(pub.body.invoice).toMatchObject({ amount: "49500", subtotal: "50000", discount: "5000", taxBps: 1000, payerAddress: SIGNER.address });
    expect(pub.body.handles).toMatchObject({ [merchant.address]: "nova_works", [SIGNER.address]: "river" });
    expect(pub.body.lines).toHaveLength(2);

    const activity = await call(payer, "GET", "activity");
    expect(activity.body.items[0]).toMatchObject({ kind: "invoice_received" });
    const contacts = await call(merchant, "GET", "contacts");
    expect(contacts.body.contacts[0]).toMatchObject({ address: SIGNER.address, handle: "river" });

    const stranger = await walletActor("0x3333333333333333333333333333333333333333");
    expect((await call(stranger, "GET", `invoices/detail/${sent.body.invoice.id}`)).status).toBe(404);
    expect((await call(payer, "GET", `invoices/detail/${sent.body.invoice.id}`)).status).toBe(200);
  });

  it("rejects unknown usernames, self-billing, empty totals and unsupported tokens", async () => {
    const base = { lines: [{ description: "x", quantity: "1", amount: "0.01" }], idempotencyKey: `k-${Date.now()}-${Math.random().toString(36).slice(2)}` };
    expect((await call(merchant, "POST", "invoices/send", { ...base, to: "@ghost_user" })).body.code).toBe("unknown_username");
    expect((await call(merchant, "POST", "invoices/send", { ...base, to: merchant.address })).status).toBe(400);
    expect((await call(merchant, "POST", "invoices/send", { to: "@river", idempotencyKey: "zero-total-1", lines: [{ description: "x", quantity: "1", amount: "0" }] })).status).toBe(400);
    expect((await call(merchant, "POST", "invoices/send", { ...base, to: "@river", acceptedTokens: ["USDC"] })).status).toBe(400);
    const link = await call(merchant, "POST", "invoices/send", { ...base, openLink: true });
    expect(link.status).toBe(200);
    expect(link.body.invoice.to).toBeNull();
  });

  it("manages contacts by @username", async () => {
    const added = await call(payer, "POST", "contacts", { recipient: "@nova_works", label: "Nova" });
    expect(added.body.contact).toMatchObject({ address: merchant.address, handle: "nova_works", label: "Nova" });
    expect((await call(payer, "POST", "contacts", { recipient: "@ghost_user" })).status).toBe(404);
    expect((await call(payer, "DELETE", `contacts/${added.body.contact.id}`)).status).toBe(200);
  });
});
