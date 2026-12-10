"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./http";

export type MissionView = {
  key: string;
  points: string;
  once: boolean;
  maxAwards: number | null;
  live: boolean;
  state: "done" | "pending" | "open";
  awards: number;
  credited: string;
  pending: string;
};

export type RewardsData = {
  ruleVersion: string;
  disclaimer: string;
  lifetime: string;
  credited: string;
  pending: string;
  level: { name: string; floor: string; next: string | null; nextName: string | null; toNext: string | null };
  levels: { name: string; min: string }[];
  season: { id: string; name: string; ledger: string; startsAt: string; endsAt: string } | null;
  missions: MissionView[];
  alias: string | null;
  optIn: boolean;
  rank: number | null;
  ledger: { id: string; mission: string; points: string; status: string; reason: string; createdAt: string; season: string | null }[];
};

export type Referrals = { code: string | null; url: string | null; counts: { captured: number; verified: number }; singleLevel: boolean };
export type Board = { board: { rank: number; alias: string; points: string }[]; disclaimer: string };

export function useRewards(enabled = true) {
  return useQuery({ queryKey: ["rewards"], queryFn: () => api<RewardsData>("/api/v1/rewards"), enabled, retry: false, staleTime: 15_000 });
}

export function useReferrals(enabled = true) {
  return useQuery({ queryKey: ["referrals"], queryFn: () => api<Referrals>("/api/v1/referrals"), enabled, retry: false });
}

export function useLeaderboard(enabled = true) {
  return useQuery({ queryKey: ["leaderboard"], queryFn: () => api<Board>("/api/v1/leaderboard"), enabled, retry: false });
}

/** Plain-language copy for each published mission. Only describes what the rule in @settlark/core actually checks. */
export const MISSION_COPY: Record<string, { title: string; body: string; group: "start" | "money" | "build" | "invite" }> = {
  secure_wallet: { title: "Connect a wallet", body: "Sign in with your wallet. Your wallet is your account.", group: "start" },
  verified_account: { title: "Verify your email", body: "Optional. Confirm an email in Advanced tools.", group: "start" },
  complete_onboarding: { title: "Finish setup", body: "Complete onboarding in Advanced tools.", group: "start" },
  first_issued_invoice: { title: "Send your first invoice", body: "Prepare an invoice for someone to pay.", group: "money" },
  first_received_payment: { title: "Get your first payment", body: "Someone pays an invoice you sent. Counted after 5 confirmations.", group: "money" },
  first_checkout_sale: { title: "Make your first checkout sale", body: "A pay link or storefront sale lands on chain.", group: "money" },
  first_payout: { title: "Settle your first payout", body: "An escrow order you created settles on chain.", group: "money" },
  configure_agent_policy: { title: "Set an agent spending policy", body: "Give an agent a capped, revocable grant.", group: "build" },
  first_autonomous_workflow: { title: "Run a workflow on its own", body: "A published workflow completes without you.", group: "build" },
  connect_merchant_api: { title: "Connect the merchant API", body: "Create an API key and make a call.", group: "build" },
  invite_verified: { title: "Invite someone who joins", body: "A friend signs in from your link.", group: "invite" },
  activate_referred: { title: "Your invitee gets paid", body: "A friend you invited receives a first payment.", group: "invite" },
  refer_retained: { title: "Your invitee sticks around", body: "Active for 30 days across two separate days.", group: "invite" },
  weekly_usage: { title: "Weekly activity", body: "Use SETTLARK in a week to earn this each week.", group: "invite" },
  welcome_referred: { title: "Welcome bonus", body: "You joined from someone's invite link.", group: "invite" },
};

export const MISSION_GROUPS: { key: "start" | "money" | "build" | "invite"; title: string }[] = [
  { key: "start", title: "Get started" },
  { key: "money", title: "Move money" },
  { key: "invite", title: "Invite and stay" },
  { key: "build", title: "Build" },
];

export function missionTitle(key: string): string {
  return MISSION_COPY[key]?.title ?? key.replaceAll("_", " ");
}

export function formatPoints(value: string | bigint): string {
  return BigInt(value).toLocaleString("en-US");
}
