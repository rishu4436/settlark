import { expect, it } from "vitest";
import { AGENT_PAY_TOOLS, agentPayArguments, isAgentPayTool } from "../src/agent-pay.js";
import { callTool } from "../src/tools.js";

it("exposes only Agent Pay discovery, budget, unsigned preparation and hash verification operations", () => {
  expect(AGENT_PAY_TOOLS.map((tool) => tool.name)).toEqual([
    "agent_pay_discover", "agent_pay_budget", "agent_pay_quote", "agent_pay_prepare", "agent_pay_verify", "agent_pay_receipt",
  ]);
  expect(AGENT_PAY_TOOLS.filter((tool) => tool.readOnly).map((tool) => tool.name)).toEqual([
    "agent_pay_discover", "agent_pay_budget", "agent_pay_receipt",
  ]);
  expect(isAgentPayTool("agent_pay_sign")).toBe(false);
});

it("rejects unknown overrides and unstructured fields before contacting the Agent Pay API", async () => {
  expect(() => agentPayArguments("agent_pay_prepare", { quoteId: "id", to: "unreviewed-target" })).toThrow(/Unsupported/);
  expect(() => agentPayArguments("agent_pay_quote", { serviceId: "document-hash", input: { signature: "0x12" }, idempotencyKey: "test-123" })).toThrow(/input/);
  expect(() => agentPayArguments("agent_pay_budget", { token: "alternate-secret" })).toThrow(/Unsupported/);
  await expect(callTool("agent_pay_prepare", { quoteId: "id", privateKey: "unused" })).rejects.toThrow(/cannot sign/);
  await expect(callTool("agent_pay_verify", { quoteId: "id", txHash: "0x0102" })).rejects.toThrow(/hash/);
});
