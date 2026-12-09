import { lookup } from "node:dns/promises";
import { assertPublicDestination, signWebhook } from "@settlark/core";
import { toJson, type Sql } from "./db.js";
import { decryptSecret } from "./crypto.js";
import type { Env } from "./env.js";
import { PermanentJobError } from "./errors.js";
import type { JobRow } from "./jobs.js";
import { enqueueJob, jobPayload } from "./jobs.js";

async function resolveHost(host: string): Promise<string[]> {
  const records = await lookup(host, { all: true, verbatim: true });
  return records.map((record) => record.address);
}

export async function queueOrgWebhook(sql: Sql, orgId: string, eventId: string, body: Record<string, unknown>): Promise<void> {
  const endpoints = await sql<{ id: string; events: string }[]>`
    select id, events from webhook_endpoints
    where org_id = ${orgId} and active = true
  `;
  for (const endpoint of endpoints) {
    const events = endpoint.events.split(",").map((item) => item.trim());
    if (!events.includes("*") && !events.includes("payment.confirmed") && !events.includes(String(body.type ?? ""))) continue;
    const existing = await sql<{ id: string }[]>`
      select id from webhook_deliveries where endpoint_id = ${endpoint.id} and event_id = ${eventId} limit 1
    `;
    let deliveryId = existing[0]?.id;
    if (!deliveryId) {
      const inserted = await sql<{ id: string }[]>`
        insert into webhook_deliveries (endpoint_id, event_id, payload)
        values (${endpoint.id}, ${eventId}, ${sql.json(toJson(body))})
        returning id
      `;
      deliveryId = inserted[0]?.id;
    }
    if (deliveryId) await enqueueJob(sql, "webhook", `webhook:${deliveryId}`, { deliveryId });
  }
}

export async function handleWebhook(sql: Sql, env: Env, job: JobRow): Promise<string> {
  const deliveryId = jobPayload(job).deliveryId;
  if (typeof deliveryId !== "string") throw new PermanentJobError("webhook job has no delivery");
  const rows = await sql<{
    id: string;
    payload: unknown;
    event_id: string;
    status: string;
    url: string;
    secret_cipher: string;
    active: boolean;
  }[]>`
    select d.id, d.payload, d.event_id, d.status, e.url, e.secret_cipher, e.active
    from webhook_deliveries d
    join webhook_endpoints e on e.id = d.endpoint_id
    where d.id = ${deliveryId}
  `;
  const delivery = rows[0];
  if (!delivery) return "delivery missing";
  if (delivery.status === "delivered") return "already delivered";
  if (!delivery.active) return "endpoint inactive";
  if (!env.encryptionKey) throw new Error("ENCRYPTION_KEY is not configured");
  const secret = decryptSecret(env.encryptionKey, delivery.secret_cipher);
  const url = await assertPublicDestination(delivery.url, resolveHost, env.webhookAllowLoopback);
  const rawBody = JSON.stringify(delivery.payload ?? {});
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signWebhook(secret, timestamp, rawBody);
  const response = await fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/json",
      "x-settlark-timestamp": String(timestamp),
      "x-settlark-signature": signature,
      "x-settlark-event": delivery.event_id,
    },
    body: rawBody,
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status >= 300 && response.status < 400) throw new Error("webhook redirect was not followed");
  if (response.status < 200 || response.status >= 300) {
    await sql`
      update webhook_deliveries
      set status = 'pending', attempts = attempts + 1, response_status = ${response.status}, next_attempt = now() + interval '60 seconds'
      where id = ${delivery.id}
    `;
    throw new Error(`webhook destination returned ${response.status}`);
  }
  await sql`
    update webhook_deliveries
    set status = 'delivered', attempts = attempts + 1, response_status = ${response.status}
    where id = ${delivery.id}
  `;
  return "delivered";
}
