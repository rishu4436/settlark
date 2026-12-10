import { toJson, type Sql } from "./db.js";
import { PermanentJobError } from "./errors.js";
import { safeError } from "./log.js";

export type JobRow = {
  id: string;
  type: string;
  idempotency_key: string;
  payload: unknown;
  status: string;
  lease_owner: string | null;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
};

export function jobPayload(job: JobRow): Record<string, unknown> {
  if (!job.payload || typeof job.payload !== "object" || Array.isArray(job.payload)) return {};
  return job.payload as Record<string, unknown>;
}

export async function leaseJob(sql: Sql, owner: string): Promise<JobRow | null> {
  return sql.begin(async (tx) => {
    const picked = await tx<{ id: string }[]>`
      select id from jobs
      where (status = 'pending' or (status = 'leased' and lease_until < now()))
        and run_after <= now()
        and attempts < max_attempts
      order by run_after asc, created_at asc
      for update skip locked
      limit 1
    `;
    const id = picked[0]?.id;
    if (!id) return null;
    const updated = await tx<JobRow[]>`
      update jobs
      set status = 'leased',
          lease_owner = ${owner},
          lease_until = now() + interval '45 seconds',
          attempts = attempts + 1
      where id = ${id}
      returning id, type, idempotency_key, payload, status, lease_owner, attempts, max_attempts, last_error
    `;
    return updated[0] ?? null;
  });
}

export async function heartbeat(sql: Sql, owner: string, jobId: string): Promise<void> {
  await sql`
    update jobs
    set lease_until = now() + interval '45 seconds'
    where id = ${jobId} and lease_owner = ${owner} and status = 'leased'
  `;
}

export async function completeJob(sql: Sql, owner: string, job: JobRow, note: string | null): Promise<void> {
  await sql`
    update jobs
    set status = 'done', lease_owner = null, lease_until = null, last_error = ${note}
    where id = ${job.id} and lease_owner = ${owner}
  `;
}

export async function parkJob(sql: Sql, owner: string, job: JobRow, lastError: string): Promise<void> {
  await sql`
    update jobs
    set status = 'pending',
        attempts = greatest(attempts - 1, 0),
        last_error = ${lastError},
        lease_owner = null,
        lease_until = null,
        run_after = now() + interval '60 seconds'
    where id = ${job.id} and lease_owner = ${owner}
  `;
}

export async function failJob(sql: Sql, owner: string, job: JobRow, error: unknown): Promise<void> {
  const message = safeError(error);
  const permanent = error instanceof PermanentJobError;
  const dead = permanent || job.attempts >= job.max_attempts;
  if (dead) {
    await sql`
      update jobs
      set status = 'dead', dead_at = now(), last_error = ${permanent ? `permanent: ${message}` : message}, lease_owner = null, lease_until = null
      where id = ${job.id} and lease_owner = ${owner}
    `;
    return;
  }
  const backoff = Math.min(3600, 15 * 2 ** Math.min(job.attempts, 8));
  await sql`
    update jobs
    set status = 'pending',
        last_error = ${message},
        lease_owner = null,
        lease_until = null,
        run_after = now() + (${String(backoff)} || ' seconds')::interval
    where id = ${job.id} and lease_owner = ${owner}
  `;
}

export async function enqueueJob(sql: Sql, type: string, idempotencyKey: string, payload: Record<string, unknown>): Promise<void> {
  await sql`
    insert into jobs (type, idempotency_key, payload)
    values (${type}, ${idempotencyKey}, ${sql.json(toJson(payload))})
    on conflict (idempotency_key) do nothing
  `;
}

/** Job types whose handlers are idempotent (they re-check DB and chain state before acting), so a dead one can be
 *  safely retried after a transient outage (RPC down, provider asleep, database restart). */
export const RECOVERABLE_JOB_TYPES = ["reward", "webhook", "agent_execute"] as const;
export const MAX_REQUEUES = 3;

export type RecoveryReport = { expiredToDead: number; requeued: number; deadTotal: number };

/**
 * Dead-job recovery, run every worker cycle:
 *  1. A job whose lease expired on its final attempt (the worker crashed or the host slept mid-run) is never picked up
 *     again by leaseJob; mark it dead so it is visible instead of silently stuck.
 *  2. Dead jobs of idempotent types that did not fail permanently are put back once they have been dead for a while,
 *     with fresh attempts, up to MAX_REQUEUES times, with growing delays. Permanent failures stay dead for an operator.
 */
export async function recoverJobs(sql: Sql, opts: { minDeadMinutes?: number; limit?: number } = {}): Promise<RecoveryReport> {
  const minDead = Math.max(0, opts.minDeadMinutes ?? 10);
  const limit = Math.max(1, Math.min(opts.limit ?? 10, 100));
  const expired = await sql<{ id: string }[]>`
    update jobs
    set status = 'dead', dead_at = now(), lease_owner = null, lease_until = null,
        last_error = coalesce(last_error, '') || case when last_error is null then '' else ' | ' end || 'lease expired on final attempt'
    where status = 'leased' and lease_until < now() and attempts >= max_attempts
    returning id
  `;
  const requeued = await sql<{ id: string }[]>`
    update jobs
    set status = 'pending', attempts = 0, requeues = requeues + 1, lease_owner = null, lease_until = null,
        run_after = now() + ((60 * power(4, requeues))::text || ' seconds')::interval
    where id in (
      select id from jobs
      where status = 'dead'
        and type in ${sql([...RECOVERABLE_JOB_TYPES])}
        and requeues < ${MAX_REQUEUES}
        and coalesce(last_error, '') not like 'permanent:%'
        and coalesce(dead_at, created_at) < now() - (${String(minDead)} || ' minutes')::interval
      order by dead_at asc nulls first
      limit ${limit}
      for update skip locked
    )
    returning id
  `;
  const dead = await sql<{ n: number }[]>`select count(*)::int as n from jobs where status = 'dead'`;
  return { expiredToDead: expired.length, requeued: requeued.length, deadTotal: dead[0]?.n ?? 0 };
}

/** Operator action: put specific dead jobs back regardless of type (used by scripts/requeue-dead.ts). */
export async function requeueDeadJobs(sql: Sql, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await sql<{ id: string }[]>`
    update jobs set status = 'pending', attempts = 0, requeues = requeues + 1, run_after = now(), lease_owner = null, lease_until = null
    where status = 'dead' and id in ${sql(ids)}
    returning id
  `;
  return rows.length;
}
