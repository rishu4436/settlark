import { handleAgentPay, requireAgentPayBearer } from "./agent-pay";
import { HttpError } from "./http";
import { originAllowed } from "./origin";
import { databaseReady } from "./ready";

const PROTOCOL = "2025-03-26";
const SUPPORTED = new Set(["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]);

const TOOLS = [
  { name: "agent_pay_discover", description: "List Agent Pay services. Read-only. Never spends.", readOnly: true },
  { name: "agent_pay_budget", description: "Read on-chain vault budget for this credential’s owner and agent. Never spends.", readOnly: true },
  { name: "agent_pay_quote", description: "Create an idempotent quote. No signature and no broadcast.", readOnly: false },
  { name: "agent_pay_prepare", description: "Return unsigned vault pay() calldata. Hosted MCP never signs.", readOnly: false },
  { name: "agent_pay_verify", description: "Verify a hash the agent already broadcast. Does not sign.", readOnly: false },
  { name: "agent_pay_receipt", description: "Read a verified receipt and service result. Does not sign.", readOnly: true },
  { name: "agent_pay_execute", description: "Hosted MCP cannot sign. Returns SIGNER_REQUIRED. Use a local agent key.", readOnly: false },
  { name: "agent_pay_status", description: "Quote or receipt status. Does not sign.", readOnly: true },
  { name: "agent_pay_history", description: "Recent quotes for this credential. Does not sign.", readOnly: true },
] as const;

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

function rpcResult(id: Rpc["id"], result: unknown): Response {
  return Response.json({ jsonrpc: "2.0", id, result }, { headers: { "cache-control": "no-store", "content-type": "application/json" } });
}

function rpcError(id: Rpc["id"], code: number, message: string, http = 200): Response {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status: http, headers: { "cache-control": "no-store" } });
}

function toolSchema(name: string): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  if (name === "agent_pay_quote") {
    properties.serviceId = { type: "string" };
    properties.input = { type: "string" };
    properties.idempotencyKey = { type: "string" };
    required.push("serviceId", "input", "idempotencyKey");
  }
  if (name === "agent_pay_prepare" || name === "agent_pay_receipt" || name === "agent_pay_status") {
    properties.quoteId = { type: "string" };
    required.push("quoteId");
  }
  if (name === "agent_pay_verify") {
    properties.quoteId = { type: "string" };
    properties.txHash = { type: "string" };
    required.push("quoteId", "txHash");
  }
  return { type: "object", properties, required, additionalProperties: false };
}

async function agentPay(bearer: string, path: string[], method: string, body?: unknown): Promise<unknown> {
  const headers = new Headers({ authorization: `Bearer ${bearer}`, "content-type": "application/json" });
  const request = new Request("https://settlark.local/mcp", {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await handleAgentPay(request, path);
  const json = (await response.json()) as { error?: string; code?: string };
  if (!response.ok) throw new HttpError(json.error ?? "Agent Pay request failed", response.status, json.code ?? "agent_pay_failure");
  return json;
}

async function callTool(name: string, args: Record<string, unknown>, bearer: string): Promise<unknown> {
  if (name === "agent_pay_execute" || name === "agent_pay_purchase") {
    return {
      code: "SIGNER_REQUIRED",
      error: "Hosted MCP does not hold an agent key and will not sign. Prepare locally, then broadcast from the agent wallet.",
      signed: false,
    };
  }
  if (name === "agent_pay_discover") return agentPay(bearer, ["services"], "GET");
  if (name === "agent_pay_budget") return agentPay(bearer, ["budget"], "GET");
  if (name === "agent_pay_quote") return agentPay(bearer, ["quote"], "POST", args);
  if (name === "agent_pay_prepare") return agentPay(bearer, ["prepare"], "POST", { quoteId: args.quoteId });
  if (name === "agent_pay_verify") return agentPay(bearer, ["verify"], "POST", { quoteId: args.quoteId, txHash: args.txHash });
  if (name === "agent_pay_receipt" || name === "agent_pay_status") return agentPay(bearer, ["receipt", String(args.quoteId ?? "")], "GET");
  if (name === "agent_pay_history") return agentPay(bearer, ["quotes"], "GET");
  throw new HttpError(`Unknown tool ${name}`, 404, "not_found");
}

export async function handleMcp(request: Request): Promise<Response> {
  if (request.method === "GET") {
    return Response.json(
      {
        name: "settlark-mcp",
        transport: "streamable-http",
        protocolVersion: PROTOCOL,
        auth: "Bearer sl_agent_… (private Agent Pay credential). Hosted MCP never signs.",
        methods: ["initialize", "tools/list", "tools/call", "ping"],
      },
      { status: 200, headers: { allow: "POST, GET, OPTIONS" } },
    );
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { allow: "POST, GET, OPTIONS" } });
  }
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { allow: "POST, GET, OPTIONS" } });
  if (request.headers.get("origin") && !originAllowed(request)) {
    return Response.json({ error: "Origin rejected", code: "origin" }, { status: 403 });
  }

  let message: Rpc;
  try {
    message = (await request.json()) as Rpc;
  } catch {
    return rpcError(null, -32700, "Parse error", 400);
  }

  const method = message.method ?? "";
  if (message.id === undefined || message.id === null) {
    return new Response(null, { status: 202 });
  }

  const version = request.headers.get("mcp-protocol-version") ?? (typeof message.params?.protocolVersion === "string" ? message.params.protocolVersion : PROTOCOL);
  if (version && !SUPPORTED.has(version) && method === "initialize") {
    // Still accept initialize and negotiate down.
  }

  const presented = request.headers.get("authorization") ?? "";
  if (!/^Bearer sl_agent_[A-Za-z0-9_-]{43}$/.test(presented)) {
    return rpcError(message.id, -32001, "UNAUTHENTICATED: Bearer sl_agent_ credential required", 401);
  }
  await databaseReady();
  try {
    await requireAgentPayBearer(request);
  } catch (error) {
    const text = error instanceof HttpError ? error.message : "UNAUTHENTICATED";
    return rpcError(message.id, -32001, `UNAUTHENTICATED: ${text}`, 401);
  }

  if (method === "initialize") {
    return rpcResult(message.id, {
      protocolVersion: SUPPORTED.has(version) ? version : PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "settlark-mcp", version: "0.2.0" },
      instructions: "Private hosted MCP. Discovery, budget, quote and prepare only. Payments are signed by the agent wallet, never by this server.",
    });
  }

  const bearer = /^Bearer (sl_agent_[A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!bearer) return rpcError(message.id, -32001, "UNAUTHENTICATED: Bearer sl_agent_ credential required", 401);

  if (method === "ping") return rpcResult(message.id, {});
  if (method === "tools/list") {
    return rpcResult(message.id, {
      tools: TOOLS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        inputSchema: toolSchema(tool.name),
        annotations: { readOnlyHint: tool.readOnly, destructiveHint: false, openWorldHint: false },
      })),
    });
  }
  if (method === "tools/call") {
    const name = typeof message.params?.name === "string" ? message.params.name : "";
    const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
    try {
      const result = await callTool(name, args, bearer);
      const failed = Boolean(result && typeof result === "object" && "code" in result && (result as { code: string }).code === "SIGNER_REQUIRED");
      return rpcResult(message.id, { content: [{ type: "text", text: JSON.stringify(result) }], isError: failed });
    } catch (error) {
      const text = error instanceof HttpError ? `${error.code}: ${error.message}` : "tool failed";
      return rpcResult(message.id, { content: [{ type: "text", text }], isError: true });
    }
  }
  return rpcError(message.id, -32601, "Method not found", 404);
}
