import { describe, expect, it } from "vitest";
import { handleMcp } from "../src/server/mcp-http";

describe("hosted MCP", () => {
  it("rejects initialize without a bearer", async () => {
    const response = await handleMcp(
      new Request("https://settlark.vercel.app/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "0" } } }),
      }),
    );
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { message: string } };
    expect(body.error.message).toMatch(/UNAUTHENTICATED/);
  });
});
