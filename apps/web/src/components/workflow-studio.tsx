"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Alert, Button, EmptyState, ErrorState, Field, LoadingBlock, QueryState, SandboxBadge } from "@/components/ui";
import { api, errorText } from "@/lib/http";
import { useApiQuery, useMe } from "@/lib/queries";
import { NODE_TYPES, type WorkflowEdge, type WorkflowGraph, type WorkflowNode, type WorkflowRow } from "@/lib/types";

const TEMPLATE: WorkflowGraph = {
  nodes: [
    { id: "input", type: "input", label: "Order", x: 40, y: 210 },
    { id: "quote", type: "quote", label: "Quote", serviceType: "research", costCap: "500000", x: 220, y: 80 },
    { id: "execute", type: "execute", label: "Execute", serviceType: "research", costCap: "500000", x: 220, y: 250 },
    { id: "validate", type: "validate", label: "Validate", x: 430, y: 160 },
    { id: "fallback", type: "fallback", label: "Fallback", x: 430, y: 330 },
    { id: "aggregate", type: "aggregate", label: "Aggregate", x: 640, y: 210 },
    { id: "settle", type: "settle", label: "Settle", x: 820, y: 120 },
    { id: "deliver", type: "deliver", label: "Deliver", x: 820, y: 300 },
  ],
  edges: [
    { from: "input", to: "quote", when: "success" },
    { from: "input", to: "execute", when: "success" },
    { from: "quote", to: "validate", when: "success" },
    { from: "execute", to: "validate", when: "success" },
    { from: "validate", to: "aggregate", when: "success" },
    { from: "validate", to: "fallback", when: "failure" },
    { from: "fallback", to: "aggregate", when: "success" },
    { from: "aggregate", to: "settle", when: "success" },
    { from: "settle", to: "deliver", when: "success" },
  ],
};

function graphError(graph: WorkflowGraph): string | null {
  if (graph.nodes.length < 1 || graph.nodes.length > 24) return "Use 1 to 24 nodes";
  if (graph.edges.length > 48) return "Too many edges";
  const ids = new Set<string>();
  for (const node of graph.nodes) {
    if (!/^[a-zA-Z0-9_-]{1,40}$/.test(node.id)) return `Bad id ${node.id}`;
    if (ids.has(node.id)) return `Duplicate node ${node.id}`;
    ids.add(node.id);
    if (/https?:\/\/|file:|data:|javascript:/i.test(JSON.stringify(node))) {
      return "Workflow nodes cannot contain URLs. Register providers separately.";
    }
    if ((node.type === "quote" || node.type === "execute") && !node.serviceType) return `${node.id} requires a service type`;
    if (node.costCap && !/^\d+$/.test(node.costCap)) return `${node.id} cost cap must be an integer in base units`;
  }
  const count = (type: WorkflowNode["type"]) => graph.nodes.filter((node) => node.type === type).length;
  if (count("input") !== 1) return "Workflow needs exactly one input node";
  if (count("settle") !== 1) return "Workflow needs exactly one settle node";
  if (count("deliver") !== 1) return "Workflow needs exactly one deliver node";
  const outgoing = new Map<string, string[]>();
  for (const id of ids) outgoing.set(id, []);
  for (const edge of graph.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) return "Edge references an unknown node";
    if (edge.from === edge.to) return "Self-edge";
    outgoing.get(edge.from)?.push(edge.to);
  }
  const indegree = new Map<string, number>([...ids].map((id) => [id, 0]));
  for (const edge of graph.edges) indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  const queue = [...ids].filter((id) => indegree.get(id) === 0);
  const depth = new Map<string, number>(queue.map((id) => [id, 1]));
  let seen = 0;
  while (queue.length) {
    const id = queue.shift();
    if (!id) break;
    seen += 1;
    for (const next of outgoing.get(id) ?? []) {
      depth.set(next, Math.max(depth.get(next) ?? 1, (depth.get(id) ?? 1) + 1));
      indegree.set(next, (indegree.get(next) ?? 1) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  if (seen !== ids.size) return "Workflow graph has a cycle";
  if (Math.max(...depth.values()) > 8) return "Workflow is deeper than 8";
  return null;
}

function readGraph(value: unknown): WorkflowGraph | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const graph = (record.graph ?? (record.version as { graph?: unknown } | undefined)?.graph) as WorkflowGraph | undefined;
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return null;
  return graph;
}

function cacheGraph(id: string, graph: WorkflowGraph) {
  sessionStorage.setItem(`sl-graph:${id}`, JSON.stringify(graph));
}

function cachedGraph(id: string): WorkflowGraph | null {
  const raw = sessionStorage.getItem(`sl-graph:${id}`);
  if (!raw) return null;
  try {
    return readGraph({ graph: JSON.parse(raw) as unknown });
  } catch {
    return null;
  }
}

export function WorkflowsSection() {
  const me = useMe();
  const signedIn = Boolean(me.data?.user);
  const list = useApiQuery<{ workflows: WorkflowRow[] }>(["workflows"], "/api/v1/workflows", signedIn);
  const [active, setActive] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("Untitled workflow");
  const [graph, setGraph] = useState<WorkflowGraph>(TEMPLATE);
  const [selected, setSelected] = useState("input");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [economics, setEconomics] = useState<string | null>(null);
  const [sandbox, setSandbox] = useState<unknown>(null);
  const [series, setSeries] = useState("");
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const detail = useApiQuery<unknown>(["workflow", active], active ? `/api/v1/workflows/${active}` : "/api/v1/workflows", Boolean(active));

  const node = graph.nodes.find((item) => item.id === selected) ?? graph.nodes[0];

  function load(id: string) {
    setActive(id);
    setSandbox(null);
    setNotice(null);
    const stored = cachedGraph(id);
    if (stored) setGraph(stored);
  }

  const detailGraph = useMemo(() => (detail.data ? readGraph(detail.data) : null), [detail.data]);

  async function save() {
    const problem = graphError(graph);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (!active) {
        const created = await api<{ workflow: WorkflowRow; version?: { price?: string; maxProviderCost?: string; feeBps?: number; minMarginBps?: number } }>(
          "/api/v1/workflows",
          { method: "POST", body: JSON.stringify({ name: draftName, graph }) },
        );
        setActive(created.workflow.id);
        cacheGraph(created.workflow.id, graph);
        const version = created.version;
        setEconomics(
          version
            ? `API version price ${version.price ?? "—"} base units, max provider cost ${version.maxProviderCost ?? "—"}, fee ${version.feeBps ?? "—"} bps, margin ${version.minMarginBps ?? "—"} bps.`
            : null,
        );
        setNotice("Workflow created. Price fields come from the API, not from this form.");
      } else {
        await api(`/api/v1/workflows/${active}`, { method: "PATCH", body: JSON.stringify({ graph }) });
        cacheGraph(active, graph);
        setNotice("Graph saved.");
      }
      void queryClient.invalidateQueries({ queryKey: ["workflows"] });
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/workflows/${active}/publish`, { method: "POST" });
      setNotice("Published.");
      void queryClient.invalidateQueries({ queryKey: ["workflows"] });
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function runSandbox() {
    if (!active) return;
    setBusy(true);
    setError(null);
    const numbers = series
      .split(",")
      .map((part) => Number(part.trim()))
      .filter((value) => Number.isFinite(value));
    try {
      const body = await api(`/api/v1/workflows/${active}/sandbox`, {
        method: "POST",
        body: JSON.stringify(numbers.length ? { series: numbers } : {}),
      });
      setSandbox(body);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  function updateNode(id: string, patch: Partial<WorkflowNode>) {
    setGraph((current) => ({
      ...current,
      nodes: current.nodes.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  }

  function addNode(type: WorkflowNode["type"]) {
    const singles = ["input", "settle", "deliver"] as const;
    if (singles.includes(type as (typeof singles)[number]) && graph.nodes.some((item) => item.type === type)) {
      setError(`Workflow needs exactly one ${type} node`);
      return;
    }
    const id = `n${graph.nodes.length + 1}`;
    setGraph((current) => ({
      ...current,
      nodes: [...current.nodes, { id, type, label: type, x: 48, y: 48 + current.nodes.length * 12 }],
    }));
    setSelected(id);
  }

  if (me.isLoading) return <LoadingBlock />;
  if (me.isError) return <ErrorState message={errorText(me.error)} onRetry={() => void me.refetch()} />;
  if (!me.data?.user) return <EmptyState title="Sign in required" body="Workflows are part of a signed-in workspace." />;

  return (
    <div className="grid gap-6">
      <QueryState
        loading={list.isLoading}
        error={list.error}
        onRetry={() => void list.refetch()}
        isEmpty={!list.data?.workflows.length}
        empty={<EmptyState title="No workflows" body="Start from the template. It is not saved until you create it." />}
      >
        <ul className="flex flex-wrap gap-2">
          {list.data?.workflows.map((row) => (
            <li key={row.id}>
              <button type="button" className="btn btn-ghost btn-small" aria-current={active === row.id ? "page" : undefined} onClick={() => load(row.id)}>
                {row.name} · {row.status}
              </button>
            </li>
          ))}
        </ul>
      </QueryState>
      {active && detail.isError ? <Alert>{errorText(detail.error)} The list does not include the graph. A graph saved in this browser is kept locally.</Alert> : null}
      {detailGraph ? (
        <Button
          variant="ghost"
          onClick={() => {
            setGraph(detailGraph);
            if (active) cacheGraph(active, detailGraph);
          }}
        >
          Use graph returned by the API
        </Button>
      ) : null}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <GraphCanvas graph={graph} selected={node?.id ?? ""} onSelect={setSelected} onMove={(id, x, y) => updateNode(id, { x, y })} />
        <form className="grid gap-3" onSubmit={(event) => event.preventDefault()}>
          {!active ? (
            <Field label="Name">
              <input className="input" value={draftName} onChange={(event) => setDraftName(event.target.value)} maxLength={80} />
            </Field>
          ) : (
            <p className="text-sm text-muted">Editing {active}. Rename is not offered because the API updates the graph only.</p>
          )}
          {node ? (
            <>
              <Field label="Label">
                <input className="input" value={node.label} onChange={(event) => updateNode(node.id, { label: event.target.value })} />
              </Field>
              {node.type === "quote" || node.type === "execute" ? (
                <Field label="Service type" hint="No URLs. Register the provider separately.">
                  <input className="input" value={node.serviceType ?? ""} onChange={(event) => updateNode(node.id, { serviceType: event.target.value })} />
                </Field>
              ) : null}
              <Field label="Cost cap" hint="Integer base units. Leave blank to omit.">
                <input className="input" inputMode="numeric" value={node.costCap ?? ""} onChange={(event) => updateNode(node.id, { costCap: event.target.value || undefined })} />
              </Field>
            </>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {NODE_TYPES.map((type) => (
              <Button key={type} variant="ghost" small onClick={() => addNode(type)}>
                Add {type}
              </Button>
            ))}
          </div>
          <EdgeEditor graph={graph} onChange={setGraph} />
          {economics ? <p className="text-sm text-muted">{economics}</p> : null}
          {notice ? <p className="text-sm">{notice}</p> : null}
          {error ? <Alert>{error}</Alert> : null}
          <Button disabled={busy} onClick={() => void save()}>
            {active ? "Save graph" : "Create workflow"}
          </Button>
          <Button variant="ghost" disabled={!active || busy} onClick={() => void publish()}>
            Publish
          </Button>
          <Field label="Sandbox series" hint="Optional comma-separated numbers. A sandbox run does not move tokens.">
            <input className="input" value={series} onChange={(event) => setSeries(event.target.value)} />
          </Field>
          <Button variant="ghost" disabled={!active || busy} onClick={() => void runSandbox()}>
            Sandbox run
          </Button>
        </form>
      </div>
      {sandbox ? <SandboxResult value={sandbox} /> : null}
      <OrderForm />
    </div>
  );
}

function GraphCanvas({
  graph,
  selected,
  onSelect,
  onMove,
}: {
  graph: WorkflowGraph;
  selected: string;
  onSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
}) {
  return (
    <div className="card overflow-hidden">
      <svg viewBox="0 0 1000 460" role="group" aria-label="Workflow graph" className="h-auto w-full">
        {graph.edges.map((edge) => {
          const from = graph.nodes.find((node) => node.id === edge.from);
          const to = graph.nodes.find((node) => node.id === edge.to);
          if (!from || !to) return null;
          const x1 = (from.x ?? 0) + 70;
          const y1 = (from.y ?? 0) + 24;
          const x2 = (to.x ?? 0) + 70;
          const y2 = (to.y ?? 0) + 24;
          return (
            <path
              key={`${edge.from}-${edge.to}-${edge.when}`}
              d={`M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}`}
              fill="none"
              stroke={edge.when === "failure" ? "var(--danger)" : "var(--muted)"}
              strokeDasharray={edge.when === "failure" ? "5 4" : undefined}
              strokeWidth="1.4"
            />
          );
        })}
        {graph.nodes.map((node) => (
          <g key={node.id} transform={`translate(${node.x ?? 0} ${node.y ?? 0})`}>
            <rect
              width="140"
              height="48"
              rx="12"
              fill="var(--card)"
              stroke={node.id === selected ? "var(--teal)" : "var(--line)"}
              strokeWidth="1.5"
              tabIndex={0}
              role="button"
              aria-label={`${node.type} ${node.label}`}
              aria-pressed={node.id === selected}
              onClick={() => onSelect(node.id)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(node.id);
                }
              }}
              onPointerDown={(event) => {
                const svg = (event.currentTarget as SVGRectElement).ownerSVGElement;
                if (!svg) return;
                const rect = svg.getBoundingClientRect();
                const move = (pointer: PointerEvent) => {
                  const x = ((pointer.clientX - rect.left) / rect.width) * 1000 - 70;
                  const y = ((pointer.clientY - rect.top) / rect.height) * 460 - 24;
                  onMove(node.id, Math.max(8, Math.min(840, x)), Math.max(8, Math.min(400, y)));
                };
                const up = () => {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", up);
                };
                window.addEventListener("pointermove", move);
                window.addEventListener("pointerup", up);
              }}
            />
            <text x="70" y="20" textAnchor="middle" fill="var(--muted)" fontSize="10">
              {node.type}
            </text>
            <text x="70" y="36" textAnchor="middle" fill="var(--ink)" fontSize="12">
              {node.label.slice(0, 16)}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function EdgeEditor({ graph, onChange }: { graph: WorkflowGraph; onChange: (graph: WorkflowGraph) => void }) {
  const [from, setFrom] = useState(graph.nodes[0]?.id ?? "");
  const [to, setTo] = useState(graph.nodes[1]?.id ?? "");
  const [when, setWhen] = useState<"success" | "failure">("success");
  return (
    <fieldset className="grid gap-2">
      <legend className="text-sm font-medium">Edges</legend>
      <ul className="grid gap-1 text-sm">
        {graph.edges.map((edge) => (
          <li key={`${edge.from}-${edge.to}-${edge.when}`} className="flex items-center justify-between gap-2">
            <span>
              {edge.from} → {edge.to} ({edge.when})
            </span>
            <Button
              variant="ghost"
              small
              onClick={() => onChange({ ...graph, edges: graph.edges.filter((item) => item !== edge) })}
            >
              Remove
            </Button>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-3 gap-2">
        <label className="grid gap-1 text-xs">
          From
          <select className="select" value={from} onChange={(event) => setFrom(event.target.value)}>
            {graph.nodes.map((node) => (
              <option key={node.id}>{node.id}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs">
          To
          <select className="select" value={to} onChange={(event) => setTo(event.target.value)}>
            {graph.nodes.map((node) => (
              <option key={node.id}>{node.id}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs">
          When
          <select className="select" value={when} onChange={(event) => setWhen(event.target.value as "success" | "failure")}>
            <option value="success">success</option>
            <option value="failure">failure</option>
          </select>
        </label>
      </div>
      <Button
        variant="ghost"
        small
        onClick={() => onChange({ ...graph, edges: [...graph.edges, { from, to, when }] })}
      >
        Add edge
      </Button>
    </fieldset>
  );
}

function SandboxResult({ value }: { value: unknown }) {
  const run = (value as { run?: { status?: string; output?: { label?: string; marketError?: string | null; stats?: unknown } } }).run;
  return (
    <section className="card p-4">
      <div className="flex items-center gap-2">
        <h3 className="font-display text-2xl">Sandbox result</h3>
        <SandboxBadge />
      </div>
      <p className="mt-2 text-sm">{run?.output?.label ?? "Sandbox simulation. No tokens moved and no Aevum points were credited."}</p>
      <p className="mt-1 text-sm text-muted">Status {run?.status ?? "unknown"}</p>
      {run?.output?.marketError ? <p className="mt-2 text-sm text-danger">{run.output.marketError}</p> : null}
      {run?.output?.stats ? <pre className="mt-3 overflow-x-auto text-xs">{JSON.stringify(run.output.stats, null, 2)}</pre> : null}
    </section>
  );
}

function OrderForm() {
  const [gross, setGross] = useState("2.00");
  const [fee, setFee] = useState("0.02");
  const [maxProviderCost, setMaxProviderCost] = useState("1.38");
  const [minMarginBps, setMinMarginBps] = useState("3000");
  const [ledger, setLedger] = useState<"aevum" | "sandbox">("aevum");
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const body = await api<{ order: { id: string }; note?: string }>("/api/v1/orders", {
        method: "POST",
        body: JSON.stringify({ gross, fee, maxProviderCost, minMarginBps: Number(minMarginBps), ledger }),
      });
      setResult(`${body.note ?? "Order created."} ${body.order.id}`);
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card grid gap-3 p-4">
      <div className="flex items-center gap-2">
        <h3 className="font-display text-2xl">Orders</h3>
        {ledger === "sandbox" ? <SandboxBadge /> : null}
      </div>
      <p className="text-sm text-muted">A sandbox order cannot be confirmed on Aevum. A real order uses the Aevum ledger and stays a quote until a verified fund transaction. The amounts below are form defaults, not live volume.</p>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Gross" hint="Decimal tUSD8.">
          <input className="input" value={gross} onChange={(event) => setGross(event.target.value)} />
        </Field>
        <Field label="Fee" hint="Decimal tUSD8.">
          <input className="input" value={fee} onChange={(event) => setFee(event.target.value)} />
        </Field>
        <Field label="Max provider cost" hint="Decimal tUSD8.">
          <input className="input" value={maxProviderCost} onChange={(event) => setMaxProviderCost(event.target.value)} />
        </Field>
        <Field label="Minimum margin bps">
          <input className="input" inputMode="numeric" value={minMarginBps} onChange={(event) => setMinMarginBps(event.target.value)} />
        </Field>
      </div>
      <fieldset className="flex gap-4 text-sm">
        <legend className="sr-only">Ledger</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="ledger" checked={ledger === "aevum"} onChange={() => setLedger("aevum")} /> Aevum order
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="ledger" checked={ledger === "sandbox"} onChange={() => setLedger("sandbox")} /> Sandbox order
        </label>
      </fieldset>
      {result ? <p className="text-sm">{result}</p> : null}
      {error ? <Alert>{error}</Alert> : null}
      <Button disabled={busy} onClick={() => void submit()}>
        {ledger === "sandbox" ? "Create sandbox order" : "Create order"}
      </Button>
    </section>
  );
}
