import { z } from "zod";

export const NODE_TYPES = [
  "input",
  "quote",
  "execute",
  "validate",
  "fallback",
  "aggregate",
  "settle",
  "deliver",
] as const;

export type NodeType = (typeof NODE_TYPES)[number];

export const workflowNodeSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/),
  type: z.enum(NODE_TYPES),
  label: z.string().min(1).max(80),
  serviceType: z.string().min(1).max(64).optional(),
  outputSchema: z.string().min(1).max(64).optional(),
  costCap: z.string().regex(/^\d+$/).optional(),
  timeoutMs: z.number().int().positive().max(120_000).optional(),
  retries: z.number().int().min(0).max(3).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});

export const workflowEdgeSchema = z.object({
  from: z.string(),
  to: z.string(),
  when: z.enum(["success", "failure"]).default("success"),
});

export const workflowGraphSchema = z.object({
  nodes: z.array(workflowNodeSchema).min(1).max(24),
  edges: z.array(workflowEdgeSchema).max(48),
});

/** Published workflow policy. Integer base units as strings. */
export const workflowPolicySchema = z.object({
  price: z.string().regex(/^\d+$/),
  maxProviderCost: z.string().regex(/^\d+$/),
  feeBps: z.number().int().min(0).max(10_000),
  minMarginBps: z.number().int().min(0).max(10_000),
  outputSchema: z.string().min(1).max(64),
});
export type WorkflowPolicy = z.infer<typeof workflowPolicySchema>;

export type WorkflowGraph = z.infer<typeof workflowGraphSchema>;
export type WorkflowNode = z.infer<typeof workflowNodeSchema>;

export class WorkflowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowError";
  }
}

const URL_LIKE = /https?:\/\/|file:|data:|javascript:/i;

export function assertWorkflowGraph(graph: WorkflowGraph): void {
  const parsed = workflowGraphSchema.parse(graph);
  const ids = new Set<string>();
  for (const node of parsed.nodes) {
    if (ids.has(node.id)) throw new WorkflowError(`Duplicate node ${node.id}`);
    ids.add(node.id);
    const blob = JSON.stringify(node);
    if (URL_LIKE.test(blob)) {
      throw new WorkflowError("Workflow nodes cannot contain URLs. Register providers separately.");
    }
    if ((node.type === "quote" || node.type === "execute") && !node.serviceType) {
      throw new WorkflowError(`${node.id} requires a service type`);
    }
  }
  const inputs = parsed.nodes.filter((n) => n.type === "input");
  const settles = parsed.nodes.filter((n) => n.type === "settle");
  const delivers = parsed.nodes.filter((n) => n.type === "deliver");
  if (inputs.length !== 1) throw new WorkflowError("Workflow needs exactly one input node");
  if (settles.length !== 1) throw new WorkflowError("Workflow needs exactly one settle node");
  if (delivers.length !== 1) throw new WorkflowError("Workflow needs exactly one deliver node");

  const outgoing = new Map<string, string[]>();
  for (const id of ids) outgoing.set(id, []);
  for (const edge of parsed.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) throw new WorkflowError("Edge references an unknown node");
    if (edge.from === edge.to) throw new WorkflowError("Self-edge");
    outgoing.get(edge.from)!.push(edge.to);
  }

  const indegree = new Map<string, number>();
  for (const id of ids) indegree.set(id, 0);
  for (const edge of parsed.edges) indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  const queue = [...ids].filter((id) => indegree.get(id) === 0);
  let seen = 0;
  const depth = new Map<string, number>();
  for (const id of queue) depth.set(id, 1);
  while (queue.length) {
    const id = queue.shift()!;
    seen += 1;
    for (const next of outgoing.get(id) ?? []) {
      depth.set(next, Math.max(depth.get(next) ?? 1, (depth.get(id) ?? 1) + 1));
      indegree.set(next, (indegree.get(next) ?? 1) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  if (seen !== ids.size) throw new WorkflowError("Workflow graph has a cycle");
  const maxDepth = Math.max(...depth.values());
  if (maxDepth > 8) throw new WorkflowError("Workflow is deeper than 8");

  // Reachability: every node must be reachable from the input node.
  const input = inputs[0]!.id;
  const reach = new Set<string>([input]);
  const stack = [input];
  while (stack.length) {
    const id = stack.pop()!;
    for (const next of outgoing.get(id) ?? []) {
      if (!reach.has(next)) {
        reach.add(next);
        stack.push(next);
      }
    }
  }
  const unreachable = [...ids].filter((id) => !reach.has(id));
  if (unreachable.length) throw new WorkflowError(`Unreachable nodes: ${unreachable.join(", ")}`);

  // Fallback nodes are only entered through failure edges from an execute node and must not be dead ends.
  const byId = new Map(parsed.nodes.map((n) => [n.id, n]));
  for (const edge of parsed.edges) {
    const to = byId.get(edge.to)!;
    const from = byId.get(edge.from)!;
    if (edge.when === "failure" && from.type !== "execute") throw new WorkflowError("Failure edges must start at an execute node");
    if (to.type === "fallback" && edge.when !== "failure") throw new WorkflowError(`${to.id} must be entered by a failure edge`);
  }
  const settleNode = settles[0]!;
  if ((outgoing.get(settleNode.id) ?? []).length > 0) throw new WorkflowError("Settle must be terminal");
  for (const node of parsed.nodes) {
    if (node.type === "execute" && !node.costCap) throw new WorkflowError(`${node.id} needs a cost cap`);
    if (node.type === "execute" && !node.outputSchema) throw new WorkflowError(`${node.id} needs an output schema`);
    if (node.type === "execute" && BigInt(node.costCap!) === 0n) throw new WorkflowError(`${node.id} cost cap must be positive`);
  }
}

/** Deterministic topological order (Kahn, ties broken by node id). Repeated service types stay distinct nodes. */
export function executionOrder(graph: WorkflowGraph): WorkflowNode[] {
  assertWorkflowGraph(graph);
  const indegree = new Map<string, number>(graph.nodes.map((n) => [n.id, 0]));
  for (const e of graph.edges) indegree.set(e.to, (indegree.get(e.to) ?? 0) + 1);
  const ready = graph.nodes.filter((n) => indegree.get(n.id) === 0).map((n) => n.id).sort();
  const out: WorkflowNode[] = [];
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  while (ready.length) {
    const id = ready.shift()!;
    out.push(byId.get(id)!);
    for (const e of graph.edges.filter((edge) => edge.from === id).sort((a, b) => (a.to < b.to ? -1 : 1))) {
      indegree.set(e.to, indegree.get(e.to)! - 1);
      if (indegree.get(e.to) === 0) {
        ready.push(e.to);
        ready.sort();
      }
    }
  }
  return out;
}

/** Paid service nodes, in execution order. Each node is distinct even if two share a service type. */
export function paidNodes(graph: WorkflowGraph): WorkflowNode[] {
  return executionOrder(graph).filter((n) => n.type === "execute");
}

export function predecessors(graph: WorkflowGraph, nodeId: string, when: "success" | "failure" = "success"): string[] {
  return graph.edges.filter((e) => e.to === nodeId && e.when === when).map((e) => e.from).sort();
}

/** Fallback node reached when an execute node fails (if any). */
export function fallbackFor(graph: WorkflowGraph, nodeId: string): WorkflowNode | null {
  const edge = graph.edges.find((e) => e.from === nodeId && e.when === "failure");
  if (!edge) return null;
  return graph.nodes.find((n) => n.id === edge.to && n.type === "fallback") ?? null;
}

/** The reference research-report workflow (market data -> statistics -> report). Values are illustrative caps. */
export const RESEARCH_REPORT_TEMPLATE: WorkflowGraph = {
  nodes: [
    { id: "input", type: "input", label: "Order input", x: 40, y: 200 },
    { id: "market", type: "execute", label: "Market data", serviceType: "market-data", outputSchema: "fx-rates.v1", costCap: "500000", x: 230, y: 90 },
    { id: "market_fallback", type: "fallback", label: "Market data fallback", x: 230, y: 300 },
    { id: "analytics", type: "execute", label: "Statistics", serviceType: "statistics", outputSchema: "stats.v1", costCap: "400000", x: 430, y: 200 },
    { id: "report", type: "execute", label: "Report assembly", serviceType: "report", outputSchema: "report.v1", costCap: "400000", x: 630, y: 200 },
    { id: "validate", type: "validate", label: "Validate output", x: 820, y: 200 },
    { id: "deliver", type: "deliver", label: "Deliver", x: 1000, y: 120 },
    { id: "settle", type: "settle", label: "Settle", x: 1000, y: 280 },
  ],
  edges: [
    { from: "input", to: "market", when: "success" },
    { from: "market", to: "market_fallback", when: "failure" },
    { from: "market", to: "analytics", when: "success" },
    { from: "market_fallback", to: "analytics", when: "success" },
    { from: "analytics", to: "report", when: "success" },
    { from: "market", to: "report", when: "success" },
    { from: "market_fallback", to: "report", when: "success" },
    { from: "report", to: "validate", when: "success" },
    { from: "validate", to: "deliver", when: "success" },
    { from: "deliver", to: "settle", when: "success" },
  ],
};
