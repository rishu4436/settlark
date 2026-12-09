import { assertTransition, canTransition, StateError, type OrderStatus } from "@settlark/core";
import { ORDER_STATUSES } from "@settlark/core";
import { toJson, type Sql } from "./db.js";

export type OrderRow = {
  id: string;
  status: string;
  ledger: string;
  gross: string;
  max_provider_cost: string;
  fee: string;
  min_margin_bps: number;
  chain_id: number;
  order_key: string;
  plan: unknown;
  payer_address: string | null;
  agent_address: string | null;
  org_id: string;
};

export function asStatus(value: string): OrderStatus {
  if (!(ORDER_STATUSES as readonly string[]).includes(value)) throw new Error(`Unknown order status ${value}`);
  return value as OrderStatus;
}

async function writeTransition(sql: Sql, order: OrderRow, to: OrderStatus, source: "app" | "chain", detail: Record<string, unknown>): Promise<void> {
  await sql.begin(async (tx) => {
    const updated = await tx<{ id: string }[]>`
      update orders set status = ${to}, updated_at = now()
      where id = ${order.id} and status = ${order.status}
      returning id
    `;
    if (updated.length !== 1) throw new Error("Order status changed concurrently");
    await tx`
      insert into order_events (order_id, status, source, detail)
      values (${order.id}, ${to}, ${source}, ${tx.json(toJson(detail))})
    `;
  });
  order.status = to;
}

const PREP: Partial<Record<OrderStatus, readonly OrderStatus[]>> = {
  SETTLED: ["RUNNING", "DELIVERY_VERIFIED", "SETTLEMENT_SUBMITTED"],
  REFUNDED: ["REFUND_PENDING"],
  PARTIAL_COST_INCURRED: ["REFUND_PENDING"],
};

export async function applyChainStatus(sql: Sql, order: OrderRow, target: OrderStatus, detail: Record<string, unknown>, depth = 0): Promise<"applied" | "unchanged" | "blocked"> {
  if (order.status === target) return "unchanged";
  if (depth > 6) return "blocked";
  const current = asStatus(order.status);
  if (canTransition(current, target)) {
    try {
      assertTransition(current, target, "chain");
      await writeTransition(sql, order, target, "chain", detail);
      return "applied";
    } catch (error) {
      if (!(error instanceof StateError)) throw error;
    }
  }
  for (const step of PREP[target] ?? []) {
    if (order.status === step) continue;
    if (!canTransition(asStatus(order.status), step)) continue;
    try {
      assertTransition(asStatus(order.status), step, "app");
    } catch {
      continue;
    }
    await writeTransition(sql, order, step, "app", { ...detail, bookkeeping: true });
    return applyChainStatus(sql, order, target, detail, depth + 1);
  }
  await sql`
    insert into order_events (order_id, status, source, detail)
    values (${order.id}, ${order.status}, 'chain', ${sql.json(toJson({ ...detail, blocked: true }))})
  `;
  return "blocked";
}

export async function appTransition(sql: Sql, order: OrderRow, to: OrderStatus, detail: Record<string, unknown>): Promise<void> {
  if (order.status === to) return;
  assertTransition(asStatus(order.status), to, "app");
  await writeTransition(sql, order, to, "app", detail);
}
