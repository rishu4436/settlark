/**
 * Rewards read model through the real route handler on a throwaway Postgres. Regression: GET /rewards used to return
 * raw BigInts from levelFor(), which Response.json cannot serialise, so the rewards screen failed with a 500.
 * Skipped (visibly) without TEST_DATABASE_URL.
 */
import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => {
  const jar = new Map<string, string>();
  return {
    cookies: async () => ({
      get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
      set: (name: string, value: string) => void jar.set(name, value),
    }),
  };
});
import { createTestDatabase, testDatabaseAvailable } from "@settlark/db/testing";

const enabled = testDatabaseAvailable();
const ORIGIN = "http://localhost:3000";
const GENESIS = "00000000-0000-4000-8000-000000000001";
const TX = `0x${"ab".repeat(32)}`;

type Actor = { userId: string; token: string; csrf: string };
let drop: (() => Promise<void>) | null = null;
let handleApi: (request: Request, path: string[]) => Promise<Response>;
let sql: import("postgres").Sql;

async function call(actor: Actor | null, method: string, route: string, body?: unknown) {
  const headers = new Headers({ origin: ORIGIN });
  if (actor) {
    headers.set("cookie", `sl_session=${actor.token}; sl_csrf=${actor.csrf}`);
    headers.set("x-settlark-csrf", actor.csrf);
  }
  if (body !== undefined) headers.set("content-type", "application/json");
  const response = await handleApi(new Request(`${ORIGIN}/api/v1/${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), route.split("?")[0]!.split("/"));
  return { status: response.status, body: (await response.json()) as Record<string, any> };
}

async function walletUser(address: string): Promise<Actor> {
  const [user] = await sql<{ id: string }[]>`insert into users (display_name) values ('New account') returning id`;
  await sql`insert into wallets (user_id, address, chain_id, is_primary) values (${user!.id}, ${address}, 44005, true)`;
  const token = randomBytes(32).toString("base64url");
  const csrf = randomBytes(24).toString("base64url");
  await sql`insert into sessions (user_id, token_hash, csrf_token, expires_at) values (${user!.id}, ${createHash("sha256").update(token).digest("hex")}, ${csrf}, now() + interval '1 day')`;
  return { userId: user!.id, token, csrf };
}

async function award(userId: string, mission: string, points: number, status: string, eventKey: string) {
  await sql`insert into points_ledger (user_id, season_id, mission, points, idempotency_key, event_key, rule_version, status, reason)
    values (${userId}, ${GENESIS}, ${mission}, ${points}, ${`idem:${userId}:${eventKey}`}, ${eventKey}, 'test', ${status}, ${status === "pending" ? "repeated counterparty" : ""})`;
}

describe.skipIf(!enabled)("rewards API (wallet-first users)", () => {
  let merchant: Actor;
  let other: Actor;
  let empty: Actor;

  beforeAll(async () => {
    const db = await createTestDatabase();
    drop = db.drop;
    process.env.DATABASE_URL = db.url;
    process.env.APP_ORIGIN = ORIGIN;
    process.env.SETTLARK_ENV = "development";
    ({ handleApi } = await import("../src/server/api"));
    const postgres = (await import("postgres")).default;
    sql = postgres(db.url, { max: 2, onnotice: () => {} });
    expect((await call(null, "GET", "auth/me")).status).toBeLessThan(500);
    merchant = await walletUser("0x1111111111111111111111111111111111111111");
    other = await walletUser("0x2222222222222222222222222222222222222222");
    empty = await walletUser("0x3333333333333333333333333333333333333333");
    await award(merchant.userId, "secure_wallet", 150, "credited", "wallet:0x1111");
    await award(merchant.userId, "first_received_payment", 500, "credited", `44005:${TX}:3`);
    await award(merchant.userId, "first_payout", 200, "pending", "44005:0xdead:1");
    await award(other.userId, "secure_wallet", 150, "credited", "wallet:0x2222");
  }, 60_000);

  afterAll(async () => {
    await sql?.end();
    await drop?.();
  });

  it("returns a serialisable balance with credited and pending kept apart", async () => {
    const res = await call(merchant, "GET", "rewards");
    expect(res.status).toBe(200);
    expect(res.body.credited).toBe("650");
    expect(res.body.lifetime).toBe("650");
    expect(res.body.pending).toBe("200");
    expect(res.body.level).toMatchObject({ name: "Builder", floor: "500", next: "2500", nextName: "Pioneer", toNext: "1850" });
    expect(res.body.season).toMatchObject({ name: "Genesis", ledger: "aevum", startsAt: "2026-12-07T00:00:00.000Z", endsAt: "2027-03-07T00:00:00.000Z" });
    expect(res.body.ledger).toHaveLength(3);
    const one = await call(merchant, "GET", "rewards?limit=1");
    expect(one.body.ledger).toHaveLength(1);
    expect(one.body).toMatchObject({ credited: "650", pending: "200", nextLedgerOffset: 1 });
  });

  it("derives mission state from the ledger", async () => {
    const res = await call(merchant, "GET", "rewards");
    const by = Object.fromEntries((res.body.missions as { key: string }[]).map((m) => [m.key, m]));
    expect(by.secure_wallet).toMatchObject({ state: "done", credited: "150", live: true });
    expect(by.first_received_payment).toMatchObject({ state: "done", points: "500" });
    expect(by.first_payout).toMatchObject({ state: "pending", pending: "200", credited: "0" });
    expect(by.first_checkout_sale).toMatchObject({ state: "open" });
    expect(by.configure_agent_policy).toMatchObject({ state: "open", live: false });
  });

  it("gives a user with no ledger an empty, valid view", async () => {
    const res = await call(empty, "GET", "rewards");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ credited: "0", pending: "0", rank: null, optIn: false, alias: null });
    expect(res.body.level.name).toBe("Explorer");
  });

  it("requires sign-in", async () => {
    await expect(call(null, "GET", "rewards")).rejects.toMatchObject({ status: 401 });
  });

  it("ranks opted-in users by credited points only; pending never counts; same alias is not merged", async () => {
    expect((await call(merchant, "POST", "rewards/opt-in", { alias: "lark", optIn: true })).status).toBe(200);
    expect((await call(other, "POST", "rewards/opt-in", { alias: "lark", optIn: true })).status).toBe(200);
    const board = await call(null, "GET", "leaderboard");
    expect(board.body.board).toEqual([
      { rank: 1, alias: "lark", points: "650" },
      { rank: 2, alias: "lark", points: "150" },
    ]);
    const page = await call(null, "GET", "leaderboard?limit=1&offset=1");
    expect(page.body.board).toEqual([{ rank: 2, alias: "lark", points: "150" }]);
    const mine = await call(merchant, "GET", "rewards");
    expect(mine.body).toMatchObject({ rank: 1, alias: "lark", optIn: true });
    expect((await call(other, "GET", "rewards")).body.rank).toBe(2);
    expect((await call(merchant, "POST", "rewards/opt-in", { alias: "lark", optIn: false })).status).toBe(200);
    expect((await call(null, "GET", "leaderboard")).body.board).toHaveLength(1);
  });

  it("finds the points a payment earned for the merchant's receipt, and nothing for someone else", async () => {
    const { rewardForPayment } = await import("../src/server/rewards");
    expect(await rewardForPayment(merchant.userId, TX)).toMatchObject({ mission: "first_received_payment", points: "500", status: "credited" });
    expect(await rewardForPayment(other.userId, TX)).toBeNull();
    expect(await rewardForPayment(merchant.userId, "not-a-hash")).toBeNull();
  });

  it("serializes one-time mission awards and checks the season's half-open time window", async () => {
    const { creditMission } = await import("../src/server/rewards");
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-11T12:00:00Z"));
    try {
      const first = await Promise.all(["first", "second"].map((key) => creditMission({
        userId: empty.userId, seasonId: GENESIS, mission: "first_issued_invoice", eventKey: key,
      })));
      expect(first.filter((decision) => decision.ok)).toHaveLength(1);
      clock.mockReturnValue(Date.parse("2027-03-07T00:00:00Z"));
      expect(await creditMission({
        userId: empty.userId, seasonId: GENESIS, mission: "secure_wallet", eventKey: "end-boundary",
      })).toMatchObject({ ok: false });
    } finally {
      clock.mockRestore();
    }
  });
});
