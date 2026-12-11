import { watchedContracts } from "./abi.js";
import { closeSql, getSql } from "./db.js";
import { readEnv } from "./env.js";
import { ExecutionDisabledError, SignerMissingError, asError } from "./errors.js";
import { applyFinalEvents, enqueueAgentOrders, enqueueFlaggedWork } from "./effects.js";
import { runIndexer } from "./indexer.js";
import { completeJob, failJob, heartbeat, leaseJob, parkJob, recoverJobs, type RecoveryReport } from "./jobs.js";
import { log, rpcHost, safeError } from "./log.js";
import { dispatch } from "./dispatch.js";
import { ensureSeasons } from "./seasons.js";
import { writeFileSync } from "node:fs";

const env = readEnv();
if (!env.databaseUrl) {
  console.error("DATABASE_URL is not configured. The worker will not start and no transaction will be sent.");
  process.exit(1);
}

let stopped = false;
process.on("SIGINT", () => {
  stopped = true;
});
process.on("SIGTERM", () => {
  stopped = true;
});

async function cycle(sql: ReturnType<typeof getSql>, cycleNo: number): Promise<void> {
  const contracts = watchedContracts(env);
  const indexed = await runIndexer(sql, env, contracts);
  let applied = 0;
  let head: bigint | null = null;
  if (indexed.client) {
    try {
      head = await indexed.client.getBlockNumber();
      applied = await applyFinalEvents(sql, indexed.client, env.chainId, contracts);
    } catch (error) {
      indexed.report.error = safeError(error);
    }
  }
  await enqueueAgentOrders(sql);
  await enqueueFlaggedWork(sql, env.payrollExecution, env.subscriptionExecution);
  let recovery: RecoveryReport | null = null;
  try {
    recovery = await recoverJobs(sql);
  } catch (error) {
    log("recovery_failed", { error: safeError(error) });
  }
  const job = await leaseJob(sql, env.workerId);
  if (job) {
    const timer = setInterval(() => {
      void heartbeat(sql, env.workerId, job.id).catch((error: unknown) => log("heartbeat_failed", { error: safeError(error) }));
    }, 10_000);
    timer.unref();
    try {
      const note = await dispatch(sql, env, job, indexed.client, contracts, head ?? 0n);
      await completeJob(sql, env.workerId, job, note);
    } catch (error) {
      const classified = asError(error);
      if (classified instanceof SignerMissingError) await parkJob(sql, env.workerId, job, "WORKER_SIGNER_KEY not configured");
      else if (classified instanceof ExecutionDisabledError) await parkJob(sql, env.workerId, job, classified.message);
      else await failJob(sql, env.workerId, job, classified);
    } finally {
      clearInterval(timer);
    }
  }
  const checkpoints = indexed.report.contracts;
  const indexerLag = checkpoints.length && checkpoints.every((entry) => entry.head !== null && entry.lastBlock !== null)
    ? Math.max(0, ...checkpoints.map((entry) => entry.head! - entry.lastBlock!)) : null;
  writeStatus({
    ok: !indexed.report.error, cycle: cycleNo, head: head?.toString() ?? null, applied, indexerLag,
    deadJobs: recovery?.deadTotal ?? null, requeuedJobs: recovery?.requeued ?? 0,
  });
  log("health", {
    cycle: cycleNo,
    chainId: env.chainId,
    rpcHost: rpcHost(env.rpcUrl),
    database: "up",
    finalityBlocks: 5,
    signerConfigured: env.signerKey.length > 0,
    payrollExecution: env.payrollExecution,
    subscriptionExecution: env.subscriptionExecution,
    webhookLoopback: env.webhookAllowLoopback,
    indexedLogs: indexed.report.stored,
    applied,
    checkpoints: indexed.report.contracts,
    indexerError: indexed.report.error,
    leasedJob: job ? { id: job.id, type: job.type, attempts: job.attempts } : null,
    recovery,
  });
}

/** Optional status file read by the hosted runtime's /health endpoint. Contains no secrets. */
function writeStatus(status: Record<string, unknown>): void {
  const file = process.env.WORKER_STATUS_FILE?.trim();
  if (!file) return;
  try {
    writeFileSync(file, JSON.stringify({ ...status, chainId: env.chainId, signerConfigured: env.signerKey.length > 0, payrollExecution: env.payrollExecution, subscriptionExecution: env.subscriptionExecution, at: new Date().toISOString() }));
  } catch {
    // status reporting is best-effort
  }
}

async function main(): Promise<void> {
  const sql = getSql(env.databaseUrl);
  await ensureSeasons(sql);
  let cycleNo = 0;
  while (!stopped) {
    cycleNo += 1;
    try {
      await cycle(sql, cycleNo);
    } catch (error) {
      writeStatus({ ok: false, cycle: cycleNo, database: "error" });
      log("health", { cycle: cycleNo, database: "error", error: safeError(error), signerConfigured: env.signerKey.length > 0 });
    }
    if (stopped) break;
    await new Promise((resolve) => setTimeout(resolve, env.pollMs));
  }
  await closeSql();
}

main().catch((error: unknown) => {
  console.error(safeError(error));
  process.exit(1);
});
