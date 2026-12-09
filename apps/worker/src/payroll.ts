import { encodeFunctionData, getAddress, type Hex } from "viem";
import { parsePayrollCsv, payrollTotal } from "@settlark/core";
import { batchAbi, hashPayoutRows, refOf } from "@settlark/chain";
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
  const batches = await sql<{ id: string; status: string; tx_hash: string | null; total: string; rows_hash: string | null; batch_key: string | null; expiry: Date | null }[]>`
    select id, status, tx_hash, total, rows_hash, batch_key, expiry from payroll_batches where id = ${batchId}
  `;
  const batch = batches[0];
  if (!batch) throw new PermanentJobError("payroll batch not found");
  if (batch.status === "executed") return "batch already executed on an indexed log";
  if (batch.status !== "approved" && batch.status !== "submitted") throw new PermanentJobError("payroll batch is not approved");
  const rowRecords = await sql<{ recipient: string; amount: string }[]>`
    select recipient, amount from payroll_rows where batch_id = ${batch.id} order by id
  `;
  const parsed = parsePayrollCsv(rowRecords.map((row) => `${row.recipient},${row.amount}`).join("\n"));
  const rows = parsed.map((row) => ({ recipient: getAddress(row.recipient), amount: row.amount }));
  const rowsHash = hashPayoutRows(rows);
  // The approver approved exactly these rows: the hash and total recorded at approval must still match.
  if (!batch.rows_hash || batch.rows_hash.toLowerCase() !== rowsHash.toLowerCase()) throw new PermanentJobError("payroll rows changed after approval");
  const total = payrollTotal(parsed);
  if (total.toString() !== BigInt(batch.total).toString()) throw new PermanentJobError("payroll total differs from the approved total");
  if (!batch.expiry || batch.expiry.getTime() <= Date.now()) throw new PermanentJobError("payroll approval has expired");
  const onChainId = (batch.batch_key as Hex | null) ?? refOf("payroll", batch.id);
  if (!batch.batch_key) await sql`update payroll_batches set batch_key = ${onChainId} where id = ${batch.id} and batch_key is null`;
  const data = encodeFunctionData({
    abi: batchAbi,
    functionName: "execute",
    args: [onChainId, rows, rowsHash, total, BigInt(Math.floor(batch.expiry.getTime() / 1000))],
  });
  const outcome = await submitLegacyCall(sql, env, {
    chainId: env.chainId,
    intentKey: `payroll:${batch.id}`,
    to: env.batchPayout,
    data,
    payload: { kind: "batch.execute", batchId: batch.id, onChainId, rowsHash, total: total.toString() },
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
