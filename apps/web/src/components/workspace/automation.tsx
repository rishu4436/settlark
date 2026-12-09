"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useAccount } from "wagmi";
import { escrowAbi } from "@settlark/chain";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { asAddress, asBytes32 } from "@/lib/address";
import { api, errorText } from "@/lib/http";
import { formatWhen, shortAddress } from "@/lib/money";
import { useApiQuery, useAppConfig, useMe } from "@/lib/queries";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { Alert, Button, EmptyState, ErrorState, Field, LoadingBlock, Money, PhaseRail, QueryState, type WalletPhase } from "@/components/ui";

export function AgentsSection() {
  const me = useMe();
  const config = useAppConfig();
  const { address, isConnected } = useAccount();
  const query = useApiQuery<{ grants: Grant[]; note?: string }>(["grants"], "/api/v1/agent/grants", Boolean(me.data?.user));
  const [form, setForm] = useState({ agentAddress: "", maxPerAction: "", aggregateCap: "", expiry: "" });
  const [orderId, setOrderId] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<WalletPhase>("idle");
  const escrow = asAddress(config.data?.contracts.escrow);
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <EmptyState title="Sign in required" body="Agent grants belong to an organization." action={<Link href="/sign-in" className="btn btn-primary">Sign in</Link>} />;

  async function create(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const body = await api<{ explanation: string; chainEnforced: boolean }>("/api/v1/agent/grants", { method: "POST", body: JSON.stringify(form) });
      setNote(`${body.explanation} Chain enforced: ${body.chainEnforced ? "yes" : "no"}.`);
      void query.refetch();
    } catch (reason) {
      setError(errorText(reason));
    }
  }

  async function revokeApp(id: string) {
    setError(null);
    try {
      const body = await api<{ explanation: string; chainRevoked: boolean }>(`/api/v1/agent/grants/${id}/revoke`, { method: "POST" });
      setNote(`${body.explanation} Chain revoked: ${body.chainRevoked ? "yes" : "no"}.`);
      void query.refetch();
    } catch (reason) {
      setError(errorText(reason));
    }
  }

  async function revokeChain() {
    if (!escrow) return;
    const id = asBytes32(orderId);
    if (!id) {
      setError("Order id must be a bytes32 value you already have. This form does not invent one.");
      return;
    }
    try {
      setPhase("awaiting_signature");
      const hash = await writeContract(wagmiConfig, {
        address: escrow,
        abi: escrowAbi,
        functionName: "revokeAgent",
        args: [id],
        chainId: knownChainId(config.data?.chainId),
      });
      setPhase("submitted");
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash });
      setPhase(receipt.status === "success" ? "idle" : "failed");
      setNote(receipt.status === "success" ? `Revoke submitted as ${hash}. SETTLARK has not marked a payment confirmed.` : "The receipt was not successful.");
    } catch (reason) {
      setPhase("failed");
      setError(errorText(reason));
    }
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted">{query.data?.note}</p>
      <form className="card grid gap-3 p-4" onSubmit={(event) => void create(event)}>
        <Field label="Agent address"><input className="input" required value={form.agentAddress} onChange={(event) => setForm({ ...form, agentAddress: event.target.value })} spellCheck={false} /></Field>
        <Field label="Max per action" hint="tUSD8 decimal."><input className="input" required value={form.maxPerAction} onChange={(event) => setForm({ ...form, maxPerAction: event.target.value })} /></Field>
        <Field label="Aggregate cap" hint="tUSD8 decimal."><input className="input" required value={form.aggregateCap} onChange={(event) => setForm({ ...form, aggregateCap: event.target.value })} /></Field>
        <Field label="Expiry"><input className="input" type="datetime-local" required value={form.expiry} onChange={(event) => setForm({ ...form, expiry: event.target.value })} /></Field>
        <Button type="submit">Record grant</Button>
      </form>
      {note ? <p className="text-sm">{note}</p> : null}
      {error ? <Alert>{error}</Alert> : null}
      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.grants.length === 0} empty={<EmptyState title="No grants" body="A recorded grant does not bind the escrow until a fund transaction does." />}>
        <ul className="grid gap-3">
          {query.data?.grants.map((grant) => (
            <li key={grant.id} className="card p-4 text-sm">
              <p>{shortAddress(grant.agentAddress)} · {grant.revokedAt ? `paused ${formatWhen(grant.revokedAt)}` : "scheduling allowed"}</p>
              <p className="text-muted">Per action <Money base={grant.maxPerAction} /> · cap <Money base={grant.aggregateCap} /> · spent <Money base={grant.spent} /></p>
              <Button className="mt-3" variant="danger" small disabled={Boolean(grant.revokedAt)} onClick={() => void revokeApp(grant.id)}>Pause in the app</Button>
            </li>
          ))}
        </ul>
      </QueryState>
      <section className="rounded-2xl border border-line p-4">
        <h3 className="font-display text-2xl">On-chain revoke</h3>
        <PhaseRail phase={!isConnected ? "disconnected" : phase} detail={address ? undefined : "Disconnected"} />
        {!escrow ? <p className="mt-2 text-sm text-danger">Contract not deployed</p> : null}
        <Field label="Order id" hint="bytes32 from a funded order. Leave this blank if you do not have one.">
          <input className="input" value={orderId} onChange={(event) => setOrderId(event.target.value)} spellCheck={false} />
        </Field>
        <Button className="mt-3" disabled={!escrow || !isConnected} onClick={() => void revokeChain()}>Revoke agent on escrow</Button>
      </section>
    </div>
  );
}

type Grant = {
  id: string;
  agentAddress: string;
  maxPerAction: string;
  aggregateCap: string;
  spent: string;
  expiry: string;
  revokedAt: string | null;
};

export function RouterSection() {
  const me = useMe();
  const query = useApiQuery<{ providers: Provider[] }>(["providers"], "/api/v1/providers", Boolean(me.data?.user));
  const [form, setForm] = useState({ name: "", serviceType: "", payoutAddress: "", endpoint: "", outputSchema: "", price: "" });
  const [orderId, setOrderId] = useState("");
  const [plan, setPlan] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <EmptyState title="Sign in required" body="Providers are workspace records." action={<Link href="/sign-in" className="btn btn-primary">Sign in</Link>} />;
  return (
    <div className="grid gap-4">
      <form className="card grid gap-3 p-4" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        void api("/api/v1/providers", {
          method: "POST",
          body: JSON.stringify({ ...form, endpoint: form.endpoint || undefined }),
        }).then(() => void query.refetch()).catch((reason) => setError(errorText(reason)));
      }}>
        <h2 className="font-display text-3xl">Provider</h2>
        <p className="text-sm text-muted">Merchant-approved recipient. This is not an ERC-8004 trust claim. Price is a tUSD8 decimal you set, not live volume.</p>
        {(["name", "serviceType", "payoutAddress", "endpoint", "outputSchema", "price"] as const).map((key) => (
          <Field key={key} label={key} hint={key === "endpoint" ? "Optional public HTTPS URL." : undefined}>
            <input className="input" required={key !== "endpoint"} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
          </Field>
        ))}
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit">Register provider</Button>
      </form>
      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.providers.length === 0} empty={<EmptyState title="No providers" body="Planning stays blocked until one approved provider exists." />}>
        <ul className="grid gap-2 text-sm">
          {query.data?.providers.map((provider) => (
            <li key={provider.id} className="card p-4">
              {provider.name} · {provider.serviceType} · <Money base={provider.price} /> · {shortAddress(provider.payoutAddress)}
            </li>
          ))}
        </ul>
      </QueryState>
      <section className="card grid gap-3 p-4">
        <h2 className="font-display text-2xl">Plan an order</h2>
        <Field label="Order id">
          <input className="input" value={orderId} onChange={(event) => setOrderId(event.target.value)} />
        </Field>
        <Button variant="ghost" disabled={!orderId} onClick={() => void api<Record<string, unknown>>(`/api/v1/orders/${orderId}/plan`, { method: "POST" }).then(setPlan).catch((reason) => setError(errorText(reason)))}>Plan</Button>
        {plan ? (
          <div className="text-sm">
            <p>{String(plan.blockedReason ?? plan.capsHashNote ?? "")}</p>
            <pre className="mt-2 overflow-x-auto text-xs">{JSON.stringify({ providers: plan.providers, sampleCapsHash: plan.sampleCapsHash }, null, 2)}</pre>
          </div>
        ) : null}
      </section>
    </div>
  );
}

type Provider = { id: string; name: string; serviceType: string; payoutAddress: string; price: string };

export function IntelligenceSection() {
  const me = useMe();
  const query = useApiQuery<{ asOf: string; ledger: string; revenue: string; invoiceCount: number; paidCount: number; note: string }>(["intelligence"], "/api/v1/intelligence", Boolean(me.data?.user));
  if (me.isLoading) return <LoadingBlock />;
  if (!me.data?.user) return <EmptyState title="Sign in required" body="Intelligence is this workspace's own invoice record." action={<Link href="/sign-in" className="btn btn-primary">Sign in</Link>} />;
  return (
    <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()}>
      {query.data ? (
        <section className="card p-4">
          <h2 className="font-display text-3xl">Workspace records</h2>
          <p className="mt-2 text-sm text-muted">{query.data.note}</p>
          <dl className="mt-4 grid gap-2 text-sm">
            <div className="flex justify-between"><dt>As of</dt><dd>{formatWhen(query.data.asOf)}</dd></div>
            <div className="flex justify-between"><dt>Ledger</dt><dd>{query.data.ledger}</dd></div>
            <div className="flex justify-between"><dt>Paid invoice total</dt><dd><Money base={query.data.revenue} /></dd></div>
            <div className="flex justify-between"><dt>Invoices</dt><dd className="num">{query.data.invoiceCount}</dd></div>
            <div className="flex justify-between"><dt>Paid</dt><dd className="num">{query.data.paidCount}</dd></div>
          </dl>
        </section>
      ) : null}
    </QueryState>
  );
}
