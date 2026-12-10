import { assertBaseUnits, baseUnitsToApiAmount } from "./money.js";

export class SettlarkApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
  ) {
    super(message);
    this.name = "SettlarkApiError";
  }
}

export type SettlarkClientOptions = {
  baseUrl: string;
  /** Reserved. The web API currently authenticates with a session cookie + CSRF token; bearer API keys are NOT_IMPLEMENTED server-side. */
  apiKey?: string;
  cookie?: string;
  csrfToken?: string;
  /** Active organization for multi-org users (sent as x-settlark-org). */
  orgId?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

export type CheckoutDraft = {
  amountBaseUnits: string;
  recipient: string;
  successUrl?: string;
};

export type InvoiceLineInput = {
  description: string;
  quantity: string;
  unitPriceBaseUnits: string;
};

export type InvoiceDraft = {
  recipient: string;
  memo?: string;
  lines: InvoiceLineInput[];
};

export type OrderDraft = {
  workflowId: string;
  ledger?: "aevum" | "sandbox";
};

export type PlanInput = {
  /** Wallet that will sign fund(). */
  payer: string;
  /** Merchant payout address. */
  merchant: string;
};

export type ConfirmInput = {
  kind: "invoice" | "checkout" | "escrow_funded" | "escrow_settled";
  id: string;
  txHash: string;
};

export type WorkflowDraft = {
  name: string;
  graph?: unknown;
};

function messageOf(body: unknown, fallback: string): string {
  if (body && typeof body === "object" && "error" in body && typeof body.error === "string") return body.error;
  return fallback;
}

export class SettlarkClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly options: SettlarkClientOptions) {
    if (!options.baseUrl) throw new Error("SETTLARK_API_URL is not configured");
    this.baseUrl = options.baseUrl.replace(/\/$/, "");
    this.fetchImpl = options.fetch ?? fetch;
  }

  createCheckout(input: CheckoutDraft): Promise<unknown> {
    return this.request("POST", "/api/v1/checkouts", {
      amount: baseUnitsToApiAmount(input.amountBaseUnits),
      recipient: input.recipient,
      successUrl: input.successUrl,
    });
  }

  getCheckout(publicToken: string): Promise<unknown> {
    return this.request("GET", `/api/v1/public/checkouts/${encodeURIComponent(publicToken)}`);
  }

  getOrder(id: string): Promise<unknown> {
    return this.request("GET", `/api/v1/orders/${encodeURIComponent(id)}`);
  }

  listOrders(): Promise<unknown> {
    return this.request("GET", "/api/v1/orders");
  }

  listInvoices(): Promise<unknown> {
    return this.request("GET", "/api/v1/invoices");
  }

  getPublicInvoice(publicToken: string): Promise<unknown> {
    return this.request("GET", `/api/v1/public/invoices/${encodeURIComponent(publicToken)}`);
  }

  createInvoice(input: InvoiceDraft): Promise<unknown> {
    if (input.lines.length === 0) throw new Error("Invoice needs at least one line");
    return this.request("POST", "/api/v1/invoices", {
      recipient: input.recipient,
      memo: input.memo,
      lines: input.lines.map((line) => ({
        description: line.description,
        quantity: assertBaseUnits(line.quantity, "quantity").toString(),
        unitPrice: baseUnitsToApiAmount(line.unitPriceBaseUnits, 6),
      })),
    });
  }

  listWorkflows(): Promise<unknown> {
    return this.request("GET", "/api/v1/workflows");
  }

  createWorkflow(input: WorkflowDraft): Promise<unknown> {
    return this.request("POST", "/api/v1/workflows", { name: input.name, graph: input.graph });
  }

  publishWorkflow(id: string): Promise<unknown> {
    return this.request("POST", `/api/v1/workflows/${encodeURIComponent(id)}/publish`, {});
  }

  /** Economics come from the published workflow version; the server ignores client-side price fields. */
  createOrder(input: OrderDraft): Promise<unknown> {
    return this.request("POST", "/api/v1/orders", { workflowId: input.workflowId, ledger: input.ledger ?? "aevum" });
  }

  /** Requests signed provider quotes, plans the DAG and returns the exact fund() arguments for the payer to sign. */
  planOrder(id: string, input: PlanInput): Promise<unknown> {
    return this.request("POST", `/api/v1/orders/${encodeURIComponent(id)}/plan`, input);
  }

  issueInvoice(id: string): Promise<unknown> {
    return this.request("POST", `/api/v1/invoices/${encodeURIComponent(id)}/issue`, {});
  }

  /** Asks SETTLARK to verify a final on-chain log against its record. Returns 202 while confirming. */
  confirmPayment(input: ConfirmInput): Promise<unknown> {
    return this.request("POST", "/api/v1/payments/confirm", input);
  }

  private async request(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    const headers = new Headers({ accept: "application/json" });
    if (this.options.apiKey) headers.set("authorization", `Bearer ${this.options.apiKey}`);
    if (this.options.cookie) headers.set("cookie", this.options.cookie);
    if (this.options.orgId) headers.set("x-settlark-org", this.options.orgId);
    if (method !== "GET" && this.options.csrfToken) headers.set("x-settlark-csrf", this.options.csrfToken);
    let payload: string | undefined;
    if (body !== undefined) {
      headers.set("content-type", "application/json");
      payload = JSON.stringify(body);
    }
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: payload,
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 20_000),
    });
    const text = await response.text();
    let decoded: unknown = null;
    if (text) {
      try {
        decoded = JSON.parse(text) as unknown;
      } catch {
        decoded = text;
      }
    }
    if (!response.ok) throw new SettlarkApiError(messageOf(decoded, response.statusText || "Request failed"), response.status, decoded);
    return decoded;
  }
}
