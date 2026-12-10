"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PageHead } from "./app-shell";
import { InvoiceSlip } from "./invoice-slip";
import { RecipientInput, isResolvedWallet } from "./recipient-input";
import { ShareRow } from "./share-panel";
import { WhoTag } from "./identity";
import { Alert } from "./ui";
import { Loader, SettlarkMark } from "./settlark-mark";
import { PublishButton, WalletFix, usePublish, useWalletReady } from "./publish";
import { api, errorText } from "@/lib/http";
import { formatTokenAmount } from "@/lib/money";
import { draftTotals, safeAmount, safeQuantity, taxBpsOf, type DraftLine } from "@/lib/totals";
import { useProfile, useResolve, whoLabel, type WalletInvoice } from "@/lib/wallet-api";

function isoDay(offsetDays: number) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function newKey(): string {
  const c: Crypto = globalThis.crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = c.getRandomValues(new Uint8Array(16));
  return `k${Array.from(bytes, (b: number) => b.toString(16).padStart(2, "0")).join("")}`;
}

const EMPTY_LINE: DraftLine = { description: "", quantity: "1", amount: "" };

export function CreateInvoice() {
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const profile = useProfile();
  const [openLink, setOpenLink] = useState(params?.get("mode") === "link");
  const [to, setTo] = useState(params?.get("to") ?? "");
  const [lines, setLines] = useState<DraftLine[]>([{ ...EMPTY_LINE }]);
  const [due, setDue] = useState(isoDay(30));
  const [note, setNote] = useState<string | null>(null);
  const [discount, setDiscount] = useState("");
  const [taxPercent, setTaxPercent] = useState("");
  const [senderName, setSenderName] = useState<string | null>(null);
  const [senderDetails, setSenderDetails] = useState<string | null>(null);
  const [customTokens, setCustomTokens] = useState(false);
  const [tokens, setTokens] = useState<string[] | null>(null);
  const [saveContact, setSaveContact] = useState(true);
  const [detailsPublic, setDetailsPublic] = useState(false);
  // One key per form fill: a retried or double-clicked submit returns the same invoice instead of a duplicate.
  const idempotencyKey = useRef<string>(newKey());
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<WalletInvoice | null>(null);
  const [unpublished, setUnpublished] = useState<WalletInvoice | null>(null);
  const resolved = useResolve(openLink ? "" : to);
  const wallet = useWalletReady(profile.data?.address);
  const publisher = usePublish();

  useEffect(() => {
    if (!profile.data) return;
    setNote((n) => (n === null ? profile.data.prefs.defaultNote : n));
    setSenderName((n) => (n === null ? profile.data.prefs.senderName : n));
    setSenderDetails((n) => (n === null ? profile.data.prefs.senderDetails : n));
    setTokens((t) => (t === null ? profile.data.prefs.acceptedTokens : t));
  }, [profile.data]);

  const parsedLines = lines.map((l) => ({ description: l.description, quantityRaw: l.quantity, quantity: safeQuantity(l.quantity), unitPrice: safeAmount(l.amount), amountRaw: l.amount }));
  const discountBase = discount.trim() ? safeAmount(discount) : 0n;
  const taxBps = taxBpsOf(taxPercent);
  const totals = draftTotals(parsedLines.filter((l) => l.quantity && l.unitPrice !== null).map((l) => ({ quantity: l.quantity!, unitPrice: l.unitPrice! })), discountBase ?? 0n, taxBps ?? 0n);

  const recipientOk = openLink || (isResolvedWallet(resolved.data) && resolved.data.address !== profile.data?.address);
  const problems: string[] = [];
  if (!openLink) {
    if (!to.trim()) problems.push("Add who the invoice is for");
    else if (resolved.data && isResolvedWallet(resolved.data) && resolved.data.address === profile.data?.address) problems.push("You can’t bill your own wallet");
    else if (!recipientOk) problems.push("Recipient must be a claimed @username or a valid address");
  }
  parsedLines.forEach((l, i) => {
    if (l.quantity === null) problems.push(`Item ${i + 1}: quantity must be a whole number from 1`);
    if (l.unitPrice === null) problems.push(`Item ${i + 1}: enter an amount like 12.50`);
  });
  if (discountBase === null) problems.push("Discount must be an amount like 5 or 2.50");
  if (taxBps === null || (taxBps ?? 0n) > 5000n) problems.push("Tax must be between 0 and 50%");
  if (!due || Number.isNaN(Date.parse(due)) || due < isoDay(0)) problems.push("Pick a due date from today on");
  if (totals.total <= 0n && parsedLines.every((l) => l.unitPrice !== null)) problems.push("Total must be more than zero");
  const formValid = problems.length === 0;
  if (formValid && !wallet.ready) problems.push(!wallet.isConnected ? "Connect your wallet to send" : !wallet.sameWallet ? "Switch to the wallet you signed in with" : "Switch to Aevum testnet");
  const valid = problems.length === 0;

  async function submit() {
    setTouched(true);
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const body = await api<{ invoice: WalletInvoice }>("/api/v1/invoices/send", {
        method: "POST",
        body: JSON.stringify({
          to: openLink ? "" : to,
          openLink,
          lines: lines.map((l) => ({ description: l.description, quantity: l.quantity, amount: l.amount })),
          dueAt: new Date(`${due}T23:59:59`).toISOString(),
          note: note ?? "",
          discount: discount.trim() || undefined,
          taxPercent: taxPercent.trim() || undefined,
          senderName: senderName || undefined,
          senderDetails: senderDetails || undefined,
          acceptedTokens: customTokens ? tokens : undefined,
          saveContact: !openLink && saveContact,
          detailsPublic: openLink || detailsPublic,
          idempotencyKey: idempotencyKey.current,
        }),
      });
      void queryClient.invalidateQueries({ queryKey: ["invoices"] });
      // Sending = the creator's wallet publishes the terms to the Checkout contract (one signature, no email code).
      const tx = await publisher.publish({ ...body.invoice, amount: body.invoice.amount, creator: body.invoice.from.address });
      idempotencyKey.current = newKey();
      if (tx) setSent(body.invoice);
      else setUnpublished(body.invoice);
      void queryClient.invalidateQueries({ queryKey: ["activity"] });
      void queryClient.invalidateQueries({ queryKey: ["contacts"] });
      window.scrollTo({ top: 0 });
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  if (unpublished && !sent) {
    return (
      <section className="mx-auto grid max-w-xl gap-4 py-6" aria-live="polite">
        <h1 className="font-display text-3xl">Saved, not sent yet</h1>
        <p className="text-muted">{unpublished.number} is saved. It goes out once your wallet publishes the terms on Aevum. Nothing has moved.</p>
        {publisher.error ? <Alert>{publisher.error}</Alert> : null}
        <PublishButton item={{ ...unpublished, creator: unpublished.from.address }} label="Send now" onDone={() => setSent(unpublished)} />
        <Link href={`/app/invoices/${unpublished.id}`} className="text-sm text-teal">Do it later from the invoice page</Link>
      </section>
    );
  }

  if (sent) return <SentScreen invoice={sent} onAnother={() => { setSent(null); setLines([{ ...EMPTY_LINE }]); setTo(""); setTouched(false); }} />;

  const toWho = openLink ? null : isResolvedWallet(resolved.data) ? { address: resolved.data.address, handle: resolved.data.handle } : null;
  return (
    <>
      <PageHead title={openLink ? "Request money" : "New invoice"} sub={openLink ? "Make a pay link anyone can settle from their wallet." : "Fill in the form. The preview is exactly what they’ll see, updated as you type."} />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] xl:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]">
        <form
          className="grid min-w-0 content-start gap-5"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <section className="card grid gap-3 p-4 sm:p-5">
            <div role="radiogroup" aria-label="Who pays" className="flex gap-1 rounded-xl bg-raised p-1 text-sm">
              {[
                [false, "A specific person"],
                [true, "Anyone with the link"],
              ].map(([value, label]) => (
                <button key={String(value)} type="button" role="radio" aria-checked={openLink === value} className={`min-w-0 flex-1 rounded-lg px-2 py-2 font-medium sm:px-3 ${openLink === value ? "bg-card text-ink shadow-sm" : "text-muted"}`} onClick={() => setOpenLink(value as boolean)}>
                  {label as string}
                </button>
              ))}
            </div>
            {openLink ? (
              <p className="text-sm text-muted">No recipient needed. Share the link; whoever opens it can pay from any wallet, and anyone with the link can see the items and note.</p>
            ) : (
              <>
                <RecipientInput value={to} onChange={setTo} autoFocus={!to} />
                <p className="text-xs text-muted">Only this wallet can pay it: the payer is locked in on chain when you send.</p>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={saveContact} onChange={(e) => setSaveContact(e.target.checked)} /> Save to People
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={detailsPublic} onChange={(e) => setDetailsPublic(e.target.checked)} data-testid="details-public" />
                  <span>
                    Anyone with the link can see items and notes
                    <span className="block text-xs text-muted">Off: the link shows only the amount and who is asking. Items, notes and your details need the billed wallet to sign in.</span>
                  </span>
                </label>
              </>
            )}
          </section>

          <section className="card grid gap-3 p-4 sm:p-5" aria-labelledby="items-h">
            <h2 id="items-h" className="font-display text-xl">Items</h2>
            {lines.map((line, index) => {
              const parsed = parsedLines[index]!;
              return (
                <fieldset key={index} className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_4.5rem_7.5rem_auto]">
                  <legend className="sr-only">Item {index + 1}</legend>
                  <label className="col-span-3 grid gap-1 text-xs sm:col-span-1">
                    <span className={index === 0 ? "text-muted" : "sr-only"}>Item</span>
                    <input className="input" value={line.description} placeholder="What it’s for" maxLength={180} onChange={(e) => setLines((ls) => ls.map((l, i) => (i === index ? { ...l, description: e.target.value } : l)))} />
                  </label>
                  <label className="grid gap-1 text-xs">
                    <span className={index === 0 ? "text-muted" : "sr-only"}>Qty</span>
                    <input className="input" inputMode="numeric" value={line.quantity} aria-invalid={touched && parsed.quantity === null ? true : undefined} onChange={(e) => setLines((ls) => ls.map((l, i) => (i === index ? { ...l, quantity: e.target.value } : l)))} />
                  </label>
                  <label className="grid gap-1 text-xs">
                    <span className={index === 0 ? "text-muted" : "sr-only"}>Amount (tUSD8)</span>
                    <input className="input" inputMode="decimal" value={line.amount} placeholder="0.00" aria-invalid={(touched || line.amount !== "") && parsed.unitPrice === null ? true : undefined} onChange={(e) => setLines((ls) => ls.map((l, i) => (i === index ? { ...l, amount: e.target.value } : l)))} />
                  </label>
                  <button type="button" className="btn btn-ghost btn-small mb-0.5 px-2" aria-label={`Remove item ${index + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, i) => i !== index))}>
                    <Trash2 aria-hidden className="h-4 w-4" />
                  </button>
                </fieldset>
              );
            })}
            <button type="button" className="btn btn-ghost btn-small justify-self-start" onClick={() => setLines((ls) => [...ls, { ...EMPTY_LINE }])} disabled={lines.length >= 50}>
              <Plus aria-hidden className="h-4 w-4" /> Add item
            </button>
          </section>

          <section className="card grid gap-3 p-4 sm:p-5">
            <label className="grid gap-1.5 text-sm">
              <span className="font-medium">Due date</span>
              <input type="date" className="input max-w-[12rem]" value={due} min={isoDay(0)} onChange={(e) => setDue(e.target.value)} />
            </label>
            <div className="flex flex-wrap gap-2 text-xs" aria-label="Due date shortcuts">
              {[7, 14, 30].map((d) => (
                <button key={d} type="button" className={`btn btn-ghost btn-small ${due === isoDay(d) ? "border-ink" : ""}`} onClick={() => setDue(isoDay(d))}>
                  In {d} days
                </button>
              ))}
            </div>
            <div className="grid gap-2 rounded-xl border border-line bg-raised p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Paid in <strong>{(tokens ?? ["tUSD8"]).join(", ")}</strong> on Aevum testnet <span className="text-muted">· from your defaults</span>
                </span>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={customTokens} onChange={(e) => setCustomTokens(e.target.checked)} /> Customize for this invoice
                </label>
              </div>
              {customTokens ? (
                <fieldset className="grid gap-1">
                  <legend className="sr-only">Accepted tokens</legend>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={(tokens ?? []).includes("tUSD8")} onChange={(e) => setTokens(e.target.checked ? ["tUSD8"] : [])} /> tUSD8
                  </label>
                  <label className="flex items-center gap-2 text-muted">
                    <input type="checkbox" disabled /> Other tokens <span className="text-xs">(not settled by the Checkout contract yet)</span>
                  </label>
                </fieldset>
              ) : null}
            </div>
          </section>

          <Fold title="Note to the payer" defaultOpen>
            <textarea className="textarea min-h-[5rem]" aria-label="Note to the payer" maxLength={1000} value={note ?? ""} onChange={(e) => setNote(e.target.value)} />
          </Fold>
          <Fold title="Discount and tax">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">
                <span>Discount (tUSD8)</span>
                <input className="input" inputMode="decimal" placeholder="0" value={discount} onChange={(e) => setDiscount(e.target.value)} aria-invalid={discountBase === null ? true : undefined} />
              </label>
              <label className="grid gap-1 text-sm">
                <span>Tax (%)</span>
                <input className="input" inputMode="decimal" placeholder="0" value={taxPercent} onChange={(e) => setTaxPercent(e.target.value)} aria-invalid={taxBps === null ? true : undefined} />
              </label>
            </div>
          </Fold>
          <Fold title="Your details on the invoice">
            <label className="grid gap-1 text-sm">
              <span>Name or business</span>
              <input className="input" maxLength={120} value={senderName ?? ""} onChange={(e) => setSenderName(e.target.value)} />
            </label>
            <label className="grid gap-1 text-sm">
              <span>Address, tax id, or anything else</span>
              <textarea className="textarea min-h-[4rem]" maxLength={500} value={senderDetails ?? ""} onChange={(e) => setSenderDetails(e.target.value)} />
            </label>
          </Fold>

          {formValid && !wallet.ready ? <WalletFix expected={profile.data?.address} /> : null}
          {touched && problems.length > 0 ? (
            <ul className="grid gap-1 text-sm text-danger" role="alert">
              {problems.map((p) => (
                <li key={p}>• {p}</li>
              ))}
            </ul>
          ) : null}
          {error ? <Alert>{error}</Alert> : null}
          <div className="sticky bottom-[4.2rem] z-20 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-raised p-3 lg:bottom-4">
            <button type="submit" className="btn btn-primary" disabled={!valid || busy} aria-disabled={!valid || busy} aria-describedby="create-why">
              {publisher.phase === "signing" ? <><Loader size={20} label="Confirm in your wallet" />Confirm in your wallet…</> : publisher.phase === "mining" || publisher.phase === "verifying" ? <><Loader size={20} state="sending" label="Publishing" />{publisher.phase === "verifying" ? "Checking the chain…" : "Publishing…"}</> : busy ? <><Loader size={20} label="Saving invoice" />Saving…</> : openLink ? "Create pay link" : "Send invoice"}
            </button>
            <span id="create-why" className="text-sm text-muted">
              {valid ? `${formatTokenAmount(totals.total)} tUSD8 · ${openLink ? "anyone with the link" : whoLabel(toWho)}` : problems[0]}
            </span>
          </div>
        </form>

        <aside aria-label="Live preview" className="lg:sticky lg:top-6 lg:self-start">
          <p className="mb-2 text-xs uppercase tracking-[0.18em] text-muted">Live preview</p>
          <InvoiceSlip
            label={openLink ? "Pay link" : "Invoice"}
            model={{
              from: profile.data ? { address: profile.data.address, handle: profile.data.handle } : null,
              to: toWho,
              senderName,
              senderDetails,
              lines: lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: safeAmount(l.amount) })),
              subtotal: totals.subtotal,
              discount: totals.discount,
              taxBps: taxBps ?? 0n,
              tax: totals.tax,
              total: totals.total,
              note,
              dueAt: due ? `${due}T12:00:00` : null,
            }}
          />
          <p className="mt-3 text-xs text-muted">Sending asks your wallet to publish these terms on Aevum (a small tQDAY network fee). Payers see their full cost before paying: this total plus their network fee. SETTLARK adds no platform fee to invoices.</p>
        </aside>
      </div>
    </>
  );
}

function Fold({ title, children, defaultOpen = false }: { title: string; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="card group p-4 sm:p-5" open={defaultOpen}>
      <summary className="flex cursor-pointer list-none items-center justify-between font-medium">
        {title}
        <ChevronDown aria-hidden className="h-4 w-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-3 grid gap-3">{children}</div>
    </details>
  );
}

function SentScreen({ invoice, onAnother }: { invoice: WalletInvoice; onAnother: () => void }) {
  const url = typeof window === "undefined" ? invoice.publicPath : `${window.location.origin}${invoice.publicPath}`;
  const who = invoice.to ? whoLabel(invoice.to) : null;
  return (
    <section className="mx-auto grid max-w-xl gap-6 py-6 text-center" aria-live="polite">
      <div className="mx-auto">
        <SettlarkMark size={80} state="success" label="Invoice sent" />
      </div>
      <div>
        <h1 className="font-display text-4xl" data-testid="sent-title">{who ? `Invoice sent to ${who}` : "Your pay link is ready"}</h1>
        <p className="mt-2 text-muted">
          {invoice.amountDisplay} tUSD8 · {invoice.number}
          {who ? `. It’s waiting in their Received tab the moment they connect their wallet.` : ". Anyone with the link can pay it."}
        </p>
      </div>
      {invoice.to ? (
        <div className="justify-self-center">
          <WhoTag who={invoice.to} showAddress size={36} />
        </div>
      ) : null}
      <div className="card grid gap-3 p-4 text-left">
        <p className="break-all font-mono text-xs text-muted">{url}</p>
        <ShareRow url={url} text={`${who ? `Hi ${who}, here’s` : "Here’s"} my invoice for ${invoice.amountDisplay} tUSD8 on SETTLARK.`} />
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Link href={`/app/invoices/${invoice.id}`} className="btn btn-primary">View invoice</Link>
        <button type="button" className="btn btn-ghost" onClick={onAnother}>Create another</button>
      </div>
    </section>
  );
}
