import { createPublicClient, http, type Address, type PublicClient } from "viem";
import { chainById } from "@settlark/chain";
import { MAX_LOG_SPAN, REORG_REWIND, type WatchedContract } from "./abi.js";
import { toJson, type Sql } from "./db.js";
import { assertHttpsRpc, type Env } from "./env.js";
import { jsonArgs } from "./verifyLog.js";

export type IndexReport = { contracts: { contract: string; lastBlock: number | null; head: number | null }[]; error: string | null; stored: number };

function clientFor(env: Env): PublicClient {
  assertHttpsRpc(env.rpcUrl, env.settlarkEnv);
  const chain = chainById(env.chainId);
  if (!chain) throw new Error(`Chain ${env.chainId} is not enabled`);
  return createPublicClient({ chain, transport: http(env.rpcUrl, { timeout: 20_000 }) });
}

async function rewindIfNeeded(sql: Sql, client: PublicClient, chainId: number, address: string, lastBlock: number, lastHash: string): Promise<void> {
  if (lastBlock < 0) return;
  const block = await client.getBlock({ blockNumber: BigInt(lastBlock) });
  if (block.hash.toLowerCase() === lastHash.toLowerCase()) return;
  const rewindTo = Math.max(0, lastBlock - REORG_REWIND);
  await sql`
    update chain_events
    set removed = true
    where chain_id = ${chainId}
      and lower(contract) = lower(${address})
      and block_number >= ${rewindTo}
      and removed = false
  `;
  if (rewindTo === 0) {
    await sql`
      update indexer_checkpoints
      set last_block = -1, last_hash = ${`0x${"00".repeat(32)}`}
      where chain_id = ${chainId} and lower(contract) = lower(${address})
    `;
    return;
  }
  const parent = await client.getBlock({ blockNumber: BigInt(rewindTo - 1) });
  await sql`
    update indexer_checkpoints
    set last_block = ${rewindTo - 1}, last_hash = ${parent.hash}
    where chain_id = ${chainId} and lower(contract) = lower(${address})
  `;
}

async function scanContract(sql: Sql, client: PublicClient, chainId: number, watched: WatchedContract, startBlock: number | null, head: bigint): Promise<number> {
  const address = watched.address.toLowerCase();
  const rows = await sql<{ last_block: number; last_hash: string }[]>`
    select last_block, last_hash from indexer_checkpoints
    where chain_id = ${chainId} and lower(contract) = ${address}
  `;
  const checkpoint = rows[0];
  if (!checkpoint && startBlock == null) {
    const block = await client.getBlock({ blockNumber: head });
    await sql`
      insert into indexer_checkpoints (chain_id, contract, last_block, last_hash)
      values (${chainId}, ${address}, ${Number(head)}, ${block.hash})
      on conflict (chain_id, contract) do update set last_block = excluded.last_block, last_hash = excluded.last_hash
    `;
    return 0;
  }
  if (checkpoint) await rewindIfNeeded(sql, client, chainId, address, checkpoint.last_block, checkpoint.last_hash);
  const fresh = await sql<{ last_block: number }[]>`
    select last_block from indexer_checkpoints
    where chain_id = ${chainId} and lower(contract) = ${address}
  `;
  const from = fresh[0] ? BigInt(fresh[0].last_block) + 1n : BigInt(startBlock ?? 0);
  if (from > head) return 0;
  let span = MAX_LOG_SPAN;
  let to = from + span - 1n;
  if (to > head) to = head;
  if (to - from + 1n > MAX_LOG_SPAN) throw new Error("log span exceeds 1000 blocks");
  let logs: Awaited<ReturnType<PublicClient["getLogs"]>> | null = null;
  while (span >= 1n) {
    to = from + span - 1n;
    if (to > head) to = head;
    if (to - from + 1n > MAX_LOG_SPAN) to = from + MAX_LOG_SPAN - 1n;
    try {
      logs = await client.getLogs({ address: watched.address, fromBlock: from, toBlock: to });
      break;
    } catch (error) {
      if (span === 1n) throw error;
      span = span / 2n;
      if (span < 1n) span = 1n;
    }
  }
  if (!logs) return 0;
  for (const entry of logs) {
    if (entry.blockNumber == null || entry.logIndex == null || entry.transactionHash == null || entry.blockHash == null) continue;
    const decoded = jsonArgs(entry, watched.abi);
    await sql`
      insert into chain_events (chain_id, contract, tx_hash, log_index, block_number, block_hash, event_name, payload, removed)
      values (
        ${chainId},
        ${address},
        ${entry.transactionHash},
        ${entry.logIndex},
        ${Number(entry.blockNumber)},
        ${entry.blockHash},
        ${decoded.eventName},
        ${sql.json(toJson({ args: decoded.args, source: "eth_getLogs" }))},
        false
      )
      on conflict (chain_id, tx_hash, log_index)
      do update set
        block_number = excluded.block_number,
        block_hash = excluded.block_hash,
        event_name = excluded.event_name,
        payload = excluded.payload,
        contract = excluded.contract,
        removed = false
    `;
  }
  const tip = await client.getBlock({ blockNumber: to });
  await sql`
    insert into indexer_checkpoints (chain_id, contract, last_block, last_hash)
    values (${chainId}, ${address}, ${Number(to)}, ${tip.hash})
    on conflict (chain_id, contract) do update set last_block = excluded.last_block, last_hash = excluded.last_hash
  `;
  return logs.length;
}

export async function runIndexer(sql: Sql, env: Env, contracts: WatchedContract[]): Promise<{ report: IndexReport; client: PublicClient | null }> {
  const report: IndexReport = { contracts: [], error: null, stored: 0 };
  if (contracts.length === 0) return { report, client: null };
  let client: PublicClient;
  try {
    client = clientFor(env);
  } catch (error) {
    report.error = error instanceof Error ? error.message : "indexer unavailable";
    return { report, client: null };
  }
  try {
    const head = await client.getBlockNumber();
    for (const watched of contracts) {
      const stored = await scanContract(sql, client, env.chainId, watched, env.startBlock, head);
      report.stored += stored;
      const checkpoint = await sql<{ last_block: number }[]>`
        select last_block from indexer_checkpoints
        where chain_id = ${env.chainId} and lower(contract) = ${watched.address.toLowerCase()}
      `;
      report.contracts.push({
        contract: watched.name,
        lastBlock: checkpoint[0]?.last_block ?? null,
        head: Number(head),
      });
    }
    return { report, client };
  } catch (error) {
    report.error = error instanceof Error ? error.message : "indexer failed";
    return { report, client };
  }
}

export function contractAbi(contracts: WatchedContract[], address: string) {
  return contracts.find((item) => item.address.toLowerCase() === address.toLowerCase())?.abi ?? null;
}

export type { Address };
