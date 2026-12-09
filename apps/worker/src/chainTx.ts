import { createPublicClient, createWalletClient, http, isHex, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chainById, isPublicAnvilKey } from "@settlark/chain";
import type { Sql } from "./db.js";
import { assertHttpsRpc, type Env } from "./env.js";
import { PermanentJobError, SignerMissingError } from "./errors.js";
import { escrowStatusAbi } from "./abi.js";

export type TxOutcome = { state: "broadcast" | "pending" | "confirmed" | "reverted" | "observed"; txHash: Hex | null };

function normalizeKey(raw: string): Hex {
  const key = raw.startsWith("0x") ? raw : `0x${raw}`;
  if (!isHex(key) || key.length !== 66) throw new PermanentJobError("WORKER_SIGNER_KEY is not a 32-byte hex key");
  return key;
}

export function requireSigner(env: Env, chainId: number): Hex {
  if (!env.signerKey) throw new SignerMissingError();
  const key = normalizeKey(env.signerKey);
  if (chainId === 44005 && isPublicAnvilKey(key)) throw new PermanentJobError("Refusing a public Anvil key on chain 44005");
  return key;
}

async function findLostTx(client: PublicClient, signer: Address, nonce: number, to: Address): Promise<Hex | null> {
  const head = await client.getBlockNumber();
  const start = head > 20n ? head - 20n : 0n;
  for (let blockNumber = head; blockNumber >= start; blockNumber -= 1n) {
    const block = await client.getBlock({ blockNumber, includeTransactions: true });
    for (const tx of block.transactions) {
      if (typeof tx === "string") continue;
      if (tx.from.toLowerCase() === signer.toLowerCase() && tx.nonce === nonce && tx.to?.toLowerCase() === to.toLowerCase()) {
        return tx.hash;
      }
    }
  }
  return null;
}

export async function submitLegacyCall(sql: Sql, env: Env, input: {
  chainId: number;
  intentKey: string;
  to: Address;
  data: Hex;
  payload: Record<string, unknown>;
  escrowOrder?: Hex;
}): Promise<TxOutcome> {
  assertHttpsRpc(env.rpcUrl, env.settlarkEnv);
  const chain = chainById(input.chainId);
  if (!chain) throw new PermanentJobError(`Chain ${input.chainId} is not enabled`);
  const key = requireSigner(env, input.chainId);
  const account = privateKeyToAccount(key);
  const transport = http(env.rpcUrl, { timeout: 20_000 });
  const publicClient = createPublicClient({ chain, transport });
  const wallet = createWalletClient({ account, chain, transport });

  const existing = await sql<{ status: string; nonce: number | null; tx_hash: string | null; payload: { data?: string } | null }[]>`
    select status, nonce, tx_hash, payload from tx_submissions where intent_key = ${input.intentKey}
  `;
  const prior = existing[0];
  if (prior?.tx_hash) {
    const receipt = await publicClient.getTransactionReceipt({ hash: prior.tx_hash as Hex }).catch(() => null);
    if (receipt?.status === "success") return { state: "confirmed", txHash: prior.tx_hash as Hex };
    if (receipt?.status === "reverted") {
      await sql`update tx_submissions set status = 'reverted' where intent_key = ${input.intentKey}`;
      return { state: "reverted", txHash: prior.tx_hash as Hex };
    }
    const latest = await publicClient.getTransactionCount({ address: account.address, blockTag: "latest" });
    const pending = await publicClient.getTransactionCount({ address: account.address, blockTag: "pending" });
    let onChain = 0;
    if (input.escrowOrder && env.escrow) {
      onChain = Number(await publicClient.readContract({
        address: env.escrow,
        abi: escrowStatusAbi,
        functionName: "statusOf",
        args: [input.escrowOrder],
      }));
    }
    if (onChain === 3 || onChain === 4 || onChain === 5) return { state: "observed", txHash: prior.tx_hash as Hex };
    if (pending > latest) return { state: "pending", txHash: prior.tx_hash as Hex };
    if (prior.nonce != null && latest > prior.nonce) {
      const found = await findLostTx(publicClient, account.address, prior.nonce, input.to);
      if (found) {
        await sql`update tx_submissions set tx_hash = ${found}, status = 'broadcast' where intent_key = ${input.intentKey}`;
        return { state: "pending", txHash: found };
      }
      throw new PermanentJobError("nonce consumed but transaction not found; not retrying blindly");
    }
    let stillKnown = false;
    try {
      stillKnown = (await publicClient.getTransaction({ hash: prior.tx_hash as Hex })) != null;
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (!/not found|could not be found/i.test(message)) return { state: "pending", txHash: prior.tx_hash as Hex };
    }
    if (stillKnown || prior.nonce == null || latest !== prior.nonce) return { state: "pending", txHash: prior.tx_hash as Hex };
  }

  if (prior?.payload?.data && prior.payload.data.toLowerCase() !== input.data.toLowerCase()) {
    throw new PermanentJobError("prepared transaction payload changed; not replacing it");
  }
  if (input.escrowOrder && env.escrow) {
    const onChain = Number(await publicClient.readContract({
      address: env.escrow,
      abi: escrowStatusAbi,
      functionName: "statusOf",
      args: [input.escrowOrder],
    }));
    if (onChain === 0) throw new PermanentJobError("escrow has no such order");
    if (onChain === 3 || onChain === 4 || onChain === 5) return { state: "observed", txHash: null };
    if (onChain !== 1 && onChain !== 2) throw new PermanentJobError(`escrow status ${onChain} cannot be settled`);
  }

  const gasEstimate = await publicClient.estimateGas({ account: account.address, to: input.to, data: input.data });
  const gas = (gasEstimate * 120n) / 100n;
  const gasPrice = await publicClient.getGasPrice();
  const nonce = prior?.nonce ?? (await publicClient.getTransactionCount({ address: account.address, blockTag: "pending" }));
  if (!prior) {
    const inserted = await sql`
      insert into tx_submissions (chain_id, signer, nonce, intent_key, status, payload)
      values (${input.chainId}, ${account.address}, ${nonce}, ${input.intentKey}, 'prepared', ${sql.json({ ...input.payload, to: input.to, data: input.data })})
      on conflict (intent_key) do nothing
      returning id
    `;
    if (inserted.length === 0) throw new Error("submission already prepared; reconcile before retry");
  }
  const txHash = await wallet.sendTransaction({ account, chain, type: "legacy", to: input.to, data: input.data, gas, gasPrice, nonce });
  await sql`update tx_submissions set tx_hash = ${txHash}, status = 'broadcast' where intent_key = ${input.intentKey}`;
  return { state: "broadcast", txHash };
}
