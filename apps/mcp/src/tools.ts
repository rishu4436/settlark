import { randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { getAddress, isAddress, type Address } from "viem";
import { ALLOWED_CHAIN_IDS, TUSD8_ADDRESS, erc20Abi, publicClientFor } from "@settlark/chain";
import { assertWorkflowGraph } from "@settlark/core";
import { getDb, schema } from "@settlark/db";
import { AGENT_PAY_TOOLS, callAgentPayTool, isAgentPayTool } from "./agent-pay.js";
import { rejectSigningFields, requireActor, requireReader } from "./auth.js";

export type ToolSpec = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
};

const objectSchema = (properties: Record<string, unknown>, required: string[] = []): Record<string, unknown> => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

export const TOOLS: ToolSpec[] = [
  ...AGENT_PAY_TOOLS,
  {
    name: "balances",
    description: "Read an ERC-20 balanceOf. Default token is tUSD8. Does not sign or send a transaction.",
    readOnly: true,
    inputSchema: objectSchema({ address: { type: "string" }, chainId: { type: "integer" }, token: { type: "string" } }, ["address"]),
  },
  {
    name: "invoices",
    description: "List invoices for the mapped organization. Read-only.",
    readOnly: true,
    inputSchema: objectSchema({}),
  },
  {
    name: "orders",
    description: "List orders for the mapped organization. Read-only. A tx hash here is not a new settlement.",
    readOnly: true,
    inputSchema: objectSchema({}),
  },
  {
    name: "quotes",
    description: "List stored provider quotes for the mapped organization. Read-only.",
    readOnly: true,
    inputSchema: objectSchema({}),
  },
  {
    name: "rewards",
    description: "List points ledger rows for the mapped user. Read-only. Points are not a token.",
    readOnly: true,
    inputSchema: objectSchema({}),
  },
  {
    name: "agent_grants",
    description: "List application agent grants. Read-only. This does not revoke or sign on chain.",
    readOnly: true,
    inputSchema: objectSchema({}),
  },
  {
    name: "create_invoice_draft",
    description: "Insert a draft invoice and lines. Amounts are integer base units (2000000 = 2 tUSD8). No chain transaction.",
    readOnly: false,
    inputSchema: objectSchema(
      {
        recipient: { type: "string" },
        memo: { type: "string" },
        chainId: { type: "integer" },
        lines: { type: "array" },
      },
      ["recipient", "lines"],
    ),
  },
  {
    name: "create_workflow_draft",
    description: "Insert a draft workflow. A graph is validated and stored unpriced. No chain transaction.",
    readOnly: false,
    inputSchema: objectSchema({ name: { type: "string" }, graph: { type: "object" } }, ["name"]),
  },
];

function argsOf(input: unknown): Record<string, unknown> {
  if (input == null) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw new Error("arguments must be an object");
  return input as Record<string, unknown>;
}

function integerUnits(value: unknown, label: string): bigint {
  if (typeof value !== "string" || !/^\d+$/.test(value) || value === "0") throw new Error(`${label} must be a positive base-unit integer`);
  return BigInt(value);
}

function chainAllowed(chainId: number): boolean {
  return (ALLOWED_CHAIN_IDS as readonly number[]).includes(chainId);
}

export async function callTool(name: string, input: unknown): Promise<unknown> {
  const spec = TOOLS.find((tool) => tool.name === name);
  if (!spec) throw new Error("Unknown tool");
  const args = argsOf(input);
  rejectSigningFields(args);
  if (isAgentPayTool(name)) return callAgentPayTool(name, args);
  if (name === "balances") return balances(args);
  if (name === "invoices") return listInvoices(args);
  if (name === "orders") return listOrders(args);
  if (name === "quotes") return listQuotes(args);
  if (name === "rewards") return listRewards(args);
  if (name === "agent_grants") return listGrants(args);
  if (name === "create_invoice_draft") return createInvoice(args);
  if (name === "create_workflow_draft") return createWorkflow(args);
  throw new Error("Unknown tool");
}

async function balances(args: Record<string, unknown>): Promise<unknown> {
  if (typeof args.address !== "string" || !isAddress(args.address)) throw new Error("address is invalid");
  const chainId = typeof args.chainId === "number" ? args.chainId : Number(process.env.CHAIN_ID ?? 44005);
  if (!chainAllowed(chainId)) throw new Error("Chain is not enabled");
  const token = typeof args.token === "string" ? getAddress(args.token) : TUSD8_ADDRESS;
  if (typeof args.token === "string" && !isAddress(args.token)) throw new Error("token is invalid");
  const client = publicClientFor(chainId, process.env.RPC_URL);
  const balance = await client.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [getAddress(args.address) as Address],
  });
  return { chainId, token, address: getAddress(args.address), balance: balance.toString(), unit: "base", signed: false };
}

async function listInvoices(args: Record<string, unknown>): Promise<unknown> {
  const actor = await requireReader(args);
  const rows = await getDb()
    .select({
      id: schema.invoices.id,
      number: schema.invoices.number,
      status: schema.invoices.status,
      amount: schema.invoices.amount,
      recipient: schema.invoices.recipient,
      chainId: schema.invoices.chainId,
      createdAt: schema.invoices.createdAt,
    })
    .from(schema.invoices)
    .where(eq(schema.invoices.orgId, actor.orgId))
    .orderBy(desc(schema.invoices.createdAt))
    .limit(50);
  return { invoices: rows };
}

async function listOrders(args: Record<string, unknown>): Promise<unknown> {
  const actor = await requireReader(args);
  const rows = await getDb()
    .select({
      id: schema.orders.id,
      status: schema.orders.status,
      ledger: schema.orders.ledger,
      gross: schema.orders.gross,
      fee: schema.orders.fee,
      chainId: schema.orders.chainId,
      orderKey: schema.orders.orderKey,
      createdAt: schema.orders.createdAt,
    })
    .from(schema.orders)
    .where(eq(schema.orders.orgId, actor.orgId))
    .orderBy(desc(schema.orders.createdAt))
    .limit(50);
  return { orders: rows };
}

async function listQuotes(args: Record<string, unknown>): Promise<unknown> {
  const actor = await requireReader(args);
  const rows = await getDb()
    .select({
      id: schema.quotes.id,
      providerId: schema.quotes.providerId,
      amount: schema.quotes.amount,
      expiresAt: schema.quotes.expiresAt,
      accepted: schema.quotes.accepted,
      outputSchema: schema.quotes.outputSchema,
    })
    .from(schema.quotes)
    .innerJoin(schema.providers, eq(schema.providers.id, schema.quotes.providerId))
    .where(eq(schema.providers.orgId, actor.orgId))
    .orderBy(desc(schema.quotes.createdAt))
    .limit(50);
  return { quotes: rows };
}

async function listRewards(args: Record<string, unknown>): Promise<unknown> {
  const actor = await requireReader(args);
  const rows = await getDb()
    .select({
      id: schema.pointsLedger.id,
      mission: schema.pointsLedger.mission,
      points: schema.pointsLedger.points,
      status: schema.pointsLedger.status,
      ruleVersion: schema.pointsLedger.ruleVersion,
      seasonId: schema.pointsLedger.seasonId,
      ledger: schema.seasons.ledger,
      createdAt: schema.pointsLedger.createdAt,
    })
    .from(schema.pointsLedger)
    .innerJoin(schema.seasons, eq(schema.seasons.id, schema.pointsLedger.seasonId))
    .where(eq(schema.pointsLedger.userId, actor.userId))
    .orderBy(desc(schema.pointsLedger.createdAt))
    .limit(50);
  return { rewards: rows, note: "Sandbox rows use the sandbox season and are not Aevum points." };
}

async function listGrants(args: Record<string, unknown>): Promise<unknown> {
  const actor = await requireReader(args);
  const rows = await getDb()
    .select({
      id: schema.agentGrants.id,
      agentAddress: schema.agentGrants.agentAddress,
      chainId: schema.agentGrants.chainId,
      maxPerAction: schema.agentGrants.maxPerAction,
      aggregateCap: schema.agentGrants.aggregateCap,
      spent: schema.agentGrants.spent,
      expiry: schema.agentGrants.expiry,
      revokedAt: schema.agentGrants.revokedAt,
    })
    .from(schema.agentGrants)
    .where(eq(schema.agentGrants.orgId, actor.orgId))
    .orderBy(desc(schema.agentGrants.createdAt))
    .limit(50);
  return { grants: rows, signed: false };
}

async function createInvoice(args: Record<string, unknown>): Promise<unknown> {
  const actor = await requireActor(args, "commerce.write");
  if (!Array.isArray(args.lines) || args.lines.length === 0) throw new Error("lines are required");
  if (typeof args.recipient !== "string" || !isAddress(args.recipient)) throw new Error("recipient is invalid");
  const chainId = typeof args.chainId === "number" ? args.chainId : Number(process.env.CHAIN_ID ?? 44005);
  if (!chainAllowed(chainId)) throw new Error("Chain is not enabled");
  let total = 0n;
  const lines = args.lines.map((line) => {
    if (!line || typeof line !== "object") throw new Error("line is invalid");
    const row = line as Record<string, unknown>;
    if (typeof row.description !== "string" || row.description.length === 0 || row.description.length > 180) throw new Error("description is invalid");
    const quantity = integerUnits(row.quantity, "quantity");
    const unitPrice = integerUnits(row.unitPrice, "unitPrice");
    total += quantity * unitPrice;
    return { description: row.description, quantity: quantity.toString(), unitPrice: unitPrice.toString() };
  });
  const db = getDb();
  const [invoice] = await db
    .insert(schema.invoices)
    .values({
      orgId: actor.orgId,
      number: `DRAFT-${Date.now()}`,
      publicToken: randomBytes(24).toString("base64url"),
      status: "draft",
      memo: typeof args.memo === "string" ? args.memo.slice(0, 2000) : "",
      amount: total.toString(),
      recipient: getAddress(args.recipient),
      chainId,
    })
    .returning({ id: schema.invoices.id, status: schema.invoices.status, amount: schema.invoices.amount, publicToken: schema.invoices.publicToken });
  if (!invoice) throw new Error("invoice insert failed");
  await db.insert(schema.invoiceLines).values(lines.map((line) => ({ ...line, invoiceId: invoice.id })));
  return { invoice, signed: false, note: "Draft record only. No transaction was signed or broadcast." };
}

async function createWorkflow(args: Record<string, unknown>): Promise<unknown> {
  const actor = await requireActor(args, "workflows.write");
  if (typeof args.name !== "string" || args.name.trim().length === 0 || args.name.length > 80) throw new Error("name is invalid");
  if (args.graph !== undefined) assertWorkflowGraph(args.graph as never);
  const db = getDb();
  const [workflow] = await db
    .insert(schema.workflows)
    .values({ orgId: actor.orgId, name: args.name.trim(), status: "draft" })
    .returning({ id: schema.workflows.id, name: schema.workflows.name, status: schema.workflows.status });
  if (!workflow) throw new Error("workflow insert failed");
  if (args.graph !== undefined) {
    await db.insert(schema.workflowVersions).values({
      workflowId: workflow.id,
      version: 1,
      graph: args.graph,
      price: "0",
      maxProviderCost: "0",
      feeBps: 0,
      minMarginBps: 0,
      createdBy: actor.userId,
    });
  }
  return { workflow, priced: false, signed: false, note: "Draft record only. Price 0 means unpriced. No transaction was signed." };
}
