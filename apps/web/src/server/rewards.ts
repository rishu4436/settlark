/**
 * Rewards read model. Everything here is derived from `points_ledger`, `seasons` and the published rules in
 * `@settlark/core`; nothing is invented. BigInt values never leave this file as numbers: JSON cannot carry them
 * (the previous /rewards handler returned raw BigInts from `levelFor`, which made Response.json throw).
 */
import { and, desc, eq, gt, ilike, lte, sql } from "drizzle-orm";
import { decideAward, LEVELS, levelFor, MISSION_RULES, RULE_VERSION, type MissionKey } from "@settlark/core";
import { getDb, schema } from "@settlark/db";

export const GENESIS_SEASON = "00000000-0000-4000-8000-000000000001";
export const SANDBOX_SEASON = "00000000-0000-4000-8000-000000000002";

/** Missions the application actually awards today. The rest are published rules with no trigger wired yet. */
export const AWARDED_NOW: ReadonlySet<string> = new Set<MissionKey>([
  "secure_wallet",
  "verified_account",
  "first_issued_invoice",
  "first_received_payment",
  "first_checkout_sale",
  "first_payout",
  "welcome_referred",
]);

export type MissionState = "done" | "pending" | "open";

export type MissionView = {
  key: string;
  points: string;
  once: boolean;
  maxAwards: number | null;
  /** The app awards this mission today. False = rule is published, the trigger is not wired yet. */
  live: boolean;
  state: MissionState;
  /** Rows in the current season (credited + pending). */
  awards: number;
  /** Points earned for it (credited), and held for review (pending). */
  credited: string;
  pending: string;
};

type LedgerGroup = Pick<typeof schema.pointsLedger.$inferSelect, "seasonId" | "mission" | "status" | "points"> & { awards: number };

function summarize(rows: LedgerGroup[], seasonId: string) {
  let credited = 0n;
  let pending = 0n;
  for (const row of rows) {
    if (row.status === "credited") credited += BigInt(row.points);
    else if (row.status === "pending") pending += BigInt(row.points);
  }
  const season = rows.filter((row) => row.seasonId === seasonId);
  const missions: MissionView[] = Object.values(MISSION_RULES).map((rule) => {
    const mine = season.filter((row) => row.mission === rule.key && (row.status === "credited" || row.status === "pending"));
    const sum = (status: string) => mine.filter((row) => row.status === status).reduce((n, row) => n + BigInt(row.points), 0n);
    const state: MissionState = mine.some((row) => row.status === "credited") ? "done" : mine.length > 0 ? "pending" : "open";
    return {
      key: rule.key,
      points: rule.points.toString(),
      once: rule.once,
      maxAwards: rule.maxAwards ?? null,
      live: AWARDED_NOW.has(rule.key),
      state,
      awards: mine.reduce((total, row) => total + row.awards, 0),
      credited: sum("credited").toString(),
      pending: sum("pending").toString(),
    };
  });
  return { credited, pending, missions };
}

export function levelView(lifetime: bigint) {
  const level = levelFor(lifetime);
  return {
    name: level.name,
    floor: level.current.toString(),
    next: level.next === null ? null : level.next.toString(),
    nextName: level.next === null ? null : (LEVELS.find((l) => l.min === level.next)?.name ?? null),
    toNext: level.next === null ? null : (level.next - lifetime).toString(),
  };
}

export async function leaderboard(limit = 50, offset = 0, viewerId: string | null = null) {
  const rows = await getDb().execute<{ user_id: string; alias: string; points: string; rank: number }>(sql`
    with ranked as (
      select u.id as user_id, u.alias, sum(p.points)::text as points,
        row_number() over (order by sum(p.points) desc, u.alias collate "C" asc, u.id asc)::int as rank
      from points_ledger p join users u on u.id = p.user_id
      where p.season_id = ${GENESIS_SEASON} and p.status = 'credited'
        and u.leaderboard_opt_in and u.alias <> ''
      group by u.id, u.alias
    )
    select * from ranked where (rank > ${offset} and rank <= ${offset + limit}) or user_id = ${viewerId}::uuid
    order by rank
  `);
  return {
    rank: rows.find((row) => row.user_id === viewerId)?.rank ?? null,
    board: rows.filter((row) => row.rank > offset && row.rank <= offset + limit)
      .map(({ rank, alias, points }) => ({ rank, alias, points })),
  };
}

export async function rewardsFor(userId: string, limit = 50, offset = 0) {
  const database = getDb();
  const p = schema.pointsLedger;
  const [rows, groups, [season], [user], { rank }] = await Promise.all([
    database.select({ row: p, season: schema.seasons.name }).from(p).innerJoin(schema.seasons, eq(schema.seasons.id, p.seasonId))
      .where(eq(p.userId, userId)).orderBy(desc(p.createdAt), desc(p.id)).limit(limit + 1).offset(offset),
    database.select({ seasonId: p.seasonId, mission: p.mission, status: p.status,
      points: sql<string>`sum(${p.points})::text`, awards: sql<number>`count(*)::int`,
    }).from(p).where(eq(p.userId, userId)).groupBy(p.seasonId, p.mission, p.status),
    database.select().from(schema.seasons).where(eq(schema.seasons.id, GENESIS_SEASON)).limit(1),
    database.select({ alias: schema.users.alias, optIn: schema.users.leaderboardOptIn }).from(schema.users).where(eq(schema.users.id, userId)).limit(1),
    leaderboard(0, 0, userId),
  ]);
  const { credited, pending, missions } = summarize(groups, GENESIS_SEASON);
  return {
    ruleVersion: RULE_VERSION,
    disclaimer: "SLP are non-transferable application points. They are not a token, prize, or yield.",
    // Kept for older clients (/studio/rewards): lifetime is credited points only.
    lifetime: credited.toString(),
    credited: credited.toString(),
    pending: pending.toString(),
    level: levelView(credited),
    levels: LEVELS.map((l) => ({ name: l.name, min: l.min.toString() })),
    season: season ? { id: season.id, name: season.name, ledger: season.ledger, startsAt: season.startsAt.toISOString(), endsAt: season.endsAt.toISOString() } : null,
    missions,
    alias: user?.alias ?? null,
    optIn: user?.optIn ?? false,
    rank,
    nextLedgerOffset: rows.length > limit ? offset + limit : null,
    ledger: rows.slice(0, limit).map(({ row, season }) => ({
      id: row.id,
      mission: row.mission,
      points: row.points,
      status: row.status,
      reason: row.reason,
      createdAt: row.createdAt,
      season,
    })),
  };
}

/** Points for one on-chain payment event, for the merchant's receipt. Null when nothing was written (yet). */
export async function rewardForPayment(userId: string, txHash: string) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return null;
  const rows = await getDb().select().from(schema.pointsLedger).where(and(eq(schema.pointsLedger.userId, userId), ilike(schema.pointsLedger.eventKey, `%:${txHash}:%`)));
  const hit = rows[0];
  return hit ? { mission: hit.mission, points: hit.points, status: hit.status } : null;
}

/** Idempotent award of one mission (ledger idempotency key + decideAward). Used by sign-in, invoice issue and referral paths. */
export async function creditMission(input: {
  userId: string;
  mission: MissionKey;
  eventKey: string;
  seasonId: string;
  weekKey?: string;
  campaignPoints?: bigint;
}) {
  return getDb().transaction(async (database) => {
    await database.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, input.userId)).for("update");
    const now = new Date(Date.now());
    const [season] = await database.select({ id: schema.seasons.id }).from(schema.seasons).where(and(
      eq(schema.seasons.id, input.seasonId), lte(schema.seasons.startsAt, now), gt(schema.seasons.endsAt, now),
    )).limit(1);
    if (!season) return { ok: false as const, reason: "Season is closed" };
    const prior = await database
      .select()
      .from(schema.pointsLedger)
      .where(and(eq(schema.pointsLedger.userId, input.userId), eq(schema.pointsLedger.seasonId, input.seasonId)));
    const accepted = prior.filter((row) => row.status === "credited" || row.status === "pending");
    const decision = decideAward({
      ...input,
      alreadyAwardedMissions: accepted.map((row) => row.mission as MissionKey),
      awardsForMission: accepted.filter((row) => row.mission === input.mission).length,
      eventAlreadyUsedForPayment: accepted.some(
        (row) => row.eventKey === input.eventKey && ["first_received_payment", "first_checkout_sale", "first_payout"].includes(row.mission),
      ),
    });
    if (!decision.ok) return decision;
    const [award] = await database.insert(schema.pointsLedger).values({
      userId: input.userId,
      seasonId: input.seasonId,
      mission: input.mission,
      points: decision.points.toString(),
      idempotencyKey: decision.idempotencyKey,
      eventKey: input.eventKey,
      ruleVersion: decision.ruleVersion,
      status: "credited",
      reason: "",
    }).onConflictDoNothing().returning({ id: schema.pointsLedger.id });
    return award ? { ...decision, status: "credited" as const } : { ok: false as const, reason: "Award already recorded" };
  });
}
