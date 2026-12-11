import { beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { HttpError } from "../src/server/http";

const requireAgentPayBearer = vi.fn();
const handleAgentPay = vi.fn();

vi.mock("../src/server/agent-pay", () => ({
  requireAgentPayBearer: (...args: unknown[]) => requireAgentPayBearer(...args),
  handleAgentPay: (...args: unknown[]) => handleAgentPay(...args),
}));
vi.mock("../src/server/ready", () => ({ databaseReady: vi.fn() }));
vi.mock("../src/server/rateLimit", () => ({ rateLimit: vi.fn() }));
vi.mock("../src/server/origin", () => ({ originAllowed: () => true }));

const { handleMcp } = await import("../src/server/mcp-http");

const TOKEN = `sl_agent_${"a".repeat(43)}`;
const auth = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };

function post(body: unknown, headers: HeadersInit = auth) {
  return handleMcp(new Request("https://settlark.vercel.app/api/mcp", { method: "POST", headers, body: JSON.stringify(body) }));
}

describe("hosted MCP", () => {
  beforeEach(() => {
    requireAgentPayBearer.mockReset().mockResolvedValue({ id: "cred-1", owner: "0x11", agent: "0x12" });
    handleAgentPay.mockReset();
  });

  it("rejects initialize without a bearer", async () => {
    const response = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, { "content-type": "application/json" });
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toMatch(/UNAUTHENTICATED/);
    expect(requireAgentPayBearer).not.toHaveBeenCalled();
  });

  it("rejects an invalid credential", async () => {
    requireAgentPayBearer.mockRejectedValueOnce(new HttpError("Agent credential is missing, expired or revoked", 401, "agent_credential"));
    const response = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    expect(response.status).toBe(401);
  });

  it("rejects a revoked credential", async () => {
    requireAgentPayBearer.mockRejectedValueOnce(new HttpError("Agent credential is missing, expired or revoked", 401, "agent_credential"));
    const response = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(response.status).toBe(401);
  });

  it("lists tools after an authenticated handshake", async () => {
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
    expect(init.status).toBe(200);
    const listed = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const body = (await listed.json()) as { result: { tools: { name: string }[] } };
    expect(body.result.tools.map((tool) => tool.name)).toContain("agent_pay_discover");
    expect(body.result.tools.map((tool) => tool.name)).toContain("agent_pay_execute");
  });

  it("interoperates with the MCP SDK through initialization, discovery and the signing gate", async () => {
    const methods: string[] = [];
    const transport = new StreamableHTTPClientTransport(new URL("https://settlark.vercel.app/api/mcp"), {
      requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.method === "POST") methods.push((await request.clone().json()).method);
        return handleMcp(request);
      },
    });
    handleAgentPay.mockImplementation(async () => Response.json({ services: [{ id: "document-hash" }] }));
    const client = new Client({ name: "settlark-sdk-check", version: "1" });
    try {
      await client.connect(transport);
      expect((await client.listTools()).tools.some((tool) => tool.name === "agent_pay_discover")).toBe(true);
      expect(await client.callTool({ name: "agent_pay_discover", arguments: {} })).toMatchObject({ isError: false });
      expect(await client.callTool({ name: "agent_pay_execute", arguments: {} })).toMatchObject({ isError: true });
      expect(methods).toEqual(["initialize", "notifications/initialized", "tools/list", "tools/call", "tools/call"]);
    } finally {
      await client.close();
    }
  });

  it("returns SIGNER_REQUIRED for hosted execute", async () => {
    const response = await post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "agent_pay_execute", arguments: {} } });
    const body = (await response.json()) as { result: { isError: boolean; content: { text: string }[] } };
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0]!.text).toMatch(/SIGNER_REQUIRED/);
  });

  it("does not leak another account's quote", async () => {
    handleAgentPay.mockResolvedValueOnce(Response.json({ error: "Unknown quote", code: "quote" }, { status: 404 }));
    const response = await post({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "agent_pay_receipt", arguments: { quoteId: "00000000-0000-4000-8000-000000000099" } } });
    const body = (await response.json()) as { result: { isError: boolean; content: { text: string }[] } };
    expect(body.result.isError).toBe(true);
    expect(body.result.content[0]!.text).toMatch(/quote/);
  });

  it("rejects malformed JSON", async () => {
    const response = await handleMcp(new Request("https://settlark.vercel.app/api/mcp", { method: "POST", headers: auth, body: "{not-json" }));
    expect(response.status).toBe(400);
  });

  it("rejects unknown methods", async () => {
    const response = await post({ jsonrpc: "2.0", id: 9, method: "secrets/dump" });
    expect(response.status).toBe(404);
  });

  it("validates envelopes before dispatch and authenticates the initialized notification", async () => {
    for (const body of [null, [], { jsonrpc: "1.0", id: 1, method: "ping" }, { jsonrpc: "2.0", id: {}, method: "ping" }]) {
      const reply = await post(body);
      expect(reply.status).toBe(400);
      expect((await reply.json()).error.code).toBe(-32600);
    }
    const notification = { jsonrpc: "2.0", method: "notifications/initialized" };
    expect((await post(notification, { "content-type": "application/json" })).status).toBe(401);
    expect((await post(notification)).status).toBe(202);
  });

  it("enforces bounded body, negotiated version and tool arguments", async () => {
    expect((await post({ jsonrpc: "2.0", id: 1, method: "ping", params: { data: "a".repeat(65_536) } })).status).toBe(413);
    const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
    expect((await post(ping, { ...auth, accept: "text/event-stream" })).status).toBe(406);
    expect((await post(ping, { ...auth, "content-type": "text/plain" })).status).toBe(415);
    expect((await post(ping, { ...auth, "mcp-protocol-version": "unsupported" })).status).toBe(400);
    const response = await post({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "agent_pay_prepare", arguments: [] } });
    expect((await response.json()).error.code).toBe(-32602);
    expect(handleAgentPay).not.toHaveBeenCalled();
  });
});
