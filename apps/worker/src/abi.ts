import { parseAbi, type Abi, type Address } from "viem";
import { batchAbi, checkoutAbi, claimAbi, escrowAbi, subscriptionAbi } from "@settlark/chain";
import type { Env } from "./env.js";

const openedAbi = parseAbi([
  "event Opened(bytes32 indexed subId, address indexed payer, address indexed merchant, address executor, uint256 amountPerPeriod, uint256 aggregateCap, uint64 expiry)",
]);
const cancelledAbi = parseAbi(["event Cancelled(bytes32 indexed paymentId, address indexed merchant)"]);

export type WatchedContract = { name: string; address: Address; abi: Abi };

export function watchedContracts(env: Env): WatchedContract[] {
  const rows: WatchedContract[] = [];
  if (env.checkout) rows.push({ name: "checkout", address: env.checkout, abi: [...checkoutAbi, ...cancelledAbi] });
  if (env.escrow) rows.push({ name: "escrow", address: env.escrow, abi: escrowAbi });
  if (env.claimEscrow) rows.push({ name: "claim", address: env.claimEscrow, abi: claimAbi });
  if (env.batchPayout) rows.push({ name: "batch", address: env.batchPayout, abi: batchAbi });
  if (env.subscription) rows.push({ name: "subscription", address: env.subscription, abi: [...subscriptionAbi, ...openedAbi] });
  return rows;
}

export const escrowStatusAbi = parseAbi(["function statusOf(bytes32 orderId) view returns (uint8)"]);

export const FINALITY_BLOCKS = 5n;
export const MAX_LOG_SPAN = 1000n;
export const REORG_REWIND = 20;
