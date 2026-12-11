import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  outputHashOf,
  signQuote,
  signReceipt,
  validateOutput,
  verifyQuote,
  type QuoteBody,
  type SignedQuote,
  type SignedReceipt,
} from "@settlark/core";

/**
 * SETTLARK-operated demo provider. Not an independent partner, not x402. Quotes and receipts are HMAC
 * attestations with a per-provider secret shared with the platform (merchant/operator attestation).
 */
export const NOTE = "SETTLARK-operated demo provider; HMAC operator attestation; not x402; not an independent partner.";

export type Fault = "none" | "fail" | "bad_output" | "overcharge" | "wrong_hash" | "slow";

export type ProviderConfig = {
  providerId: string;
  recipient: `0x${string}`;
  secret: string;
  serviceType: string;
  outputSchema: string;
  price: bigint;
  latencyMs?: number;
  quoteTtlMs?: number;
  run: (inputs: Record<string, unknown>) => Promise<unknown>;
  fault?: () => Fault;
  now?: () => number;
};

export type QuoteRequest = { requestId: string; nodeId: string; workflowHash: `0x${string}` };
export type ExecuteRequest = { quote: SignedQuote; orderId: `0x${string}`; inputs: Record<string, unknown> };
export type ExecuteResponse = { output: unknown; receipt: SignedReceipt; note: string };

export class ProviderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createProvider(config: ProviderConfig) {
  const now = config.now ?? (() => Date.now());
  const executed = new Map<string, { orderId: string; response: ExecuteResponse }>();

  function quote(req: QuoteRequest): SignedQuote {
    const body: QuoteBody = {
      v: 1,
      providerId: config.providerId,
      recipient: config.recipient,
      serviceType: config.serviceType,
      outputSchema: config.outputSchema,
      requestId: req.requestId,
      nodeId: req.nodeId,
      workflowHash: req.workflowHash,
      amount: config.price.toString(),
      expiresAt: now() + (config.quoteTtlMs ?? 5 * 60_000),
      nonce: randomBytes(16).toString("hex"),
      latencyMs: config.latencyMs ?? 50,
    };
    return signQuote(config.secret, body);
  }

  async function execute(req: ExecuteRequest): Promise<ExecuteResponse> {
    const body = req.quote?.body;
    if (!body) throw new ProviderError(400, "quote required");
    const check = verifyQuote(req.quote, {
      secret: config.secret,
      providerId: config.providerId,
      registeredRecipient: config.recipient,
      requestId: body.requestId,
      nodeId: body.nodeId,
      workflowHash: body.workflowHash,
      serviceType: config.serviceType,
      outputSchema: config.outputSchema,
      now: now(),
    });
    if (!check.ok) throw new ProviderError(400, `quote rejected: ${check.reason}`);
    const prior = executed.get(body.nonce);
    if (prior) {
      if (prior.orderId.toLowerCase() !== req.orderId.toLowerCase()) throw new ProviderError(409, "quote already used for another order");
      return prior.response; // idempotent retry
    }
    const fault = config.fault?.() ?? "none";
    if (fault === "fail") throw new ProviderError(503, "provider unavailable (injected fault)");
    if (fault === "slow") await new Promise((resolve) => setTimeout(resolve, 2_000));
    let output = await config.run(req.inputs);
    if (fault === "bad_output") output = { kind: "garbage" };
    const valid = validateOutput(config.outputSchema, output);
    if (fault === "none" && !valid.ok) throw new ProviderError(502, valid.reason);
    const receipt = signReceipt(config.secret, {
      v: 1,
      providerId: config.providerId,
      orderId: req.orderId,
      nodeId: body.nodeId,
      workflowHash: body.workflowHash,
      quoteNonce: body.nonce,
      amount: fault === "overcharge" ? (config.price * 2n).toString() : body.amount,
      outputSchema: config.outputSchema,
      outputHash: fault === "wrong_hash" ? outputHashOf({ fabricated: true }) : outputHashOf(output),
      completedAt: now(),
    });
    const response = { output, receipt, note: NOTE };
    executed.set(body.nonce, { orderId: req.orderId, response });
    return response;
  }

  return { config, quote, execute };
}

export type Provider = ReturnType<typeof createProvider>;

async function readJson(request: IncomingMessage, limit = 256_000): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk) : (chunk as Buffer);
    size += buffer.length;
    if (size > limit) throw new ProviderError(413, "body too large");
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ProviderError(400, "invalid json");
  }
}

function send(response: ServerResponse, status: number, body: unknown): void {
  const encoded = JSON.stringify(body);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(encoded) });
  response.end(encoded);
}

/** Request handler for one provider: GET /health, POST /quote, POST /execute (path relative to the mount point). */
export function providerHandler(provider: Provider): (request: IncomingMessage, response: ServerResponse, path: string) => void {
  return (request, response, path) => {
    void (async () => {
      if (request.method === "GET" && path === "/health") return send(response, 200, { ok: true, providerId: provider.config.providerId, note: NOTE });
      if (request.method === "POST" && path === "/quote") {
        const body = (await readJson(request)) as QuoteRequest;
        if (!body || typeof body.requestId !== "string" || typeof body.nodeId !== "string" || typeof body.workflowHash !== "string") {
          throw new ProviderError(400, "requestId, nodeId and workflowHash are required");
        }
        return send(response, 200, provider.quote(body));
      }
      if (request.method === "POST" && path === "/execute") {
        const body = (await readJson(request)) as ExecuteRequest;
        return send(response, 200, await provider.execute(body));
      }
      send(response, 404, { error: "not_found" });
    })().catch((error: unknown) => {
      const status = error instanceof ProviderError ? error.status : 500;
      if (!response.headersSent) send(response, status, { error: error instanceof Error ? error.message : "failed", note: NOTE });
    });
  };
}

/**
 * Serves several providers on one port, each under its own path prefix (e.g. /fx-primary/quote).
 * Used for hosting where one public origin is available; GET /health reports all mounts.
 */
export function serveProviders(mounts: Record<string, Provider>, port = 0, host = "127.0.0.1", extra?: (path: string) => { ready: boolean; worker: unknown }): Promise<{ server: Server; url: string }> {
  const handlers = Object.fromEntries(Object.entries(mounts).map(([prefix, provider]) => [prefix, providerHandler(provider)]));
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (request.method === "GET" && (path === "/" || path === "/health")) {
      const runtime = extra?.(path);
      const ok = runtime?.ready ?? true;
      return send(response, path === "/health" && !ok ? 503 : 200, { ok, providers: Object.keys(mounts), note: NOTE, ...(runtime ? { runtime } : {}) });
    }
    const [, prefix, ...rest] = path.split("/");
    const handler = prefix ? handlers[prefix] : undefined;
    if (!handler) return send(response, 404, { error: "not_found" });
    handler(request, response, `/${rest.join("/")}`);
  });
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const address = server.address() as AddressInfo;
      resolve({ server, url: `http://${host}:${address.port}` });
    });
  });
}

/** HTTP binding: GET /health, POST /quote, POST /execute. Binds to 127.0.0.1 by default. */
export function serveProvider(provider: Provider, port = 0, host = "127.0.0.1"): Promise<{ server: Server; url: string }> {
  const handle = providerHandler(provider);
  const server = createServer((request, response) => handle(request, response, new URL(request.url ?? "/", "http://localhost").pathname));
  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const address = server.address() as AddressInfo;
      resolve({ server, url: `http://${host}:${address.port}` });
    });
  });
}
