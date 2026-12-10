import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../src/server/http";

const requireAgentPayBearer = vi.fn();
const handleAgentPay = vi.fn();

vi.mock("../src/server/agent-pay", () => ({
  requireAgentPayBearer: (...args: unknown[]) => requireAgentPayBearer(...args),
  handleAgentPay: (...args: unknown[]) => handleAgentPay(...args),
}));
vi.mock("../src/server/ready", () => ({ databaseReady: vi.fn() }));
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
});
