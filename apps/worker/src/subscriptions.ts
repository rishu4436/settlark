import { encodeFunctionData, isHex, type Hex } from "viem";
import { subscriptionAbi } from "@settlark/chain";
import { submitLegacyCall } from "./chainTx.js";
import type { Sql } from "./db.js";
import type { Env } from "./env.js";
import { ExecutionDisabledError, PermanentJobError } from "./errors.js";
import type { JobRow } from "./jobs.js";
import { jobPayload } from "./jobs.js";

export async function handleSubscription(sql: Sql, env: Env, job: JobRow): Promise<string> {
  if (!env.subscriptionExecution) throw new ExecutionDisabledError("SUBSCRIPTION_EXECUTION");
  const subscriptionId = jobPayload(job).subscriptionId;
  if (typeof subscriptionId !== "string") throw new PermanentJobError("subscription job has no id");
  if (!env.subscription) throw new PermanentJobError("SUBSCRIPTION_ADDRESS is not configured");
  const rows = await sql<{ id: string; sub_key: string; active: boolean; chain_id: number }[]>`
    select id, sub_key, active, chain_id from subscriptions where id = ${subscriptionId}
  `;
  const sub = rows[0];
  if (!sub) throw new PermanentJobError("subscription not found");
  if (!sub.active) return "subscription inactive";
  if (!isHex(sub.sub_key) || sub.sub_key.length !== 66) throw new PermanentJobError("sub_key is not the bytes32 used on chain");
  const data = encodeFunctionData({ abi: subscriptionAbi, functionName: "charge", args: [sub.sub_key as Hex] });
  const outcome = await submitLegacyCall(sql, env, {
    chainId: sub.chain_id,
    intentKey: `subscription:${sub.id}`,
    to: env.subscription,
    data,
    payload: { kind: "subscription.charge", subscriptionId: sub.id, subKey: sub.sub_key },
  });
  if (outcome.state === "reverted") throw new PermanentJobError("subscription charge reverted");
  if (outcome.state === "confirmed" || outcome.state === "observed") return "charge observed; indexer updates the subscription";
  throw new Error("receipt missing; nonce and on-chain status were reconciled");
}
