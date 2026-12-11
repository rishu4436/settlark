import { decodeEventLog, type Abi, type Address, type Hex, type Log, type PublicClient } from "viem";
import { FINALITY_BLOCKS } from "./abi.js";

export type StoredEvent = {
  id: string;
  chain_id: number;
  contract: string;
  tx_hash: string;
  log_index: number;
  block_number: number;
  block_hash: string;
  event_name: string;
  removed: boolean;
  created_at: Date | string;
};

export type VerifiedLog = {
  eventName: string;
  args: Record<string, unknown>;
  transactionHash: Hex;
  logIndex: number;
  blockNumber: bigint;
  blockHash: Hex;
  address: Address;
};

export function namedArgs(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== "object") return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args as Record<string, unknown>)) {
    if (/^\d+$/.test(key)) continue;
    out[key] = typeof value === "bigint" ? value.toString() : value;
  }
  return out;
}

export async function verifyStoredLog(client: PublicClient, abi: Abi, event: StoredEvent, head: bigint): Promise<VerifiedLog | null> {
  if (event.removed) return null;
  if (head < BigInt(event.block_number) + FINALITY_BLOCKS) return null;
  let receipt: Awaited<ReturnType<PublicClient["getTransactionReceipt"]>>;
  try {
    receipt = await client.getTransactionReceipt({ hash: event.tx_hash as Hex });
    if (receipt.status !== "success" || receipt.transactionHash.toLowerCase() !== event.tx_hash.toLowerCase() ||
        receipt.blockNumber !== BigInt(event.block_number) || receipt.blockHash.toLowerCase() !== event.block_hash.toLowerCase()) return null;
    const canonical = await client.getBlock({ blockNumber: receipt.blockNumber });
    if (canonical.hash.toLowerCase() !== receipt.blockHash.toLowerCase()) return null;
  } catch {
    return null;
  }
  const match = receipt.logs.find(
    (log) => !log.removed && log.logIndex === event.log_index && log.address.toLowerCase() === event.contract.toLowerCase(),
  );
  if (!match || match.topics.length === 0) return null;
  try {
    const decoded = decodeEventLog({
      abi,
      data: match.data,
      topics: match.topics as [Hex, ...Hex[]],
    });
    return {
      eventName: decoded.eventName ?? "Undecoded",
      args: namedArgs(decoded.args),
      transactionHash: receipt.transactionHash,
      logIndex: match.logIndex ?? event.log_index,
      blockNumber: receipt.blockNumber,
      blockHash: receipt.blockHash,
      address: match.address,
    };
  } catch {
    return null;
  }
}

export function jsonArgs(log: Log, abi: Abi): { eventName: string; args: Record<string, unknown> } {
  if (log.topics.length === 0) return { eventName: "Undecoded", args: { data: log.data } };
  try {
    const decoded = decodeEventLog({ abi, data: log.data, topics: log.topics as [Hex, ...Hex[]] });
    return { eventName: decoded.eventName ?? "Undecoded", args: namedArgs(decoded.args) };
  } catch {
    return { eventName: "Undecoded", args: { topics: [...log.topics], data: log.data } };
  }
}
