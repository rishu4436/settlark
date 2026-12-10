"use client";

import { useOnchainCancel } from "../publish";
import Link from "next/link";
import { useState, type FormEvent, type ReactNode } from "react";
import { useAccount, useChainId } from "wagmi";
import { claimAbi, erc20Abi, subscriptionAbi } from "@settlark/chain";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { asAddress, asBytes32 } from "@/lib/address";
import { api, errorText } from "@/lib/http";
import { formatWhen, shortAddress } from "@/lib/money";
import { useApiQuery, useAppConfig, useMe } from "@/lib/queries";
import type { InvoiceRow } from "@/lib/types";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { RegisterPayment } from "@/components/register-payment";
import { Alert, Button, CopyButton, EmptyState, ErrorState, Field, LoadingBlock, Money, PhaseRail, QueryState, type WalletPhase } from "@/components/ui";

function Gate({ children }: { children: ReactNode }) {
  const me = useMe();
  if (me.isLoading) return <LoadingBlock />;
  if (me.isError) return <ErrorState message={errorText(me.error)} onRetry={() => void me.refetch()} />;
  if (!me.data?.user) return <EmptyState title="Sign in required" body="This section reads your workspace." action={<Link href="/sign-in" className="btn btn-primary">Sign in</Link>} />;
  return <>{children}</>;
}

type Line = { description: string; quantity: string; unitPrice: string };

export function InvoicesSection() {
  const me = useMe();
  const query = useApiQuery<{ invoices: InvoiceRow[] }>(["invoices"], "/api/v1/invoices", Boolean(me.data?.user));
  const config = useAppConfig();
  const [lines, setLines] = useState<Line[]>([{ description: "", quantity: "1", unitPrice: "" }]);
  const [recipient, setRecipient] = useState("");
  const [memo, setMemo] = useState("");
  const [issued, setIssued] = useState<{ paymentId: string; paymentRef: string | null; termsHash: string; amount: string; recipient: string; checkout: string | null; publicPath: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function createInvoice(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/invoices", { method: "POST", body: JSON.stringify({ recipient, memo, lines }) });
      setLines([{ description: "", quantity: "1", unitPrice: "" }]);
      void query.refetch();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function act(path: string) {
    setBusy(true);
    setError(null);
    try {
      return await api<Record<string, unknown>>(path, { method: "POST" });
    } catch (reason) {
      setError(errorText(reason));
      return null;
    } finally {
      setBusy(false);
    }
  }

  return (
    <Gate>
      <div className="grid gap-6">
        <form className="card grid gap-3 p-4" onSubmit={(event) => void createInvoice(event)}>
          <h2 className="font-display text-3xl">New invoice</h2>
          <Field label="Recipient" hint="The wallet that must register and receive the payment.">
            <input className="input" value={recipient} onChange={(event) => setRecipient(event.target.value)} required spellCheck={false} />
          </Field>
          <Field label="Memo">
            <input className="input" value={memo} onChange={(event) => setMemo(event.target.value)} />
          </Field>
          {lines.map((line, index) => (
            <div key={index} className="grid gap-2 md:grid-cols-3">
              <Field label={`Line ${index + 1} description`}>
                <input className="input" value={line.description} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, description: event.target.value } : item))} required />
              </Field>
              <Field label="Quantity" hint="Whole number.">
                <input className="input" inputMode="numeric" value={line.quantity} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, quantity: event.target.value } : item))} required />
              </Field>
              <Field label="Unit price" hint="tUSD8 decimal, not base units.">
                <input className="input" inputMode="decimal" value={line.unitPrice} onChange={(event) => setLines((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, unitPrice: event.target.value } : item))} required />
              </Field>
            </div>
          ))}
          <Button variant="ghost" onClick={() => setLines((current) => [...current, { description: "", quantity: "1", unitPrice: "" }])}>Add line</Button>
          {error ? <Alert>{error}</Alert> : null}
          <Button type="submit" loading={busy} disabled={busy}>Create draft</Button>
        </form>
        <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.invoices.length === 0} empty={<EmptyState title="No invoices" body="Drafts you create will show the public link after the API returns a token." />}>
          <ul className="grid gap-3">
            {query.data?.invoices.map((invoice) => (
              <li key={invoice.id} className="card p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-2xl">{invoice.number}</h3>
                  <span className="text-sm">{invoice.status}</span>
                </div>
                <p className="mt-1 text-sm"><Money base={invoice.amount} /> · {shortAddress(invoice.recipient)}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link className="btn btn-ghost btn-small" href={`/invoice/${invoice.publicToken}`}>Public link</Link>
                  <CopyButton value={`/invoice/${invoice.publicToken}`} label="Copy path" />
                  {invoice.status === "draft" ? (
                    <Button small disabled={busy} onClick={() => void act(`/api/v1/invoices/${invoice.id}/issue`).then((body) => {
                      if (!body) return;
                      setIssued({
                        paymentId: String(body.paymentId),
                        paymentRef: typeof body.paymentRef === "string" ? body.paymentRef : null,
                        termsHash: String(body.termsHash),
                        amount: String(body.amount),
                        recipient: String(body.recipient),
                        checkout: (body.checkout as string | null) ?? config.data?.contracts.checkout ?? null,
                        publicPath: String(body.publicPath ?? ""),
                      });
                      void query.refetch();
                    })}>Issue</Button>
                  ) : null}
                  {(invoice.status === "issued" || invoice.status === "cancelling") && invoice.paymentId ? (
                    <OnchainCancelButton id={invoice.id} paymentId={invoice.paymentId} creator={invoice.recipient} onDone={() => void query.refetch()} />
                  ) : invoice.status === "draft" ? (
                    <Button variant="danger" small disabled={busy} onClick={() => void act(`/api/v1/invoices/${invoice.id}/cancel`).then(() => void query.refetch())}>Discard draft</Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </QueryState>
        {issued ? (
          <div className="grid gap-3">
            <p className="text-sm">Issued {issued.publicPath}. Payment id {issued.paymentId}.</p>
            <RegisterPayment
              paymentId={issued.paymentId}
              paymentRef={issued.paymentRef}
              termsHash={issued.termsHash}
              amount={issued.amount}
              recipient={issued.recipient}
              checkoutAddress={issued.checkout}
              onRegistered={() => {
                // The invoice stays a draft until SETTLARK reads the same terms back from chain.
                const token = issued.publicPath.split("/").pop();
                if (token) void fetch(`/api/v1/public/invoices/${token}/sync`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: "{}" }).then(() => query.refetch());
              }}
            />
          </div>
        ) : null}
      </div>
    </Gate>
  );
}

export function CheckoutSection() {
  const me = useMe();
  const config = useAppConfig();
  const subs = useApiQuery<{ subscriptions: SubscriptionRow[] }>(["subscriptions"], "/api/v1/subscriptions", Boolean(me.data?.user));
  const [amount, setAmount] = useState("");
  const [recipient, setRecipient] = useState("");
  const [successUrl, setSuccessUrl] = useState("");
  const [created, setCreated] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = await api<{ checkout: Record<string, unknown>; path: string }>("/api/v1/checkouts", {
        method: "POST",
        body: JSON.stringify({ amount, recipient, successUrl: successUrl || undefined }),
      });
      setCreated({ ...body.checkout, path: body.path });
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  const checkout = created;
  return (
    <Gate>
      <div className="grid gap-6">
        <form className="card grid gap-3 p-4" onSubmit={(event) => void create(event)}>
          <h2 className="font-display text-3xl">Checkout link</h2>
          <Field label="Amount" hint="tUSD8 decimal. This is the amount you are creating, not live volume.">
            <input className="input" value={amount} onChange={(event) => setAmount(event.target.value)} required />
          </Field>
          <Field label="Recipient">
            <input className="input" value={recipient} onChange={(event) => setRecipient(event.target.value)} required spellCheck={false} />
          </Field>
          <Field label="Success URL" hint="Optional. HTTPS, or localhost.">
            <input className="input" value={successUrl} onChange={(event) => setSuccessUrl(event.target.value)} />
          </Field>
          {error ? <Alert>{error}</Alert> : null}
          <Button type="submit" loading={busy} disabled={busy}>Create checkout</Button>
        </form>
        {checkout ? (
          <div className="grid gap-3">
            <p className="text-sm">Public path {String(checkout.path ?? "")}. Expires {formatWhen(checkout.expiresAt)}.</p>
            <RegisterPayment
              paymentId={String(checkout.paymentId)}
              paymentRef={typeof checkout.paymentRef === "string" ? checkout.paymentRef : null}
              termsHash={String(checkout.termsHash)}
              amount={String(checkout.amount)}
              recipient={String(checkout.recipient)}
              checkoutAddress={config.data?.contracts.checkout ?? null}
              defaultExpiry={typeof checkout.expiresAt === "string" ? checkout.expiresAt.slice(0, 16) : null}
            />
          </div>
        ) : null}
        <Subscriptions query={subs} />
      </div>
    </Gate>
  );
}

type SubscriptionRow = {
  subRef: string | null;
  id: string;
  payer: string;
  merchant: string;
  executor: string;
  amount: string;
  cap: string;
  periodSeconds: number;
  expiry: string;
  subKey: string;
  active: boolean;
};

function Subscriptions({ query }: { query: ReturnType<typeof useApiQuery<{ subscriptions: SubscriptionRow[] }>> }) {
  const config = useAppConfig();
  const { address, isConnected } = useAccount();
  const walletChain = useChainId();
  const contract = asAddress(config.data?.contracts.subscription);
  const [form, setForm] = useState({ payer: "", merchant: "", executor: "", amount: "", cap: "", periodSeconds: "86400", expiry: "" });
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<WalletPhase>("idle");
  const [busy, setBusy] = useState(false);
  const wrongChain = Boolean(isConnected && config.data && walletChain !== config.data.chainId);

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = await api<{ subscription: SubscriptionRow; execution: string }>("/api/v1/subscriptions", {
        method: "POST",
        body: JSON.stringify({ ...form, periodSeconds: Number(form.periodSeconds) }),
      });
      setNote(`Recorded. Worker execution is ${body.execution}. Application state is not an on-chain open.`);
      void query.refetch();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function chainCall(row: SubscriptionRow, name: "open" | "cancel") {
    if (!contract) return;
    // open() takes the payer-scoped reference; cancel() takes the derived subscription id.
    const subId = asBytes32(name === "open" ? row.subRef : row.subKey);
    if (!subId) {
      setError("Subscription key is not a bytes32 value.");
      return;
    }
    setError(null);
    try {
      setPhase("awaiting_signature");
      const hash = await writeContract(wagmiConfig, {
        address: contract,
        abi: subscriptionAbi,
        functionName: name,
        args: name === "cancel"
          ? [subId]
          : [subId, asAddress(row.merchant)!, asAddress(row.executor)!, BigInt(row.amount), BigInt(row.periodSeconds), BigInt(row.cap), BigInt(Math.floor(new Date(row.expiry).getTime() / 1000))],
        chainId: knownChainId(config.data?.chainId),
      });
      setPhase("submitted");
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash });
      setPhase("idle");
      setNote(receipt.status === "success" ? "Chain receipt succeeded. SETTLARK has not verified this subscription as a payment." : "The receipt was not successful.");
    } catch (reason) {
      setPhase("failed");
      setError(errorText(reason));
    }
  }

  return (
    <section className="grid gap-4">
      <h2 className="font-display text-3xl">Subscriptions</h2>
      <form className="card grid gap-3 p-4" onSubmit={(event) => void create(event)}>
        {(["payer", "merchant", "executor", "amount", "cap", "periodSeconds", "expiry"] as const).map((key) => (
          <Field key={key} label={key === "expiry" ? "Expiry" : key} hint={key === "amount" || key === "cap" ? "tUSD8 decimal." : key === "periodSeconds" ? "Contract minimum is 60 seconds." : undefined}>
            <input className="input" type={key === "expiry" ? "datetime-local" : "text"} required value={form[key]} onChange={(event) => setForm((current) => ({ ...current, [key]: event.target.value }))} />
          </Field>
        ))}
        <Button type="submit" loading={busy} disabled={busy}>Record subscription</Button>
      </form>
      <PhaseRail phase={!isConnected ? "disconnected" : wrongChain ? "wrong_chain" : phase} />
      {!contract ? <p className="text-sm text-danger">Contract not deployed</p> : null}
      {note ? <p className="text-sm">{note}</p> : null}
      {error ? <Alert>{error}</Alert> : null}
      <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.subscriptions.length === 0} empty={<EmptyState title="No subscriptions" body="A recorded subscription is not an on-chain pull until the payer opens it." />}>
        <ul className="grid gap-3">
          {query.data?.subscriptions.map((row) => (
            <li key={row.id} className="card p-4 text-sm">
              <p><Money base={row.amount} /> each period · cap <Money base={row.cap} /> · {row.active ? "active in the app" : "cancelled in the app"}</p>
              <p className="mt-1 text-muted">Payer {shortAddress(row.payer)}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button small disabled={!contract || !row.active || address?.toLowerCase() !== row.payer.toLowerCase()} onClick={() => void chainCall(row, "open")}>Open on-chain</Button>
                <Button variant="ghost" small disabled={busy} onClick={() => void api(`/api/v1/subscriptions/${row.id}/cancel`, { method: "POST" }).then((body) => setNote(JSON.stringify(body))).catch((reason) => setError(errorText(reason))).finally(() => void query.refetch())}>Cancel in app</Button>
                <Button variant="ghost" small disabled={!contract || address?.toLowerCase() !== row.payer.toLowerCase()} onClick={() => void chainCall(row, "cancel")}>Cancel on-chain</Button>
              </div>
            </li>
          ))}
        </ul>
      </QueryState>
    </section>
  );
}

export function StoreSection() {
  const me = useMe();
  const query = useApiQuery<{ products: { id: string; name: string; description: string; price: string; kind: string; slug: string; active: boolean }[] }>(["store"], "/api/v1/store", Boolean(me.data?.user));
  const [form, setForm] = useState({ name: "", description: "", price: "", kind: "fixed", slug: "", recipient: "" });
  const [error, setError] = useState<string | null>(null);
  const [path, setPath] = useState<string | null>(null);
  return (
    <Gate>
      <form className="card grid gap-3 p-4" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        void api<{ path: string; payPath?: string | null }>("/api/v1/store", { method: "POST", body: JSON.stringify(form) })
          .then((body) => {
            setPath(body.payPath ? `${body.path} · pay ${body.payPath}` : body.path);
            void query.refetch();
          })
          .catch((reason) => setError(errorText(reason)));
      }}>
        <h2 className="font-display text-3xl">Product</h2>
        <Field label="Name"><input className="input" required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
        <Field label="Description"><input className="input" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
        <Field label="Price" hint="tUSD8 decimal. The price you type is the product price, not live volume."><input className="input" required value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} /></Field>
        <Field label="Kind">
          <select className="select" value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}>
            <option value="fixed">fixed</option>
            <option value="workflow">workflow</option>
          </select>
        </Field>
        <Field label="Public slug"><input className="input" required value={form.slug} onChange={(event) => setForm({ ...form, slug: event.target.value })} /></Field>
        <Field label="Payout wallet" hint="Optional. When set, the storefront gets a real pay link."><input className="input" value={form.recipient} onChange={(event) => setForm({ ...form, recipient: event.target.value })} spellCheck={false} /></Field>
        {path ? <p className="text-sm">Public path {path}</p> : null}
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit">Save product</Button>
      </form>
      <div className="mt-4">
        <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.products.length === 0} empty={<EmptyState title="No products" body="A storefront listing is not a payable checkout." />}>
          <ul className="grid gap-2">
            {query.data?.products.map((product) => (
              <li key={product.id} className="card flex items-center justify-between gap-3 p-4 text-sm">
                <span>{product.name} · <Money base={product.price} /></span>
                <Link className="text-teal" href={`/s/${product.slug}`}>/{product.slug}</Link>
              </li>
            ))}
          </ul>
        </QueryState>
      </div>
    </Gate>
  );
}

export function ClaimsSection() {
  const me = useMe();
  const config = useAppConfig();
  const query = useApiQuery<{ claims: { id: string; recipient: string; amount: string; status: string; expiry: string }[] }>(["claims"], "/api/v1/claims", Boolean(me.data?.user));
  const { address: funder } = useAccount();
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [secret, setSecret] = useState<{ path: string; secret: string; explanation: string; claimKey: string; claimRef: string; secretHash: string; recipient: string; amount: string; expiry: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const contract = asAddress(config.data?.contracts.claim);
  return (
    <Gate>
      <form className="card grid gap-3 p-4" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        if (!funder) {
          setError("Connect the wallet that will fund this claim. The claim id is bound to it.");
          return;
        }
        void api<{ fragmentPath: string; secret: string; explanation: string; claimKey: string; claimRef: string; secretHash: string; recipient: string; amount: string; expiry: string }>("/api/v1/claims", { method: "POST", body: JSON.stringify({ recipient, amount, funder }) })
          .then((body) => {
            setSecret({ path: body.fragmentPath, secret: body.secret, explanation: body.explanation, claimKey: body.claimKey, claimRef: body.claimRef, secretHash: body.secretHash, recipient: body.recipient, amount: body.amount, expiry: body.expiry });
            void query.refetch();
          })
          .catch((reason) => setError(errorText(reason)));
      }}>
        <h2 className="font-display text-3xl">Recipient-bound claim</h2>
        <p className="text-sm text-muted">Bearer claims are unavailable. The secret is shown once and belongs in the URL fragment, not in a server log.</p>
        <Field label="Recipient"><input className="input" required value={recipient} onChange={(event) => setRecipient(event.target.value)} spellCheck={false} /></Field>
        <Field label="Amount" hint="tUSD8 decimal. This is the claim you are creating, not live volume."><input className="input" required value={amount} onChange={(event) => setAmount(event.target.value)} /></Field>
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit">Create claim record</Button>
      </form>
      {secret ? (
        <section className="card mt-4 grid gap-2 p-4">
          <p className="text-sm">{secret.explanation}</p>
          <p className="break-all text-sm">Path {secret.path}</p>
          <p className="break-all text-sm">Secret {secret.secret}</p>
          <CopyButton value={secret.path} label="Copy path" />
        </section>
      ) : null}
      <div className="mt-4">
        {!contract ? <p className="mb-3 text-sm text-danger">Contract not deployed</p> : <p className="mb-3 text-sm text-muted">Funding pulls the exact tUSD8 amount into the claim escrow after you approve it.</p>}
        <Button loading={busy} disabled={!contract || !secret || busy} onClick={() => {
          const token = asAddress(config.data?.token.address);
          const chainId = knownChainId(config.data?.chainId);
          const claimKey = asBytes32(secret?.claimRef);
          const secretHash = asBytes32(secret?.secretHash);
          const recipient = asAddress(secret?.recipient);
          if (!contract || !token || !chainId || !secret || !claimKey || !secretHash || !recipient) return;
          setBusy(true);
          setError(null);
          const amount = BigInt(secret.amount);
          const expiry = BigInt(Math.floor(new Date(secret.expiry).getTime() / 1000));
          void writeContract(wagmiConfig, { address: token, abi: erc20Abi, functionName: "approve", args: [contract, amount], chainId })
            .then((hash) => waitForTransactionReceipt(wagmiConfig, { hash }))
            .then(() => writeContract(wagmiConfig, { address: contract, abi: claimAbi, functionName: "create", args: [claimKey, recipient, amount, expiry, secretHash], chainId }))
            .then((hash) => setSecret((current) => current ? { ...current, explanation: `Fund submitted ${hash}. ${current.explanation}` } : current))
            .catch((reason) => setError(errorText(reason)))
            .finally(() => setBusy(false));
        }}>Fund claim</Button>
      </div>
      <div className="mt-4">
        <QueryState loading={query.isLoading} error={query.error} onRetry={() => void query.refetch()} isEmpty={Boolean(query.data) && query.data?.claims.length === 0} empty={<EmptyState title="No claims" body="Created claims list the recipient and amount. The secret is not stored in the list." />}>
          <ul className="grid gap-2">
            {query.data?.claims.map((claim) => (
              <li key={claim.id} className="card p-4 text-sm">
                <p>{shortAddress(claim.recipient)} · <Money base={claim.amount} /></p>
                <p className="text-muted">{claim.status} · expires {formatWhen(claim.expiry)}</p>
              </li>
            ))}
          </ul>
        </QueryState>
      </div>
    </Gate>
  );
}

/** Published invoices are cancelled by the merchant wallet on chain (Checkout.cancel), never only in the database. */
function OnchainCancelButton({ id, paymentId, creator, onDone }: { id: string; paymentId: string; creator: string; onDone: () => void }) {
  const canceller = useOnchainCancel();
  const busy = canceller.phase === "signing" || canceller.phase === "mining" || canceller.phase === "confirming";
  return (
    <span className="grid gap-1">
      <Button variant="danger" small disabled={busy} loading={busy} onClick={() => void canceller.cancel({ id, paymentId, creator }).then(onDone)}>
        Cancel on chain
      </Button>
      {canceller.error ? <Alert>{canceller.error}</Alert> : null}
    </span>
  );
}
