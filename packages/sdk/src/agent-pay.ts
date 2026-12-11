import { SettlarkApiError } from "./client.js";

export type EvmAddress = `0x${string}`;
export type AgentPayConfig = {
  chainId: number;
  token: EvmAddress;
  vault: EvmAddress | null;
  enabled: boolean;
};
export type AgentPayService = {
  id: string;
  name: string;
  description: string;
  amount: string;
  recipient: EvmAddress;
};
export type AgentPayQuoteInput = { serviceId: string; input: string; idempotencyKey: string };
export type AgentPayQuote = {
  quoteId: string;
  serviceId: string;
  chainId: number;
  token: EvmAddress;
  vault: EvmAddress;
  owner: EvmAddress;
  agent: EvmAddress;
  recipient: EvmAddress;
  amount: string;
  expiresAt: string;
  status: string;
};
export type AgentPayTransaction = { to: EvmAddress; data: EvmAddress; chainId: number; value: "0"; from: EvmAddress };
export type AgentPayPrepared = AgentPayQuote & {
  transaction: AgentPayTransaction;
  paymentRef: EvmAddress;
  epoch: string | number;
  deadline: string | number;
  idempotencyKey?: string;
  inputHash?: string;
};
export type AgentPayPurchaseIntent = Omit<AgentPayQuote, "status"> & {
  paymentRef: string; epoch: string; maximumAmount: string; idempotencyKey: string; inputHash: string;
};
export type AgentPayResult = {
  status: string;
  confirmations?: number | string;
  required?: number | string;
  receipt?: unknown;
  result?: unknown;
  resultHash?: string | null;
  resultHashVersion?: string | null;
  deliveredAt?: string | null;
  delivery?: { state: string; attempts: number; retryAfter: string | null; retryPath: string | null; error: string | null };
};

export type AgentPayBudget = {
  owner: EvmAddress; agent: EvmAddress; recipient: EvmAddress; token: EvmAddress; vault: EvmAddress; chainId: number;
  blockNumber: string; balance: string; frozen: boolean; allowed: boolean; epoch: string; expiry: string;
  perPayment: string; aggregateCap: string; dailyCap: string; spent: string; active: boolean; remaining: string;
};

export type AgentPayClientOptions = {
  baseUrl: string;
  /** Scoped Agent Pay bearer, not a wallet secret. Not sent to discovery endpoints. */
  apiKey?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
};

const API = "/api/v1/agent-pay";
const ADDRESS = /^0x[0-9a-f]{40}$/i;
const HASH = /^0x[0-9a-f]{64}$/i;
const PAY_SELECTOR = "0x592d36d1"; // keccak256("pay(address,address,uint256,bytes32,uint64,uint64)")[:4]
const MAX_UINT256 = (1n << 256n) - 1n;

function apiOrigin(input: string): URL {
  const url = new URL(input);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("SETTLARK_API_URL must be an HTTPS origin or a loopback HTTP origin");
  }
  return url;
}

function address(v: unknown): v is EvmAddress {
  return typeof v === "string" && ADDRESS.test(v) && !/^0x0{40}$/i.test(v);
}

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

function uint(v: unknown, maximum: bigint): bigint {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) v = String(v);
  if (typeof v !== "string" || !/^(0|[1-9][0-9]{0,77})$/.test(v) || BigInt(v) > maximum) {
    throw new Error("Invalid Agent Pay integer");
  }
  return BigInt(v);
}

function word(n: bigint): string {
  return n.toString(16).padStart(64, "0");
}

function record(v: unknown): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("Invalid Agent Pay response");
  return v as Record<string, unknown>;
}

function quote(v: unknown): AgentPayQuote {
  const q = record(v);
  if (
    typeof q.quoteId !== "string" || !q.quoteId || typeof q.serviceId !== "string" ||
    typeof q.chainId !== "number" || !Number.isSafeInteger(q.chainId) || q.chainId <= 0 ||
    !address(q.token) || !address(q.vault) || !address(q.owner) || !address(q.agent) || !address(q.recipient) ||
    typeof q.amount !== "string" || uint(q.amount, MAX_UINT256) <= 0 ||
    typeof q.expiresAt !== "string" || !Number.isFinite(Date.parse(q.expiresAt)) || typeof q.status !== "string"
  ) throw new Error("Invalid Agent Pay quote");
  return q as AgentPayQuote;
}

/**
 * Binds the server's prepare response to the user's locally pinned deployment and accepted quote.
 * Verifies the exact canonical ABI bytes without using any signer.
 */
export function assertAgentPayPrepared(
  accepted: AgentPayQuote,
  candidate: unknown,
  pinned: { chainId: number; token: EvmAddress; vault: EvmAddress; agent: EvmAddress },
  nowMs = Date.now(),
): AgentPayPrepared {
  const p = quote(candidate) as AgentPayPrepared;
  const tx = record(p.transaction);
  if (
    p.quoteId !== accepted.quoteId || p.serviceId !== accepted.serviceId || p.amount !== accepted.amount ||
    p.expiresAt !== accepted.expiresAt || !same(p.owner, accepted.owner) || !same(p.recipient, accepted.recipient) ||
    !same(p.agent, accepted.agent) || !same(p.vault, accepted.vault) || !same(p.token, accepted.token) ||
    p.chainId !== accepted.chainId || p.chainId !== pinned.chainId || !same(p.token, pinned.token) ||
    !same(p.vault, pinned.vault) || !same(p.agent, pinned.agent) ||
    !address(tx.to) || !same(tx.to, pinned.vault) || !address(tx.from) || !same(tx.from, pinned.agent) ||
    tx.chainId !== pinned.chainId || tx.value !== "0" || typeof tx.data !== "string" ||
    typeof p.paymentRef !== "string" || !HASH.test(p.paymentRef) || /^0x0{64}$/i.test(p.paymentRef)
  ) throw new Error("Agent Pay preparation does not match the accepted quote or pinned deployment");
  const deadline = uint(p.deadline, (1n << 64n) - 1n);
  const epoch = uint(p.epoch, (1n << 64n) - 1n);
  if (epoch === 0n || Date.parse(p.expiresAt) <= nowMs ||
      deadline <= BigInt(Math.floor(nowMs / 1000)) || deadline > BigInt(Math.floor(Date.parse(p.expiresAt) / 1000))) {
    throw new Error("Agent Pay preparation has invalid or expired terms");
  }
  const canonical = PAY_SELECTOR + word(BigInt(p.owner)) + word(BigInt(p.recipient)) +
    word(uint(p.amount, MAX_UINT256)) + p.paymentRef.slice(2).toLowerCase() + word(epoch) + word(deadline);
  if (!same(tx.data, canonical)) throw new Error("Agent Pay calldata does not match the reviewed vault terms");
  return p;
}

const ANVIL = new Set([
  "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
  "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
]);

/** Local-only gate before a signer may broadcast. Does not take a private key. */
export function assertSafeAgentPayBroadcast(
  prepared: unknown,
  intent: AgentPayPurchaseIntent,
  signerAddress: string,
  allowAevum = false,
  nowMs = Date.now(),
): AgentPayPrepared {
  if (![31337, 44005].includes(intent.chainId)) throw new Error("Agent Pay signing is testnet-only");
  if (intent.chainId === 44005 && !allowAevum) throw new Error("Set AGENT_PAY_ALLOW_AEVUM=true to broadcast on Aevum");
  if (intent.chainId === 44005 && ANVIL.has(signerAddress.toLowerCase())) throw new Error("Anvil keys cannot sign on Aevum");
  const approved = quote({ ...intent, status: "approved" });
  if (!same(signerAddress, approved.agent) || same(approved.owner, approved.agent)) throw new Error("Signer is not the separate granted agent");
  const ready = assertAgentPayPrepared(approved, prepared, approved, nowMs);
  if (!HASH.test(intent.paymentRef) || !same(ready.paymentRef, intent.paymentRef) ||
      uint(ready.epoch, (1n << 64n) - 1n) !== uint(intent.epoch, (1n << 64n) - 1n) ||
      !/^[\w-]{8,80}$/.test(intent.idempotencyKey) || ready.idempotencyKey !== intent.idempotencyKey ||
      !/^[a-f\d]{64}$/.test(intent.inputHash) || ready.inputHash !== intent.inputHash ||
      uint(ready.amount, MAX_UINT256) > uint(intent.maximumAmount, MAX_UINT256)) {
    throw new Error("Prepared payment does not match the approved purchase intent");
  }
  return ready;
}

export class SettlarkAgentPayClient {
  private readonly origin: URL;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: AgentPayClientOptions) {
    this.origin = apiOrigin(options.baseUrl);
    this.fetchImpl = options.fetch ?? fetch;
  }

  async discover(): Promise<{ services: AgentPayService[] }> {
    const { services } = record(await this.request("GET", "/services", false));
    if (!Array.isArray(services)) throw new Error("Invalid Agent Pay service list");
    for (const item of services) {
      const s = record(item);
      if (typeof s.id !== "string" || typeof s.name !== "string" || typeof s.description !== "string" ||
          typeof s.amount !== "string" || uint(s.amount, MAX_UINT256) <= 0 || !address(s.recipient)) {
        throw new Error("Invalid Agent Pay service");
      }
    }
    return { services: services as AgentPayService[] };
  }

  async config(): Promise<AgentPayConfig> {
    const c = record(await this.request("GET", "/config", false));
    if (typeof c.chainId !== "number" || !Number.isSafeInteger(c.chainId) || c.chainId <= 0 || !address(c.token) ||
        (c.vault !== null && !address(c.vault)) || typeof c.enabled !== "boolean" || (c.enabled && !c.vault)) {
      throw new Error("Invalid Agent Pay config");
    }
    return c as AgentPayConfig;
  }

  async quote(input: AgentPayQuoteInput): Promise<AgentPayQuote> {
    if (!input.serviceId || input.serviceId.length > 40 || !input.input.trim() || new TextEncoder().encode(input.input).length > 4096 || !/^[\w-]{8,80}$/.test(input.idempotencyKey)) {
      throw new Error("Agent Pay requires a service, 1–4096 UTF-8 bytes and an 8–80 character idempotency key");
    }
    return quote(await this.request("POST", "/quote", true, {
      serviceId: input.serviceId,
      input: input.input,
      idempotencyKey: input.idempotencyKey,
    }));
  }

  async budget(): Promise<AgentPayBudget> {
    const b = record(await this.request("GET", "/budget", true));
    if (!address(b.owner) || !address(b.agent) || !address(b.recipient) || !address(b.token) || !address(b.vault) ||
        typeof b.chainId !== "number" || !Number.isSafeInteger(b.chainId) || b.chainId <= 0 ||
        typeof b.frozen !== "boolean" || typeof b.allowed !== "boolean" || typeof b.active !== "boolean") {
      throw new Error("Invalid Agent Pay budget");
    }
    for (const field of ["blockNumber", "balance", "epoch", "expiry", "perPayment", "aggregateCap", "dailyCap", "spent", "remaining"] as const) {
      if (typeof b[field] !== "string") throw new Error("Invalid Agent Pay budget");
      uint(b[field], MAX_UINT256);
    }
    return b as AgentPayBudget;
  }

  /** Builds only; never signs, sends or trusts arbitrary transaction fields from the caller. */
  async prepare(quoteId: string): Promise<AgentPayPrepared> {
    const prepared = await this.request("POST", "/prepare", true, { quoteId });
    const q = quote(prepared);
    if (q.quoteId !== quoteId) throw new Error("Unexpected Agent Pay quote");
    return assertAgentPayPrepared(q, prepared, q);
  }

  /** Submit only a previously broadcast transaction hash to the service for independent verification. */
  async verify(quoteId: string, txHash: string): Promise<AgentPayResult> {
    if (!HASH.test(txHash)) throw new Error("Agent Pay requires a transaction hash, not calldata or signatures");
    return this.unpackResult(await this.request("POST", "/verify", true, { quoteId, txHash }));
  }

  async receipt(quoteId: string): Promise<AgentPayResult> {
    return this.unpackResult(await this.request("GET", `/receipt/${encodeURIComponent(quoteId)}`, true));
  }

  async retryDelivery(quoteId: string): Promise<AgentPayResult> {
    return this.unpackResult(await this.request("POST", `/delivery/${encodeURIComponent(quoteId)}`, true));
  }

  private unpackResult(v: unknown): AgentPayResult {
    const r = record(v);
    if (typeof r.status !== "string") throw new Error("Invalid Agent Pay receipt");
    return r as AgentPayResult;
  }

  private async request(method: "GET" | "POST", path: string, authenticated: boolean, body?: unknown): Promise<unknown> {
    const headers = new Headers({ accept: "application/json" });
    if (authenticated) {
      if (!this.options.apiKey) throw new Error("A scoped Agent Pay bearer is required");
      headers.set("authorization", `Bearer ${this.options.apiKey}`);
    }
    if (body !== undefined) headers.set("content-type", "application/json");
    const response = await this.fetchImpl(new URL(API + path, this.origin).href, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 20_000),
    });
    const decoded = await response.json().catch(() => null) as unknown;
    if (!response.ok) {
      throw new SettlarkApiError(`Agent Pay request failed (HTTP ${response.status})`, response.status, decoded);
    }
    return decoded;
  }
}
