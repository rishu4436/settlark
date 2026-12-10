/**
 * Rewards read model. Everything here is derived from `points_ledger`, `seasons` and the published rules in
 * `@settlark/core`; nothing is invented. BigInt values never leave this file as numbers: JSON cannot carry them
 * (the previous /rewards handler returned raw BigInts from `levelFor`, which made Response.json throw).
 */
import { and, desc, eq, ilike } from "drizzle-orm";
import { decideAward, LEVELS, levelFor, MISSION_RULES, reviewDecision, RULE_VERSION, type MissionKey } from "@settlark/core";
import { getDb, schema } from "@settlark/db";

export const GENESIS_SEASON = "00000000-0000-4000-8000-000000000001";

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

type LedgerRow = typeof schema.pointsLedger.$inferSelect;

export function summarize(rows: LedgerRow[], seasonId: string) {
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
      awards: mine.length,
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

export async function leaderboard(limit = 50) {
  const rows = await getDb()
    .select({ userId: schema.pointsLedger.userId, alias: schema.users.alias, points: schema.pointsLedger.points, status: schema.pointsLedger.status, optIn: schema.users.leaderboardOptIn })
    .from(schema.pointsLedger)
    .innerJoin(schema.users, eq(schema.users.id, schema.pointsLedger.userId))
    .where(eq(schema.pointsLedger.seasonId, GENESIS_SEASON));
  const totals = new Map<string, { alias: string; points: bigint }>();
  for (const row of rows) {
    if (!row.optIn || !row.alias || row.status !== "credited") continue;
    const entry = totals.get(row.userId) ?? { alias: row.alias, points: 0n };
    entry.points += BigInt(row.points);
    totals.set(row.userId, entry);
  }
  // Rows are keyed per user so two users who picked the same alias are not merged into one entry.
  const ranked = [...totals.entries()]
    .map(([userId, v]) => ({ userId, alias: v.alias, points: v.points }))
    .sort((a, b) => (a.points === b.points ? a.alias.localeCompare(b.alias) : a.points > b.points ? -1 : 1));
  return { ranked, board: ranked.slice(0, limit).map((r, i) => ({ rank: i + 1, alias: r.alias, points: r.points.toString() })) };
}

export async function rewardsFor(userId: string) {
  const database = getDb();
  const rows = await database.select().from(schema.pointsLedger).where(eq(schema.pointsLedger.userId, userId)).orderBy(desc(schema.pointsLedger.createdAt));
  const [season] = await database.select().from(schema.seasons).where(eq(schema.seasons.id, GENESIS_SEASON)).limit(1);
  const [user] = await database.select({ alias: schema.users.alias, optIn: schema.users.leaderboardOptIn }).from(schema.users).where(eq(schema.users.id, userId)).limit(1);
  const { credited, pending, missions } = summarize(rows, GENESIS_SEASON);
  const { ranked } = await leaderboard();
  const position = ranked.findIndex((r) => r.userId === userId);
  const seasons = new Map(
    (await database.select({ id: schema.seasons.id, name: schema.seasons.name }).from(schema.seasons)).map((s) => [s.id, s.name]),
  );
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
    rank: position >= 0 ? position + 1 : null,
    ledger: rows.map((row) => ({
      id: row.id,
      mission: row.mission,
      points: row.points,
      status: row.status,
      reason: row.reason,
      createdAt: row.createdAt,
      season: seasons.get(row.seasonId) ?? null,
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
  const database = getDb();
  const prior = await database
    .select()
    .from(schema.pointsLedger)
    .where(and(eq(schema.pointsLedger.userId, input.userId), eq(schema.pointsLedger.seasonId, input.seasonId)));
  const credited = prior.filter((row) => row.status === "credited" || row.status === "pending");
  const decision = decideAward({
    mission: input.mission,
    userId: input.userId,
    eventKey: input.eventKey,
    seasonId: input.seasonId,
    weekKey: input.weekKey,
    campaignPoints: input.campaignPoints,
    alreadyAwardedMissions: credited.map((row) => row.mission as MissionKey),
    awardsForMission: credited.filter((row) => row.mission === input.mission).length,
    eventAlreadyUsedForPayment: credited.some(
      (row) => row.eventKey === input.eventKey && ["first_received_payment", "first_checkout_sale", "first_payout"].includes(row.mission),
    ),
  });
  if (!decision.ok) return decision;
  const risk = reviewDecision({
    sameOwnerPayment: false,
    repeatedCounterpartyCount: 0,
    referralsLastDay: 0,
    accountsFromNetworkLastHour: 0,
    loopDetected: false,
  });
  const status = risk.hold ? "pending" : "credited";
  await database.insert(schema.pointsLedger).values({
    userId: input.userId,
    seasonId: input.seasonId,
    mission: input.mission,
    points: decision.points.toString(),
    idempotencyKey: decision.idempotencyKey,
    eventKey: input.eventKey,
    ruleVersion: decision.ruleVersion,
    status,
    reason: risk.hold ? risk.reasons.join("; ") : "",
  }).onConflictDoNothing();
  return { ...decision, status };
}
