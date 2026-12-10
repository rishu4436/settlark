"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowUpRight, LogOut, Plus, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { erc20Abi, type Address } from "viem";
import { useAccount, useBalance, useDisconnect, useReadContract, useSignMessage } from "wagmi";
import { PageHead } from "./app-shell";
import { Identicon, StatusChip, WhoTag } from "./identity";
import { InvoiceRows, ListSkeleton, day } from "./invoice-list";
import { InvoiceSlip } from "./invoice-slip";
import { Receipt } from "./receipt";
import { RecipientInput, isResolvedWallet } from "./recipient-input";
import { ShareRow } from "./share-panel";
import { PublishButton, WalletFix, useOnchainCancel, useOnchainInvoice } from "./publish";
import { Alert, EmptyState, ErrorState } from "./ui";
import { api, errorText } from "@/lib/http";
import { formatTokenAmount } from "@/lib/money";
import { useAppConfig } from "@/lib/queries";
import { knownChainId } from "@/lib/wagmi";
import { Loader } from "./settlark-mark";
import {
  formatNative,
  shortAddr,
  useActivity,
  useContacts,
  useDebounced,
  useInvoices,
  useProfile,
  useResolve,
  whoLabel,
  type ActivityItem,
  type WalletInvoice,
} from "@/lib/wallet-api";

function sum(invoices: WalletInvoice[] | undefined, pick: (i: WalletInvoice) => boolean) {
  return (invoices ?? []).filter(pick).reduce((total, i) => total + BigInt(i.amount), 0n);
}

/* ------------------------------------------------------------------------------------------------ Home */

export function HomePage() {
  const profile = useProfile();
  const config = useAppConfig();
  const sent = useInvoices("sent");
  const received = useInvoices("received");
  const activity = useActivity();
  const address = profile.data?.address as Address | undefined;
  const chainId = knownChainId(config.data?.chainId);
  const token = config.data?.token.address as Address | undefined;
  const balance = useReadContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: address ? [address] : undefined, chainId, query: { enabled: Boolean(address && token && chainId) } });
  const native = useBalance({ address, chainId, query: { enabled: Boolean(address && chainId) } });
  const owed = sum(sent.data?.invoices, (i) => i.displayStatus === "sent" || i.displayStatus === "overdue");
  const owe = sum(received.data?.invoices, (i) => i.displayStatus === "sent" || i.displayStatus === "overdue");
  const month = new Date().toISOString().slice(0, 7);
  const inThisMonth = sum(sent.data?.invoices, (i) => i.displayStatus === "paid" && (i.paidAt ?? "").startsWith(month));
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return (
    <>
      <PageHead
        title={`${greet}${profile.data?.handle ? `, @${profile.data.handle}` : ""}`}
        sub="Everything moving through your wallet, on one desk."
        actions={
          <>
            <Link href="/app/invoices/new" className="btn btn-primary"><Plus aria-hidden className="h-4 w-4" /> New invoice</Link>
          </>
        }
      />
      {profile.data && !profile.data.handle ? (
        <Link href="/app/settings#username" className="card mb-5 flex items-center gap-3 border-dashed p-4 text-ink no-underline">
          <Identicon address={profile.data.address} size={40} />
          <span>
            <span className="block font-semibold">Claim your @name</span>
            <span className="block text-sm text-muted">People can bill and pay you by name instead of a 42-character address.</span>
          </span>
        </Link>
      ) : null}
      <div className="grid gap-4 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <section className="relative overflow-hidden rounded-[1.25rem] bg-ink p-5 text-bg" aria-label="Wallet balance">
          <p className="text-xs uppercase tracking-[0.2em] opacity-70">Wallet · Aevum testnet</p>
          <p className="num mt-3 text-5xl" data-testid="balance">
            {balance.data !== undefined ? formatTokenAmount(balance.data as bigint) : balance.isLoading ? "…" : "—"} <span className="text-xl">tUSD8</span>
          </p>
          <p className="mt-2 text-sm opacity-80">{native.data ? `${formatNative(native.data.value.toString())} tQDAY for network fees` : "Reading network fee balance…"}</p>
          <p className="mt-5 font-mono text-xs opacity-70" title={address}>{address ?? ""}</p>
        </section>
        <section className="grid gap-3 sm:grid-cols-3 md:grid-cols-1" aria-label="Totals">
          <Stat label="Owed to you" value={owed} loading={sent.isLoading} />
          <Stat label="You owe" value={owe} loading={received.isLoading} />
          <Stat label="Paid to you this month" value={inThisMonth} loading={sent.isLoading} />
        </section>
      </div>
      <section className="mt-8" aria-labelledby="recent-h">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="recent-h" className="font-display text-2xl">Recent</h2>
          <Link href="/app/activity" className="text-sm text-teal">All activity</Link>
        </div>
        {activity.isLoading ? <ListSkeleton rows={3} /> : activity.isError ? <ErrorState message={errorText(activity.error)} onRetry={() => void activity.refetch()} /> : (activity.data?.items.length ?? 0) === 0 ? (
          <EmptyState title="A clean desk" body="Send your first invoice to an @username or address. When someone bills you, it lands here too." action={<Link href="/app/invoices/new" className="btn btn-primary">Create an invoice</Link>} />
        ) : (
          <ActivityList items={activity.data!.items.slice(0, 5)} onOpen={() => undefined} linkMode />
        )}
      </section>
    </>
  );
}

function Stat({ label, value, loading }: { label: string; value: bigint; loading: boolean }) {
  return (
    <div className="card p-4">
      <p className="text-xs uppercase tracking-[0.14em] text-muted">{label}</p>
      {loading ? <div className="mt-2"><Loader size={28} label={`Loading ${label}`} /></div> : <p className="num mt-1 text-2xl">{formatTokenAmount(value)} <span className="text-sm text-muted">tUSD8</span></p>}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ Invoices */

export function InvoicesPage() {
  const params = useSearchParams();
  const router = useRouter();
  const tab = params?.get("tab") === "received" ? "received" : "sent";
  const sent = useInvoices("sent");
  const received = useInvoices("received");
  const query = tab === "sent" ? sent : received;
  const [filter, setFilter] = useState<"all" | "sent" | "paid" | "overdue">("all");
  const rows = (query.data?.invoices ?? []).filter((i) => (tab === "sent" ? i.to !== null : true)).filter((i) => filter === "all" || i.displayStatus === filter);
  const counts = { sent: sent.data?.invoices.filter((i) => i.to !== null).length, received: received.data?.invoices.length };
  return (
    <>
      <PageHead title="Invoices" sub="Bills you sent and bills sent to your wallet." actions={<Link href="/app/invoices/new" className="btn btn-primary"><Plus aria-hidden className="h-4 w-4" /> New invoice</Link>} />
      <div role="tablist" aria-label="Invoice direction" className="mb-4 inline-flex gap-1 rounded-xl bg-raised p-1">
        {(["sent", "received"] as const).map((t) => (
          <button key={t} role="tab" type="button" aria-selected={tab === t} className={`rounded-lg px-4 py-2 text-sm font-medium ${tab === t ? "bg-card text-ink shadow-sm" : "text-muted"}`} onClick={() => router.replace(`/app/invoices?tab=${t}`)}>
            {t === "sent" ? "Sent" : "Received"} {counts[t] !== undefined ? <span className="ml-1 text-xs text-muted">{counts[t]}</span> : null}
          </button>
        ))}
      </div>
      <div className="mb-4 flex flex-wrap gap-2" aria-label="Filter by status">
        {(["all", "sent", "paid", "overdue"] as const).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} className={`btn btn-small ${filter === f ? "btn-primary" : "btn-ghost"}`} onClick={() => setFilter(f)}>
            {f === "all" ? "All" : f[0]!.toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {query.isLoading ? <ListSkeleton /> : query.isError ? <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} /> : rows.length === 0 ? (
          tab === "sent" ? (
            <EmptyState title={filter === "all" ? "Nothing sent yet" : `No ${filter} invoices`} body="Bill anyone by @username or wallet address. They get it in their Received tab and a link they can pay from." action={<Link href="/app/invoices/new" className="btn btn-primary">Create an invoice</Link>} />
          ) : (
            <EmptyState title={filter === "all" ? "Nothing to pay" : `No ${filter} invoices`} body="When someone bills your wallet or your @name, it shows up here." />
          )
        ) : (
          <InvoiceRows invoices={rows} box={tab} />
        )}
      </div>
    </>
  );
}

type DetailBody = { invoice: WalletInvoice; lines: { description: string; quantity: string; unitPrice: string }[]; me: string; viewer: "merchant" | "payer" | "billed"; reward?: { mission: string; points: string; status: string } | null };

export function InvoiceDetail({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<DetailBody | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const onchain = useOnchainInvoice(data?.invoice.paymentId);
  const canceller = useOnchainCancel();
  const load = useMemo(() => () => api<DetailBody>(`/api/v1/invoices/detail/${id}`).then(setData).catch((e) => setLoadError(errorText(e))), [id]);
  useEffect(() => {
    void load();
  }, [load]);
  // Chain and record disagree (e.g. paid or cancelled while this page was open, or a publish that landed after the
  // tab closed): ask SETTLARK to reconcile, then reload.
  const inv0 = data?.invoice;
  const drift = Boolean(
    inv0 &&
      ((onchain.paid && inv0.status !== "paid") ||
        (onchain.cancelled && inv0.status !== "cancelled") ||
        (onchain.registered && (inv0.status === "draft" || inv0.status === "publishing"))),
  );
  useEffect(() => {
    if (!drift || !inv0) return;
    const t = window.setTimeout(() => {
      void api(`/api/v1/invoices/${inv0.id}/sync`, { method: "POST", body: "{}" })
        .then(() => load())
        .catch(() => null);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [drift, inv0, load]);
  if (loadError) return <ErrorState message={loadError} onRetry={() => { setLoadError(null); void load(); }} />;
  if (!data) return <ListSkeleton rows={5} />;
  const inv = data.invoice;
  const isMerchant = data.viewer === "merchant";
  const subtotal = BigInt(inv.subtotal);
  const discount = BigInt(inv.discount);
  const taxBps = BigInt(inv.taxBps);
  const url = typeof window === "undefined" ? inv.publicPath : `${window.location.origin}${inv.publicPath}`;

  async function discardDraft() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/invoices/void/${id}`, { method: "POST", body: "{}" });
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function cancelOnchain() {
    setError(null);
    const ok = await canceller.cancel({ id: inv.id, paymentId: inv.paymentId, creator: inv.from.address });
    void queryClient.invalidateQueries({ queryKey: ["invoices"] });
    void queryClient.invalidateQueries({ queryKey: ["activity"] });
    await load();
    return ok;
  }

  async function resync() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/invoices/${inv.id}/sync`, { method: "POST", body: "{}" });
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const cancelBusy = canceller.phase === "signing" || canceller.phase === "mining" || canceller.phase === "confirming";
  return (
    <>
      <PageHead title={inv.number} sub={inv.to ? `To ${whoLabel(inv.to)}${inv.restrictedTo ? " · only their wallet can pay" : ""}` : "Pay link · anyone can pay"} actions={<StatusChip status={inv.displayStatus} />} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="grid gap-4">
          {inv.displayStatus === "paid" ? (
            <Receipt
              perspective={isMerchant ? "sender" : "payer"}
              viewerAddress={data.me}
              amountDisplay={inv.amountDisplay}
              txHash={inv.txHash}
              paymentId={inv.paymentId}
              number={inv.number}
              paidAt={inv.paidAt}
              from={inv.from}
              to={inv.to}
              paidBy={inv.paidBy}
              reward={isMerchant ? data.reward ?? null : null}
            />
          ) : null}
          <InvoiceSlip
            model={{
              number: inv.number,
              status: inv.displayStatus,
              from: inv.from,
              to: inv.to,
              senderName: inv.senderName,
              lines: data.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: BigInt(l.unitPrice) })),
              subtotal,
              discount,
              taxBps,
              tax: BigInt(inv.amount) - (subtotal - discount),
              total: BigInt(inv.amount),
              note: inv.memo,
              dueAt: inv.dueAt,
              issuedAt: inv.issuedAt,
            }}
          />
        </div>
        <aside className="grid content-start gap-4">
          {inv.status !== "draft" ? (
            <section className="card grid gap-3 p-4">
              <h2 className="font-display text-xl">Share</h2>
              <p className="break-all font-mono text-xs text-muted">{url}</p>
              <p className="text-xs text-muted">{inv.detailsPublic ? "Anyone with this link sees the items and note." : "The link shows only the amount and sender. Items and notes need the billed wallet to sign in."}</p>
              <ShareRow url={url} text={`Invoice ${inv.number} for ${inv.amountDisplay} tUSD8 on SETTLARK.`} />
              <Link href={inv.publicPath} className="btn btn-ghost btn-small">Open payer view</Link>
            </section>
          ) : null}
          {isMerchant && (inv.status === "draft" || inv.status === "publishing") ? (
            <section className="card grid gap-2 border-amber p-4">
              <h2 className="font-display text-xl">{inv.status === "publishing" ? "Sending…" : "Not sent yet"}</h2>
              <p className="text-sm text-muted">
                {inv.status === "publishing"
                  ? "Your wallet submitted the terms. SETTLARK marks it sent once it reads them back from Aevum."
                  : "Saved privately. The payer can’t see or pay it until your wallet publishes the terms on Aevum."}
              </p>
              {inv.lastSyncError ? <Alert>{inv.lastSyncError}</Alert> : null}
              {inv.status === "draft" ? (
                <>
                  <PublishButton item={{ ...inv, creator: inv.from.address }} label="Send now" onDone={() => void load()} />
                  <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void discardDraft()}>Discard draft</button>
                </>
              ) : (
                <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void resync()}>Check again</button>
              )}
            </section>
          ) : null}
          {(inv.status === "issued" || inv.status === "cancelling") && inv.displayStatus !== "paid" ? (
            <section className="card grid gap-2 p-4">
              <h2 className="flex items-center gap-2 font-display text-xl"><Loader size={26} state="receiving" label="Waiting for payment" />Status</h2>
              <p className="text-sm text-muted">
                {inv.status === "cancelling"
                  ? "Cancellation submitted. Until it is final on chain (5 blocks) the invoice can still be paid."
                  : inv.pendingPayTxHash
                    ? "A payment was submitted. Marked paid once it is final on chain (5 blocks)."
                    : "Waiting for payment. Marked paid automatically once the payment is final on chain (5 blocks)."}
              </p>
              {inv.lastSyncError ? <Alert>{inv.lastSyncError}</Alert> : null}
              {isMerchant && inv.status === "issued" ? (
                <>
                  <WalletFix expected={inv.from.address} />
                  <button type="button" className="btn btn-danger btn-small" disabled={busy || cancelBusy} onClick={() => void cancelOnchain()} data-testid="cancel-onchain">
                    {cancelBusy ? <Loader size={18} label="Cancelling" /> : null}
                    {canceller.phase === "signing" ? "Confirm in your wallet…" : canceller.phase === "mining" ? "Cancelling on chain…" : canceller.phase === "confirming" ? "Waiting for confirmations…" : "Cancel invoice"}
                  </button>
                  <p className="text-xs text-muted">Cancelling is an on-chain transaction from your wallet (a small tQDAY fee). After it, the contract refuses any payment.</p>
                </>
              ) : (
                <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void resync()}>Check again</button>
              )}
              {canceller.hash ? <a className="break-all font-mono text-xs text-teal underline" href={`https://explorer-test.qday.info/tx/${canceller.hash}`} target="_blank" rel="noreferrer">{canceller.hash}</a> : null}
              {canceller.error ? <Alert>{canceller.error}</Alert> : null}
              {error ? <Alert>{error}</Alert> : null}
            </section>
          ) : null}
          {inv.status === "cancelled" && inv.cancelTxHash ? (
            <section className="card grid gap-2 p-4">
              <h2 className="font-display text-xl">Cancelled on chain</h2>
              <a className="break-all font-mono text-xs text-teal underline" href={`https://explorer-test.qday.info/tx/${inv.cancelTxHash}`} target="_blank" rel="noreferrer">{inv.cancelTxHash}</a>
            </section>
          ) : null}
        </aside>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ Activity */

function activityText(item: ActivityItem) {
  const inv = item.invoice;
  switch (item.kind) {
    case "invoice_sent":
      return inv.to ? `You billed ${whoLabel(inv.to)}` : "You created a pay link";
    case "invoice_received":
      return `${whoLabel(inv.from)} billed you`;
    case "invoice_draft":
      return inv.to ? `Draft for ${whoLabel(inv.to)} (not sent)` : "Pay link draft (not sent)";
    case "invoice_cancelled":
      return `You cancelled ${inv.number}`;
    case "payment_received": {
      // Attribution comes from the Paid event: who actually paid, not who was billed.
      const payer = inv.paidBy ?? inv.to;
      return payer ? `${whoLabel(payer)} paid you` : "Your pay link was paid";
    }
    case "payment_sent":
      return `You paid ${whoLabel(inv.from)}`;
  }
}

function ActivityList({ items, onOpen, linkMode = false }: { items: ActivityItem[]; onOpen: (item: ActivityItem) => void; linkMode?: boolean }) {
  return (
    <ul className="card divide-y divide-[var(--line)] overflow-hidden" data-testid="activity-list">
      {items.map((item) => {
        const incoming = item.kind === "payment_received" || item.kind === "invoice_received";
        const Icon = incoming ? ArrowDownLeft : ArrowUpRight;
        const counterpart = item.kind === "payment_received" ? item.invoice.paidBy ?? item.invoice.to : item.kind === "invoice_sent" || item.kind === "invoice_draft" || item.kind === "invoice_cancelled" ? item.invoice.to : item.invoice.from;
        const body = (
          <>
            <span className={`grid h-9 w-9 place-content-center rounded-full ${item.kind.startsWith("payment") ? "bg-emerald text-on-emerald" : "bg-raised text-ink"}`}>
              <Icon aria-hidden className="h-4 w-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate font-medium">{activityText(item)}</span>
              <span className="block truncate text-xs text-muted">{item.invoice.number} · {new Date(item.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
            </span>
            <span className="num text-right">{item.kind === "payment_sent" ? "−" : item.kind === "payment_received" ? "+" : ""}{item.invoice.amountDisplay}</span>
            {counterpart ? <Identicon address={counterpart.address} size={24} className="hidden sm:block" /> : <span className="hidden sm:block" />}
          </>
        );
        const cls = "grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-left text-ink no-underline hover:bg-raised sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]";
        return (
          <li key={item.id}>
            {linkMode ? (
              <Link href={`/app/activity?open=${encodeURIComponent(item.id)}`} className={cls}>{body}</Link>
            ) : (
              <button type="button" className={cls} onClick={() => onOpen(item)} aria-haspopup="dialog">{body}</button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function ActivityPage() {
  const activity = useActivity();
  const [open, setOpen] = useState<ActivityItem | null>(null);
  const [wanted, setWanted] = useState<string | null>(null);
  useEffect(() => {
    setWanted(new URLSearchParams(window.location.search).get("open"));
  }, []);
  useEffect(() => {
    if (wanted && activity.data) setOpen(activity.data.items.find((i) => i.id === wanted) ?? null);
  }, [wanted, activity.data]);
  return (
    <>
      <PageHead title="Activity" sub="Every invoice and payment that touched your wallet, newest first." />
      {activity.isLoading ? <ListSkeleton rows={5} /> : activity.isError ? <ErrorState message={errorText(activity.error)} onRetry={() => void activity.refetch()} /> : (activity.data?.items.length ?? 0) === 0 ? (
        <EmptyState title="No activity yet" body="Invoices you send or receive, and payments that settle, appear here with their on-chain receipts." />
      ) : (
        <ActivityList items={activity.data!.items} onOpen={setOpen} />
      )}
      {open ? <Drawer item={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

function Drawer({ item, onClose }: { item: ActivityItem; onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const inv = item.invoice;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button type="button" aria-label="Close details" className="drawer-backdrop absolute inset-0" onClick={onClose} />
      <section role="dialog" aria-modal="true" aria-labelledby="drawer-h" className="relative z-10 grid h-full w-full max-w-md content-start gap-4 overflow-y-auto bg-bg p-5 shadow-2xl" data-testid="activity-drawer">
        <div className="flex items-center justify-between">
          <h2 id="drawer-h" className="font-display text-2xl">{activityText(item)}</h2>
          <button ref={closeRef} type="button" className="btn btn-ghost btn-small px-2" onClick={onClose} aria-label="Close">
            <X aria-hidden className="h-4 w-4" />
          </button>
        </div>
        <p className="num text-4xl">{inv.amountDisplay} <span className="text-lg">tUSD8</span></p>
        <div className="justify-self-start">
          <StatusChip status={inv.displayStatus} />
        </div>
        <dl className="card grid gap-3 p-4 text-sm">
          <div className="grid gap-1"><dt className="text-muted">From</dt><dd><WhoTag who={inv.from} showAddress /></dd></div>
          <div className="grid gap-1"><dt className="text-muted">To</dt><dd><WhoTag who={inv.to} showAddress /></dd></div>
          <div className="flex justify-between"><dt className="text-muted">Invoice</dt><dd className="font-mono text-xs">{inv.number}</dd></div>
          <div className="flex justify-between"><dt className="text-muted">Due</dt><dd>{day(inv.dueAt)}</dd></div>
          <div className="flex justify-between"><dt className="text-muted">When</dt><dd>{new Date(item.at).toLocaleString()}</dd></div>
          {inv.txHash ? (
            <div className="grid gap-1"><dt className="text-muted">Transaction</dt><dd><a className="break-all font-mono text-xs text-teal underline" href={`https://explorer-test.qday.info/tx/${inv.txHash}`} target="_blank" rel="noreferrer">{inv.txHash}</a></dd></div>
          ) : null}
        </dl>
        {inv.memo ? <p className="text-sm italic text-muted">“{inv.memo}”</p> : null}
        <div className="flex flex-wrap gap-2">
          <Link href={item.kind === "invoice_sent" || item.kind === "payment_received" ? `/app/invoices/${inv.id}` : inv.publicPath} className="btn btn-primary btn-small">
            {item.kind === "invoice_received" && inv.displayStatus !== "paid" ? "Review and pay" : "Open invoice"}
          </Link>
        </div>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ Pay links */

export function LinksPage() {
  const sent = useInvoices("sent");
  const links = (sent.data?.invoices ?? []).filter((i) => i.to === null);
  return (
    <>
      <PageHead title="Pay links" sub="Open requests anyone can pay from their wallet: tips, deposits, one-off sales." actions={<Link href="/app/invoices/new" className="btn btn-primary"><Plus aria-hidden className="h-4 w-4" /> New invoice</Link>} />
      {sent.isLoading ? <ListSkeleton /> : sent.isError ? <ErrorState message={errorText(sent.error)} onRetry={() => void sent.refetch()} /> : links.length === 0 ? (
        <EmptyState title="No pay links yet" body="Request money without knowing who will pay. Share the link anywhere." action={<Link href="/app/invoices/new?mode=link" className="btn btn-primary">Create a pay link</Link>} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {links.map((l) => {
            const url = typeof window === "undefined" ? l.publicPath : `${window.location.origin}${l.publicPath}`;
            return (
              <li key={l.id} className="card grid gap-3 p-4">
                <div className="flex items-center justify-between gap-2">
                  <Link href={`/app/invoices/${l.id}`} className="font-mono text-xs text-muted">{l.number}</Link>
                  <StatusChip status={l.displayStatus} />
                </div>
                <p className="num text-3xl">{l.amountDisplay} <span className="text-base">tUSD8</span></p>
                {l.memo ? <p className="line-clamp-2 text-sm text-muted">{l.memo}</p> : null}
                <ShareRow url={url} text={`Pay me ${l.amountDisplay} tUSD8 on SETTLARK.`} />
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ People */

export function PeoplePage() {
  const contacts = useContacts();
  const queryClient = useQueryClient();
  const [recipient, setRecipient] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const resolved = useResolve(recipient);

  async function add() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/contacts", { method: "POST", body: JSON.stringify({ recipient, label }) });
      setRecipient("");
      setLabel("");
      void queryClient.invalidateQueries({ queryKey: ["contacts"] });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    await api(`/api/v1/contacts/${id}`, { method: "DELETE" }).catch((e) => setError(errorText(e)));
    void queryClient.invalidateQueries({ queryKey: ["contacts"] });
  }

  return (
    <>
      <PageHead title="People" sub="Saved wallets and people you billed recently. They autocomplete whenever you type a recipient." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid content-start gap-6">
          <section aria-labelledby="saved-h">
            <h2 id="saved-h" className="mb-3 font-display text-2xl">Saved</h2>
            {contacts.isLoading ? <ListSkeleton rows={3} /> : contacts.isError ? <ErrorState message={errorText(contacts.error)} onRetry={() => void contacts.refetch()} /> : (contacts.data?.contacts.length ?? 0) === 0 ? (
              <EmptyState title="No one saved yet" body="Add someone by @username or address, or tick “Save to People” when you send an invoice." />
            ) : (
              <ul className="card divide-y divide-[var(--line)]">
                {contacts.data!.contacts.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 px-4 py-3">
                    <WhoTag who={c} showAddress />
                    {c.label ? <span className="text-sm text-muted">{c.label}</span> : null}
                    <span className="ml-auto flex gap-1">
                      <Link className="btn btn-ghost btn-small" href={`/app/invoices/new?to=${encodeURIComponent(c.handle ? `@${c.handle}` : c.address)}`}>Bill</Link>
                      <button type="button" className="btn btn-ghost btn-small px-2" aria-label={`Remove ${c.handle ? `@${c.handle}` : c.address}`} onClick={() => void remove(c.id)}>
                        <Trash2 aria-hidden className="h-4 w-4" />
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {(contacts.data?.recent.length ?? 0) > 0 ? (
            <section aria-labelledby="recent-people-h">
              <h2 id="recent-people-h" className="mb-3 font-display text-2xl">Recent</h2>
              <ul className="card divide-y divide-[var(--line)]">
                {contacts.data!.recent.map((r) => (
                  <li key={r.address} className="flex items-center gap-3 px-4 py-3">
                    <WhoTag who={r} showAddress />
                    <span className="ml-auto text-xs text-muted">{day(r.lastAt)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
        <section className="card grid content-start gap-3 p-4" aria-labelledby="add-h">
          <h2 id="add-h" className="font-display text-xl">Add someone</h2>
          <RecipientInput value={recipient} onChange={setRecipient} label="Username or address" />
          <label className="grid gap-1 text-sm">
            <span>Label (optional)</span>
            <input className="input" maxLength={60} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Design client" />
          </label>
          <button type="button" className="btn btn-primary" disabled={busy || !isResolvedWallet(resolved.data)} onClick={() => void add()}>Save</button>
          {error ? <Alert>{error}</Alert> : null}
        </section>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ Settings */

type CheckResult = { handle: string; available: boolean; reason?: string };

export function SettingsPage() {
  const profile = useProfile();
  const queryClient = useQueryClient();
  const { address: connected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const { disconnect } = useDisconnect();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [handle, setHandle] = useState("");
  const debounced = useDebounced(handle.trim(), 300);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimed, setClaimed] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [senderName, setSenderName] = useState<string | null>(null);
  const [senderDetails, setSenderDetails] = useState<string | null>(null);
  const [savedPrefs, setSavedPrefs] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  useEffect(() => {
    if (!profile.data) return;
    setNote((n) => n ?? profile.data.prefs.defaultNote);
    setSenderName((n) => n ?? profile.data.prefs.senderName);
    setSenderDetails((n) => n ?? profile.data.prefs.senderDetails);
  }, [profile.data]);

  useEffect(() => {
    if (!debounced) {
      setCheck(null);
      return;
    }
    let live = true;
    api<CheckResult>(`/api/v1/usernames/check?handle=${encodeURIComponent(debounced)}`)
      .then((r) => live && setCheck(r))
      .catch(() => live && setCheck(null));
    return () => {
      live = false;
    };
  }, [debounced]);

  const mine = profile.data?.handle ?? null;
  const sameAsMine = check?.handle === mine;

  async function claim() {
    if (!profile.data || !check?.available) return;
    setClaiming(true);
    setClaimError(null);
    try {
      let result: { handle: string };
      if (connected && connected.toLowerCase() === profile.data.address.toLowerCase()) {
        // Prove ownership with an EIP-191 signature from the wallet itself.
        const { message } = await api<{ message: string }>(`/api/v1/usernames/claim-message?handle=${encodeURIComponent(check.handle)}&address=${profile.data.address}`);
        const signature = await signMessageAsync({ message });
        result = await api("/api/v1/usernames/claim", { method: "POST", body: JSON.stringify({ message, signature }) });
      } else {
        // Wallet not connected in this tab: the signed-in session (SIWE) already proves ownership.
        result = await api("/api/v1/usernames/claim", { method: "POST", body: JSON.stringify({ handle: check.handle }) });
      }
      setClaimed(result.handle);
      setHandle("");
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
    } catch (e) {
      setClaimError(errorText(e));
    } finally {
      setClaiming(false);
    }
  }

  async function logOut() {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      await api("/api/v1/auth/signout", { method: "POST" });
      disconnect();
      router.push("/");
      queryClient.clear();
    } catch (e) {
      setLogoutError(errorText(e));
      setLoggingOut(false);
    }
  }

  async function savePrefs() {
    setPrefsError(null);
    setSavedPrefs(false);
    try {
      await api("/api/v1/me/prefs", { method: "PUT", body: JSON.stringify({ acceptedTokens: ["tUSD8"], defaultNote: note, senderName, senderDetails }) });
      setSavedPrefs(true);
      void queryClient.invalidateQueries({ queryKey: ["profile"] });
    } catch (e) {
      setPrefsError(errorText(e));
    }
  }

  if (profile.isLoading) return <ListSkeleton rows={4} />;
  if (profile.isError) return <ErrorState message={errorText(profile.error)} onRetry={() => void profile.refetch()} />;
  const p = profile.data!;
  return (
    <>
      <PageHead title="Settings" sub="Your name on SETTLARK and the defaults every new invoice starts from." />
      <div className="grid gap-6 lg:grid-cols-2">
        <section id="username" className="card grid content-start gap-4 p-5" aria-labelledby="username-h">
          <div className="flex items-center gap-3">
            <Identicon address={p.address} size={48} />
            <div className="min-w-0">
              <h2 id="username-h" className="font-display text-2xl">{mine ? `@${mine}` : "No username yet"}</h2>
              <p className="truncate font-mono text-xs text-muted">{p.address}</p>
            </div>
          </div>
          {claimed ? <p role="status" className="rounded-xl bg-raised px-3 py-2 text-sm">You’re now <strong>@{claimed}</strong>. People can bill and pay you by that name.</p> : null}
          {mine ? (
            <p className="text-xs text-muted" data-testid="identity-level">
              {p.identity?.level === "business_verified"
                ? `Verified business${p.identity.businessName ? `: ${p.identity.businessName}` : ""}.`
                : `Wallet verified (${p.identity?.walletProof === "signature" ? "one-time signed claim" : "wallet sign-in"}). Business identity: not verified. Business review is not available yet.`}
            </p>
          ) : null}
          {mine && !p.canChangeNow ? (
            <p className="text-sm text-muted">You can change your username again on {new Date(p.nextChangeAt!).toLocaleDateString()}.</p>
          ) : (
            <form
              className="grid gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void claim();
              }}
            >
              <label htmlFor="handle" className="text-sm font-medium">{mine ? "Change username" : "Claim a username"}</label>
              <div className="flex items-center gap-2">
                <span className="text-lg text-muted" aria-hidden>@</span>
                <input id="handle" className="input" value={handle} maxLength={21} autoComplete="off" spellCheck={false} placeholder="your_name" aria-describedby="handle-status" onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/^@/, ""))} />
              </div>
              <p id="handle-status" aria-live="polite" className={`min-h-[1.25rem] text-xs ${check && !check.available && !sameAsMine ? "text-danger" : "text-muted"}`}>
                {!handle ? "3–20 characters: a–z, 0–9 and _" : !check ? <Loader size={16} label="Checking" showLabel /> : sameAsMine ? "That’s already yours" : check.available ? `@${check.handle} is available` : check.reason}
              </p>
              <button type="submit" className="btn btn-primary justify-self-start" disabled={!check?.available || claiming || sameAsMine}>
                {claiming ? <Loader size={20} label="Confirm in your wallet" /> : null}
                {claiming ? "Confirm in your wallet…" : check?.available ? `Claim @${check.handle}` : "Claim"}
              </button>
              {claimError ? <Alert>{claimError}</Alert> : null}
            </form>
          )}
          <p className="text-xs text-muted">Your wallet signs a short message to prove it owns the name. No tokens move. After claiming you can fix it once right away; after that, once every 7 days. A name you give up stays reserved for your wallet for 30 days.</p>
        </section>

        <section className="card grid content-start gap-4 p-5" aria-labelledby="defaults-h">
          <h2 id="defaults-h" className="font-display text-2xl">Invoice defaults</h2>
          <fieldset className="grid gap-1 text-sm">
            <legend className="mb-1 font-medium">Accepted tokens</legend>
            <label className="flex items-center gap-2"><input type="checkbox" checked readOnly /> tUSD8 on Aevum testnet</label>
            <span className="text-xs text-muted">The Checkout contract settles tUSD8 only. Payers never pick a network.</span>
          </fieldset>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Default note</span>
            <textarea className="textarea min-h-[5rem]" maxLength={500} value={note ?? ""} onChange={(e) => setNote(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Name or business</span>
            <input className="input" maxLength={120} value={senderName ?? ""} onChange={(e) => setSenderName(e.target.value)} />
          </label>
          <label className="grid gap-1 text-sm">
            <span className="font-medium">Details on every invoice</span>
            <textarea className="textarea min-h-[4rem]" maxLength={500} value={senderDetails ?? ""} onChange={(e) => setSenderDetails(e.target.value)} />
          </label>
          <button type="button" className="btn btn-primary justify-self-start" onClick={() => void savePrefs()}>Save defaults</button>
          {savedPrefs ? <p role="status" className="text-sm text-emerald">Saved.</p> : null}
          {prefsError ? <Alert>{prefsError}</Alert> : null}
        </section>

        <section className="card grid content-start gap-2 p-5 lg:col-span-2">
          <h2 className="font-display text-xl">Look someone up</h2>
          <LookupBox />
        </section>

        <section className="card grid content-start gap-3 p-5 lg:col-span-2" aria-labelledby="session-h">
          <h2 id="session-h" className="font-display text-xl">Session</h2>
          <p className="text-sm text-muted">Log out of SETTLARK on this device. Your wallet stays yours; you can sign in again any time.</p>
          <button type="button" className="btn btn-ghost justify-self-start" data-testid="logout" disabled={loggingOut} onClick={() => void logOut()}>
            {loggingOut ? <Loader size={20} label="Logging out" /> : <LogOut aria-hidden className="h-4 w-4" />}
            {loggingOut ? "Logging out…" : "Log out"}
          </button>
          {logoutError ? <Alert>{logoutError}</Alert> : null}
        </section>
      </div>
      <p className="mt-6 text-xs text-muted">Connected wallet in this tab: {connected ? shortAddr(connected) : "none"}. Signed-in wallet: {shortAddr(p.address)}.</p>
    </>
  );
}

function LookupBox() {
  const [q, setQ] = useState("");
  return (
    <div className="max-w-xl" data-testid="lookup">
      <RecipientInput value={q} onChange={setQ} label="@username or address" hint="Type a name to see its wallet, or an address to see its name." />
    </div>
  );
}
