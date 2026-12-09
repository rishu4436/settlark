export const RULE_VERSION = "slp-rules-2026-12-07";

export const LEVELS = [
  { name: "Explorer", min: 0n },
  { name: "Builder", min: 500n },
  { name: "Pioneer", min: 2_500n },
  { name: "Professional", min: 10_000n },
  { name: "Elite", min: 30_000n },
  { name: "Genesis", min: 100_000n },
] as const;

/** One payment-activation mission per chain event. Different events may complete the other missions later. */
export const PAYMENT_ACTIVATION_MISSIONS = [
  "first_received_payment",
  "first_checkout_sale",
  "first_payout",
] as const;

export type MissionKey =
  | "verified_account"
  | "secure_wallet"
  | "complete_onboarding"
  | "first_issued_invoice"
  | "first_received_payment"
  | "first_checkout_sale"
  | "first_payout"
  | "configure_agent_policy"
  | "first_autonomous_workflow"
  | "connect_merchant_api"
  | "invite_verified"
  | "activate_referred"
  | "refer_retained"
  | "weekly_usage"
  | "welcome_referred"
  | "campaign_code";

export type MissionRule = {
  key: MissionKey;
  points: bigint;
  once: boolean;
  maxAwards?: number;
};

export const MISSION_RULES: Record<Exclude<MissionKey, "campaign_code">, MissionRule> = {
  verified_account: { key: "verified_account", points: 100n, once: true },
  secure_wallet: { key: "secure_wallet", points: 150n, once: true },
  complete_onboarding: { key: "complete_onboarding", points: 100n, once: true },
  first_issued_invoice: { key: "first_issued_invoice", points: 50n, once: true },
  first_received_payment: { key: "first_received_payment", points: 500n, once: true },
  first_checkout_sale: { key: "first_checkout_sale", points: 300n, once: true },
  first_payout: { key: "first_payout", points: 200n, once: true },
  configure_agent_policy: { key: "configure_agent_policy", points: 100n, once: true },
  first_autonomous_workflow: { key: "first_autonomous_workflow", points: 500n, once: true },
  connect_merchant_api: { key: "connect_merchant_api", points: 300n, once: true },
  invite_verified: { key: "invite_verified", points: 100n, once: false, maxAwards: 100 },
  activate_referred: { key: "activate_referred", points: 500n, once: false, maxAwards: 100 },
  refer_retained: { key: "refer_retained", points: 1_000n, once: false, maxAwards: 100 },
  weekly_usage: { key: "weekly_usage", points: 150n, once: false },
  welcome_referred: { key: "welcome_referred", points: 100n, once: true },
};

export type AwardInput = {
  mission: MissionKey;
  userId: string;
  eventKey: string;
  seasonId: string;
  weekKey?: string;
  campaignPoints?: bigint;
  alreadyAwardedMissions: MissionKey[];
  awardsForMission: number;
  eventAlreadyUsedForPayment: boolean;
};

export type AwardDecision =
  | { ok: true; points: bigint; idempotencyKey: string; ruleVersion: string }
  | { ok: false; reason: string };

export function levelFor(lifetime: bigint): { name: string; current: bigint; next: bigint | null } {
  let current: (typeof LEVELS)[number] = LEVELS[0]!;
  for (const level of LEVELS) {
    if (lifetime >= level.min) current = level;
  }
  const index = LEVELS.findIndex((level) => level.name === current.name);
  const next = LEVELS[index + 1]?.min ?? null;
  return { name: current.name, current: current.min, next };
}

export function decideAward(input: AwardInput): AwardDecision {
  if (input.mission === "campaign_code") {
    if (input.campaignPoints === undefined || input.campaignPoints <= 0n) {
      return { ok: false, reason: "Campaign points are not configured" };
    }
    if (input.alreadyAwardedMissions.includes("campaign_code") && input.awardsForMission > 0) {
      return { ok: false, reason: "Campaign code already used" };
    }
  }
  const rule = input.mission === "campaign_code" ? null : MISSION_RULES[input.mission];
  const points = input.mission === "campaign_code" ? input.campaignPoints! : rule!.points;
  if (rule?.once && input.alreadyAwardedMissions.includes(input.mission)) {
    return { ok: false, reason: "Mission already completed" };
  }
  if (rule?.maxAwards !== undefined && input.awardsForMission >= rule.maxAwards) {
    return { ok: false, reason: "Mission cap reached" };
  }
  const payment = (PAYMENT_ACTIVATION_MISSIONS as readonly string[]).includes(input.mission);
  if (payment && input.eventAlreadyUsedForPayment) {
    return { ok: false, reason: "This payment already activated another mission" };
  }
  if (payment && input.alreadyAwardedMissions.includes(input.mission)) {
    return { ok: false, reason: "Mission already completed" };
  }
  const idempotencyKey = [
    RULE_VERSION,
    input.seasonId,
    input.mission,
    input.userId,
    input.mission === "weekly_usage" ? input.weekKey ?? "missing-week" : input.eventKey,
  ].join(":");
  if (input.mission === "weekly_usage" && !input.weekKey) {
    return { ok: false, reason: "Weekly mission requires a week key" };
  }
  return { ok: true, points, idempotencyKey, ruleVersion: RULE_VERSION };
}

/** Retained testnet merchant: registered >= 30 days and qualifying activity on at least 2 distinct UTC days. */
export function retainedMerchant(input: {
  registeredAt: number;
  now: number;
  activeDays: string[];
}): boolean {
  const thirtyDays = 30 * 24 * 60 * 60 * 1000;
  const uniqueDays = new Set(input.activeDays);
  return input.now - input.registeredAt >= thirtyDays && uniqueDays.size >= 2;
}
