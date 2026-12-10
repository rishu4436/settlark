/**
 * Operator recovery for dead jobs: lists dead jobs, or requeues the given ids.
 *   tsx scripts/requeue-dead.ts            # list
 *   tsx scripts/requeue-dead.ts <id> ...   # requeue (fresh attempts; requeues counter +1)
 * Reads DATABASE_URL from the environment; prints no secrets.
 */
import { getSql, closeSql } from "../src/db.js";
import { requeueDeadJobs } from "../src/jobs.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const sql = getSql(url);
const ids = process.argv.slice(2);
if (ids.length === 0) {
  const rows = await sql<{ id: string; type: string; attempts: number; requeues: number; dead_at: Date | null; last_error: string | null }[]>`
    select id, type, attempts, requeues, dead_at, left(coalesce(last_error, ''), 160) as last_error from jobs where status = 'dead' order by dead_at desc nulls last limit 50
  `;
  console.log(JSON.stringify(rows, null, 2));
} else {
  console.log(JSON.stringify({ requeued: await requeueDeadJobs(sql, ids) }));
}
await closeSql();
