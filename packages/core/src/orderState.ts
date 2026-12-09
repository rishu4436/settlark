export const ORDER_STATUSES = [
  "DRAFT",
  "QUOTED",
  "AUTHORIZED",
  "FUNDED",
  "RUNNING",
  "DELIVERY_VERIFIED",
  "SETTLEMENT_SUBMITTED",
  "SETTLED",
  "APPROVAL_REQUIRED",
  "RETRY_WAIT",
  "FAILED",
  "CANCELLED",
  "EXPIRED",
  "REFUND_PENDING",
  "REFUNDED",
  "PARTIAL_COST_INCURRED",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Statuses that may only be written by the chain indexer after a confirmed log. */
export const CHAIN_OWNED_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "FUNDED",
  "SETTLED",
  "REFUNDED",
  "PARTIAL_COST_INCURRED",
]);

const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  DRAFT: ["QUOTED", "CANCELLED"],
  QUOTED: ["AUTHORIZED", "FUNDED", "CANCELLED", "EXPIRED", "APPROVAL_REQUIRED"],
  AUTHORIZED: ["FUNDED", "EXPIRED", "CANCELLED"],
  FUNDED: ["RUNNING", "SETTLED", "EXPIRED", "REFUND_PENDING", "CANCELLED"],
  RUNNING: ["DELIVERY_VERIFIED", "RETRY_WAIT", "APPROVAL_REQUIRED", "FAILED", "PARTIAL_COST_INCURRED"],
  DELIVERY_VERIFIED: ["SETTLEMENT_SUBMITTED", "FAILED", "APPROVAL_REQUIRED"],
  SETTLEMENT_SUBMITTED: ["SETTLED", "RETRY_WAIT", "FAILED"],
  APPROVAL_REQUIRED: ["RUNNING", "QUOTED", "CANCELLED", "REFUND_PENDING"],
  RETRY_WAIT: ["RUNNING", "FAILED", "REFUND_PENDING"],
  REFUND_PENDING: ["REFUNDED", "PARTIAL_COST_INCURRED"],
  PARTIAL_COST_INCURRED: ["REFUND_PENDING", "REFUNDED", "SETTLEMENT_SUBMITTED"],
  FAILED: ["REFUND_PENDING"],
  EXPIRED: ["REFUND_PENDING", "REFUNDED"],
  SETTLED: [],
  CANCELLED: [],
  REFUNDED: [],
};

export class StateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StateError";
  }
}

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: OrderStatus, to: OrderStatus, source: "app" | "chain"): void {
  if (!canTransition(from, to)) {
    throw new StateError(`Cannot move ${from} to ${to}`);
  }
  if (source === "app" && CHAIN_OWNED_STATUSES.has(to)) {
    throw new StateError(`${to} is derived from confirmed chain events`);
  }
}

export function isTerminal(status: OrderStatus): boolean {
  return TRANSITIONS[status].length === 0;
}
