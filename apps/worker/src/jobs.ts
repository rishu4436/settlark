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
      set status = 'dead', last_error = ${message}, lease_owner = null, lease_until = null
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
