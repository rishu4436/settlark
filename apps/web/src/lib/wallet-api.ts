"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "./http";

export type Who = { address: string; handle: string | null };

export type DisplayStatus = "draft" | "sent" | "paid" | "overdue" | "cancelled";

export type WalletInvoice = {
  id: string;
  number: string;
  status: string;
  displayStatus: DisplayStatus;
  amount: string;
  amountDisplay: string;
  subtotal: string;
  discount: string;
  taxBps: number;
  memo: string;
  dueAt: string | null;
  createdAt: string;
  issuedAt: string | null;
  paidAt: string | null;
  txHash: string | null;
  explorer: string | null;
  from: Who;
  to: Who | null;
  publicPath: string;
  paymentId: string | null;
  paymentRef: string | null;
  termsHash: string | null;
  publishExpiry: string;
  acceptedTokens: string[];
  senderName: string | null;
};

export type Profile = {
  address: string;
  handle: string | null;
  claimedAt: string | null;
  changedAt: string | null;
  nextChangeAt: string | null;
  canChangeNow: boolean;
  prefs: { acceptedTokens: string[]; defaultNote: string; senderName: string; senderDetails: string };
  supportedTokens: string[];
};

export type Resolved =
  | { kind: "address"; address: string; handle: string | null }
  | { kind: "username"; address: string; handle: string }
  | { kind: "unknown_username"; handle: string }
  | { kind: "invalid"; reason: string }
  | { kind: "empty" };

export type Contact = { id: string; address: string; label: string; handle: string | null };
export type RecentRecipient = { address: string; handle: string | null; lastAt: string };

export type ActivityItem = {
  id: string;
  kind: "invoice_sent" | "invoice_received" | "payment_received" | "payment_sent";
  at: string;
  invoice: WalletInvoice;
};

export type FeeEstimate = {
  amount: string;
  platformFee: string;
  tokenTotal: string;
  tokenSymbol: string;
  gasUnits: string;
  gasPriceWei: string | null;
  networkFeeWei: string | null;
  nativeSymbol: string;
  steps: number;
  needsApproval: boolean;
  source: string;
  label: string;
};

export function useProfile(enabled = true) {
  return useQuery({ queryKey: ["profile"], queryFn: () => api<Profile>("/api/v1/me/profile"), enabled });
}

export function useInvoices(box: "sent" | "received", enabled = true) {
  return useQuery({ queryKey: ["invoices", box], queryFn: () => api<{ invoices: WalletInvoice[]; me: string }>(`/api/v1/invoices/${box}`), enabled });
}

export function useActivity(enabled = true) {
  return useQuery({ queryKey: ["activity"], queryFn: () => api<{ items: ActivityItem[]; me: string }>("/api/v1/activity"), enabled });
}

export function useContacts(enabled = true) {
  return useQuery({ queryKey: ["contacts"], queryFn: () => api<{ contacts: Contact[]; recent: RecentRecipient[] }>("/api/v1/contacts"), enabled });
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [current, setCurrent] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setCurrent(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return current;
}

export function useResolve(raw: string) {
  const q = useDebounced(raw.trim(), 250);
  return useQuery({
    queryKey: ["resolve", q.toLowerCase()],
    queryFn: () => api<Resolved>(`/api/v1/usernames/resolve?q=${encodeURIComponent(q)}`),
    enabled: q.length > 0,
    staleTime: 30_000,
  });
}

export function useFeeEstimate(amount: string | null | undefined, payer?: string | null) {
  return useQuery({
    queryKey: ["fees", amount, payer ?? ""],
    queryFn: () => api<FeeEstimate>(`/api/v1/fees/estimate?amount=${amount}${payer ? `&payer=${payer}` : ""}`),
    enabled: Boolean(amount && /^\d+$/.test(amount) && amount !== "0"),
    staleTime: 30_000,
  });
}

export function shortAddr(address: string | null | undefined): string {
  if (!address) return "—";
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function whoLabel(who: Who | null | undefined): string {
  if (!who) return "Anyone with the link";
  return who.handle ? `@${who.handle}` : shortAddr(who.address);
}

/** tQDAY wei → short decimal string (18 decimals). */
export function formatNative(wei: string | null | undefined): string {
  if (!wei) return "—";
  const value = BigInt(wei);
  const whole = value / 10n ** 18n;
  const frac = (value % 10n ** 18n).toString().padStart(18, "0").slice(0, 6).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}
