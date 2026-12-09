import { encodeFunctionData, keccak256, stringToBytes, type Hex } from "viem";
import { parsePayrollCsv, payrollTotal } from "@settlark/core";
import { batchAbi } from "@settlark/chain";
import { submitLegacyCall } from "./chainTx.js";
import type { Sql } from "./db.js";
import type { Env } from "./env.js";
import { ExecutionDisabledError, PermanentJobError } from "./errors.js";
import type { JobRow } from "./jobs.js";
import { jobPayload } from "./jobs.js";

export async function handlePayroll(sql: Sql, env: Env, job: JobRow): Promise<string> {
  if (!env.payrollExecution) throw new ExecutionDisabledError("PAYROLL_EXECUTION");
  const batchId = jobPayload(job).batchId;
  if (typeof batchId !== "string") throw new PermanentJobError("payroll job has no batch");
  if (!env.batchPayout) throw new PermanentJobError("BATCH_PAYOUT_ADDRESS is not configured");
  const batches = await sql<{ id: string; status: string; tx_hash: string | null }[]>`
    select id, status, tx_hash from payroll_batches where id = ${batchId}
  `;
  const batch = batches[0];
  if (!batch) throw new PermanentJobError("payroll batch not found");
  if (batch.status === "executed") return "batch already executed on an indexed log";
  if (batch.status !== "approved" && batch.status !== "submitted") throw new PermanentJobError("payroll batch is not approved");
  const rowRecords = await sql<{ recipient: string; amount: string }[]>`
    select recipient, amount from payroll_rows where batch_id = ${batch.id} order by id
  `;
  const parsed = parsePayrollCsv(rowRecords.map((row) => `${row.recipient},${row.amount}`).join("\n"));
  const onChainId = keccak256(stringToBytes(batch.id));
  const data = encodeFunctionData({
    abi: batchAbi,
    functionName: "execute",
    args: [onChainId, parsed.map((row) => ({ recipient: row.recipient, amount: row.amount }))],
  });
  const outcome = await submitLegacyCall(sql, env, {
    chainId: env.chainId,
    intentKey: `payroll:${batch.id}`,
    to: env.batchPayout,
    data,
    payload: { kind: "batch.execute", batchId: batch.id, onChainId, total: payrollTotal(parsed).toString() },
  });
  if (outcome.state === "reverted") {
    if (batch.tx_hash && outcome.txHash && batch.tx_hash.toLowerCase() === outcome.txHash.toLowerCase()) {
      await sql`update payroll_batches set status = 'approved', tx_hash = null where id = ${batch.id} and status = 'submitted'`;
    }
    throw new PermanentJobError("payroll transaction reverted");
  }
  if (outcome.txHash && outcome.state === "broadcast") {
    await sql`update payroll_batches set status = 'submitted', tx_hash = ${outcome.txHash} where id = ${batch.id} and status = 'approved'`;
  }
  if (outcome.state === "confirmed" || outcome.state === "observed") return "payroll transaction observed; indexer marks the batch executed";
  throw new Error("receipt missing; nonce and on-chain status were reconciled");
}

export type { Hex };
