import { createHash } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb, schema } from "@settlark/db";
import { SettlarkAgentPayClient } from "@settlark/sdk";
import { requireActor, requireReader } from "./auth.js";
import type { ToolSpec } from "./tools.js";

const inputSchema = (allowed: Record<string, number>) => ({
  type: "object",
  properties: Object.fromEntries(Object.entries(allowed).map(([key, maxLength]) => [key, { type: "string", maxLength, minLength: 1 }])),
  required: Object.keys(allowed),
  additionalProperties: false,
});

const operations = {
  agent_pay_discover: { name: "List fixed Agent Pay services including bitcoin-market intelligence. Discovery is read-only, never spends.", readOnly: true, args: {} },
  agent_pay_budget: { name: "Read the configured agent wallet’s on-chain budget for the configured service. A balance is not permission to spend.", readOnly: true, args: {} },
  agent_pay_quote: { name: "Create or recover an idempotent fixed-service quote for the mapped agent. No wallet signature or payment.", readOnly: false, args: { serviceId: 40, input: 4096, idempotencyKey: 80 } },
  agent_pay_prepare: { name: "Prepare the canonical vault transaction for the mapped quote. Return it unsigned; no wallet key, signature or broadcast accepted.", readOnly: false, args: { quoteId: 36 } },
  agent_pay_verify: { name: "Verify a hash broadcast outside MCP by the configured agent. Does not sign or send. Receipt may be pending.", readOnly: false, args: { quoteId: 36, txHash: 66 } },
  agent_pay_receipt: { name: "Read the mapped quote’s receipt and service result, when verified. Does not sign or send.", readOnly: true, args: { quoteId: 36 } },
} as const satisfies Record<string, { name: string; readOnly: boolean; args: Record<string, number> }>;

type Operation = keyof typeof operations;

export const AGENT_PAY_TOOLS: ToolSpec[] = Object.entries(operations).map(([name, op]) => ({
  name, description: op.name, readOnly: op.readOnly, inputSchema: inputSchema(op.args),
}));

export function isAgentPayTool(name: string): name is Operation {
  return Object.hasOwn(operations, name);
}

export function agentPayArguments(name: Operation, input: Record<string, unknown>): Record<string, string> {
  const allowed: Record<string, number> = operations[name].args;
  for (const key of Object.keys(input)) {
    if (!Object.hasOwn(allowed, key)) throw new Error(`Unsupported Agent Pay argument: ${key}`);
  }
  const args: Record<string, string> = {};
  for (const [key, max] of Object.entries(allowed)) {
    const value = input[key];
    if (typeof value !== "string" || value.length === 0 || value.length > max) throw new Error(`Invalid Agent Pay argument: ${key}`);
    args[key] = value;
  }
  if (args.txHash && !/^0x[0-9a-f]{64}$/i.test(args.txHash)) throw new Error("txHash must be a 32-byte hash");
  return args;
}

export async function callAgentPayTool(name: Operation, input: Record<string, unknown>): Promise<unknown> {
  const args = agentPayArguments(name, input);
  const actor = operations[name].readOnly ? await requireReader({}) : await requireActor({}, "orders.write");
  const baseUrl = process.env.SETTLARK_API_URL ?? "";
  if (name === "agent_pay_discover") {
    const publicClient = new SettlarkAgentPayClient({ baseUrl });
    return { ...await publicClient.discover(), config: await publicClient.config(), signed: false };
  }
  // Every MCP process is pinned to one mapped organization and one provider bearer.
  // Tool callers cannot override either credential or send an unreviewed transaction.
  const apiKey = process.env.SETTLARK_AGENT_PAY_API_KEY ?? "";
  if (actor.orgId !== process.env.SETTLARK_AGENT_PAY_ORG_ID || !/^sl_agent_[A-Za-z0-9_-]{43}$/.test(apiKey)) {
    throw new Error("Agent Pay bearer is not mapped to the current MCP organization");
  }
  const credentials = schema.agentPayCredentials;
  const [credential] = await getDb().select({ id: credentials.id }).from(credentials).where(and(
    eq(credentials.userId, actor.userId), eq(credentials.tokenHash, createHash("sha256").update(apiKey).digest("hex")),
    isNull(credentials.revokedAt), gt(credentials.expiresAt, new Date()),
  )).limit(1);
  if (!credential) throw new Error("Agent Pay bearer is not active for the mapped MCP user");
  const client = new SettlarkAgentPayClient({ baseUrl, apiKey });
  if (name === "agent_pay_budget") return { budget: await client.budget(), signed: false };
  if (name === "agent_pay_quote") return { quote: await client.quote({ serviceId: args.serviceId!, input: args.input!, idempotencyKey: args.idempotencyKey! }), signed: false };
  if (name === "agent_pay_prepare") return { preparation: await client.prepare(args.quoteId!), signed: false };
  if (name === "agent_pay_verify") return { verification: await client.verify(args.quoteId!, args.txHash!), signed: false };
  return { receipt: await client.receipt(args.quoteId!), signed: false };
}
