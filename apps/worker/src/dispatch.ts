import type { PublicClient } from "viem";
import { handleAgent } from "./agent.js";
import type { WatchedContract } from "./abi.js";
import type { Sql } from "./db.js";
import type { Env } from "./env.js";
import { PermanentJobError } from "./errors.js";
import type { JobRow } from "./jobs.js";
import { handlePayroll } from "./payroll.js";
import { handleReward } from "./rewards.js";
import { handleSubscription } from "./subscriptions.js";
import { handleWebhook } from "./webhooks.js";

export async function dispatch(sql: Sql, env: Env, job: JobRow, client: PublicClient | null, contracts: WatchedContract[], head: bigint): Promise<string | null> {
  if (job.type === "reward") {
    if (!client) throw new Error("reward job needs the configured HTTPS RPC");
    return handleReward(sql, client, contracts, head, job);
  }
  if (job.type === "agent_execute" || job.type === "agent_settle") return handleAgent(sql, env, job);
  if (job.type === "webhook") return handleWebhook(sql, env, job);
  if (job.type === "payroll") return handlePayroll(sql, env, job);
  if (job.type === "subscription") return handleSubscription(sql, env, job);
  throw new PermanentJobError(`unknown job type ${job.type}`);
}
