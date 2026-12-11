import { handleAgentPay, requireAgentPayBearer } from "./agent-pay";
import { HttpError, readBoundedText } from "./http";
import { originAllowed } from "./origin";
import { rateLimit } from "./rateLimit";
import { databaseReady } from "./ready";

const PROTOCOL = "2025-03-26";
const SUPPORTED = new Set(["2025-03-26", "2025-06-18", "2025-11-25"]);
const ALLOW = "POST, OPTIONS";

const TOOLS = [
  { name: "agent_pay_discover", description: "List Agent Pay services. Read-only. Never spends.", readOnly: true },
  { name: "agent_pay_budget", description: "Read on-chain vault budget for this credential’s owner and agent. Never spends.", readOnly: true },
  { name: "agent_pay_quote", description: "Create an idempotent quote. No signature and no broadcast.", readOnly: false },
  { name: "agent_pay_prepare", description: "Return unsigned vault pay() calldata. Hosted MCP never signs.", readOnly: false },
  { name: "agent_pay_verify", description: "Verify a hash the agent already broadcast. Does not sign.", readOnly: false },
  { name: "agent_pay_receipt", description: "Read a verified receipt and service result. Does not sign.", readOnly: true },
  { name: "agent_pay_retry_delivery", description: "Retry delivery for a confirmed quote without creating a payment.", readOnly: false },
  { name: "agent_pay_execute", description: "Hosted MCP cannot sign. Returns SIGNER_REQUIRED. Use a local agent key.", readOnly: true },
  { name: "agent_pay_status", description: "Quote or receipt status. Does not sign.", readOnly: true },
  { name: "agent_pay_history", description: "Recent quotes for this credential. Does not sign.", readOnly: true },
] as const;

type Rpc = { jsonrpc: "2.0"; id?: string | number; method: string; params?: Record<string, unknown> };

function object(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isRpc(value: unknown): value is Rpc {
  return object(value) && value.jsonrpc === "2.0" && typeof value.method === "string" && value.method.length > 0 &&
    (value.id === undefined || typeof value.id === "string" || Number.isSafeInteger(value.id)) &&
    (value.params === undefined || object(value.params));
}

function rpcResult(id: Rpc["id"], result: unknown): Response {
  return Response.json({ jsonrpc: "2.0", id, result }, { headers: { "cache-control": "no-store", "content-type": "application/json" } });
}

function rpcError(id: Rpc["id"] | null, code: number, message: string, http = 200): Response {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, { status: http, headers: { "cache-control": "no-store" } });
}

function toolSchema(name: string) {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  if (name === "agent_pay_quote") {
    properties.serviceId = { type: "string" };
    properties.input = { type: "string" };
    properties.idempotencyKey = { type: "string" };
    required.push("serviceId", "input", "idempotencyKey");
  }
  if (["agent_pay_prepare", "agent_pay_receipt", "agent_pay_retry_delivery", "agent_pay_status"].includes(name)) {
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
  if (name === "agent_pay_retry_delivery") return agentPay(bearer, ["delivery", String(args.quoteId)], "POST");
  if (name === "agent_pay_receipt" || name === "agent_pay_status") return agentPay(bearer, ["receipt", String(args.quoteId ?? "")], "GET");
  if (name === "agent_pay_history") return agentPay(bearer, ["quotes"], "GET");
  throw new HttpError(`Unknown tool ${name}`, 404, "not_found");
}

export async function handleMcp(request: Request): Promise<Response> {
  if (request.headers.has("origin") && !originAllowed(request)) {
    return Response.json({ error: "Origin rejected", code: "origin" }, { status: 403 });
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { allow: ALLOW } });
  }
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: ALLOW } });
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return rpcError(null, -32600, "POST requires application/json", 415);
  }
  const accepts = request.headers.get("accept")?.split(",").some((entry) => {
    const [type, ...params] = entry.trim().toLowerCase().split(";");
    return ["application/json", "application/*", "*/*"].includes(type!.trim()) &&
      !params.some((param) => /^q\s*=\s*0(?:\.0+)?$/.test(param.trim()));
  });
  if (accepts === false) {
    return rpcError(null, -32600, "Accept must allow application/json", 406);
  }

  let message: unknown;
  try {
    message = JSON.parse(await readBoundedText(request, 32 * 1024)) as unknown;
  } catch (error) {
    if (error instanceof HttpError && error.status === 413) return rpcError(null, -32600, error.message, 413);
    return rpcError(null, -32700, "Parse error", 400);
  }
  if (!isRpc(message)) return rpcError(null, -32600, "Invalid request", 400);
  const { id, method, params } = message;
  const transportVersion = request.headers.get("mcp-protocol-version");
  if (transportVersion !== null && !SUPPORTED.has(transportVersion)) {
    return rpcError(id, -32600, "Unsupported MCP protocol version", 400);
  }

  const bearer = /^Bearer (sl_agent_[A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!bearer) {
    return rpcError(id, -32001, "UNAUTHENTICATED: Bearer sl_agent_ credential required", 401);
  }
  try {
    await databaseReady();
    const credential = await requireAgentPayBearer(request);
    await rateLimit(request, "public.read", `mcp:${credential.id}`);
  } catch (error) {
    if (error instanceof HttpError && error.status < 500) {
      return rpcError(id, -32001, error.message, error.status);
    }
    return rpcError(id, -32603, "MCP temporarily unavailable", 503);
  }

  if (id === undefined) {
    if (method === "notifications/initialized" || method === "notifications/cancelled") return new Response(null, { status: 202 });
    return rpcError(null, -32600, "Unsupported notification or missing request ID", 400);
  }
  if (method === "initialize") {
    const version = params?.protocolVersion;
    const info = params?.clientInfo;
    if (typeof version !== "string" || !object(params?.capabilities) ||
        !object(info) || typeof info.name !== "string" || typeof info.version !== "string") {
      return rpcError(id, -32602, "Invalid initialize parameters");
    }
    return rpcResult(id, {
      protocolVersion: SUPPORTED.has(version) ? version : PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "settlark-mcp", version: "0.2.0" },
      instructions: "Private hosted MCP. Payments are signed by the local agent wallet. This server verifies payments and returns delivery status.",
    });
  }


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
    const name = params?.name;
    const args = params?.arguments === undefined ? {} : params.arguments;
    if (typeof name !== "string" || !object(args) ||
        (name !== "agent_pay_purchase" && !TOOLS.some((tool) => tool.name === name))) {
      return rpcError(id, -32602, "Invalid tool name or arguments");
    }
    const { properties, required } = toolSchema(name);
    if (required.some((key) => typeof args[key] !== "string") ||
        Object.keys(args).some((key) => !Object.hasOwn(properties, key))) {
      return rpcError(id, -32602, "Invalid tool arguments");
    }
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
