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
}
