"use client";

import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError, type Hex } from "viem";
import { waitForTransactionReceipt } from "wagmi/actions";
import { wagmiConfig } from "./wagmi";

/** Friendly text for Checkout / ERC-20 custom errors, from a simulation or a failed write. */
const REVERT_TEXT: Record<string, string> = {
  UnexpectedPayer: "This invoice can only be paid by the wallet it was sent to. Switch to that wallet.",
  IsCancelled: "The sender cancelled this invoice on chain. It can't be paid.",
  AlreadyPaid: "This invoice is already paid.",
  Expired: "This invoice has expired on chain.",
  UnknownPayment: "This invoice isn't published on chain yet.",
  TermsMismatch: "The invoice terms on chain don't match this page. Refresh and try again.",
  PaymentExists: "This invoice is already published on chain.",
  NotMerchant: "Only the wallet that sent this invoice can cancel it.",
  ZeroAmount: "The amount must be more than zero.",
  BadTerms: "The invoice terms are invalid.",
  ERC20InsufficientBalance: "Not enough tUSD8 in this wallet.",
  ERC20InsufficientAllowance: "The tUSD8 allowance is too low. Approve again.",
};

export function revertName(error: unknown): string | null {
  if (error instanceof BaseError) {
    const reverted = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) return reverted.data?.errorName ?? reverted.reason ?? null;
  }
  return null;
}

export function txErrorText(error: unknown, fallback = "The transaction failed"): string {
  if (error instanceof BaseError) {
    if (error.walk((e) => e instanceof UserRejectedRequestError)) return "You rejected the request in your wallet. Nothing was sent.";
    const name = revertName(error);
    if (name) return REVERT_TEXT[name] ?? `The contract rejected this: ${name}`;
    if (/insufficient funds/i.test(error.message)) return "Not enough tQDAY for the network fee.";
    return error.shortMessage || fallback;
  }
  if (error instanceof Error && error.message) return error.message.split("\n")[0]!;
  return fallback;
}

export class TxStillPending extends Error {
  constructor(readonly hash: Hex) {
    super("The network hasn't included this transaction yet. It may still confirm; we'll keep checking.");
    this.name = "TxStillPending";
  }
}

export type ReceiptOutcome = { status: "success" | "reverted"; hash: Hex; replaced: boolean; blockNumber: bigint };

/**
 * Wait for a receipt and say what really happened: success, reverted, sped-up/replaced (follow the new hash), or
 * cancelled by a replacement (treated as reverted). A timeout throws TxStillPending so the caller can resume later
 * instead of resubmitting while the outcome is unknown.
 */
export async function waitForOutcome(hash: Hex, chainId: number | undefined, timeoutMs = 180_000): Promise<ReceiptOutcome> {
  let current = hash;
  let replaced = false;
  let cancelled = false;
  try {
    const receipt = await waitForTransactionReceipt(wagmiConfig, {
      hash,
      chainId: chainId as never,
      timeout: timeoutMs,
      onReplaced: (r) => {
        replaced = true;
        current = r.transaction.hash;
        if (r.reason === "cancelled") cancelled = true;
      },
    });
    return { status: cancelled ? "reverted" : receipt.status === "success" ? "success" : "reverted", hash: receipt.transactionHash ?? current, replaced, blockNumber: receipt.blockNumber };
  } catch (error) {
    if (error instanceof BaseError && /timed? ?out|Timeout/i.test(error.name + error.message)) throw new TxStillPending(current);
    throw error;
  }
}

/** Pending transactions survive a refresh: one entry per invoice, cleared when the outcome is known. */
export type PendingTx = { hash: Hex; kind: "approve" | "pay" | "publish" | "cancel"; at: number; from?: string };
const KEY = (scope: string) => `settlark:pending:${scope}`;

export function savePending(scope: string, tx: PendingTx) {
  try {
    window.localStorage.setItem(KEY(scope), JSON.stringify(tx));
  } catch {
    // storage unavailable (private mode): recovery falls back to the server-side record
  }
}

export function loadPending(scope: string): PendingTx | null {
  try {
    const raw = window.localStorage.getItem(KEY(scope));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PendingTx;
    return /^0x[0-9a-fA-F]{64}$/.test(parsed.hash) ? parsed : null;
  } catch {
    return null;
  }
}

export function clearPending(scope: string) {
  try {
    window.localStorage.removeItem(KEY(scope));
  } catch {
    // ignore
  }
}
