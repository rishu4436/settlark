"use client";

import { checkoutAbi, erc20Abi } from "@settlark/chain";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { useAccount, useChainId, useReadContract, useSwitchChain } from "wagmi";
import { readContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { Wordmark } from "./logo";
import { SettlarkMark } from "./settlark-mark";
import { ThemeToggle } from "./theme-toggle";
import { Identicon, StatusChip, WhoTag } from "./identity";
import { InvoiceSlip } from "./invoice-slip";
import { Receipt } from "./receipt";
import { WalletPicker } from "./wallet-picker";
import { useOnchainInvoice } from "./publish";
import { Alert, ErrorState } from "./ui";
import { addAevumChain, asAddress, asBytes32 } from "@/lib/address";
import { api, errorText, isPaymentConfirmed, type ConfirmBody } from "@/lib/http";
import { formatTokenAmount } from "@/lib/money";
import { useApiQuery, useAppConfig } from "@/lib/queries";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { formatNative, useFeeEstimate, whoLabel } from "@/lib/wallet-api";

type PublicInvoice = {
  invoice: {
    id: string;
    number: string;
    status: string;
    amount: string;
    recipient: string;
    chainId: number;
    memo: string;
    paymentId: string | null;
    termsHash: string | null;
    dueAt: string | null;
    txHash: string | null;
    paidAt: string | null;
    createdAt: string;
    payerAddress: string | null;
    subtotal: string;
    discount: string;
    taxBps: number;
    senderName: string | null;
    senderDetails: string | null;
    acceptedTokens: string[];
  };
  handles: Record<string, string>;
  lines: { description: string; quantity: string; unitPrice: string }[];
  checkout: string | null;
  token: string;
};

type Step = "idle" | "approve" | "approving" | "pay" | "paying" | "confirming" | "done" | "failed";

const STEP_TEXT: Record<Step, string> = {
  idle: "",
  approve: "Step 1 of 2 · Allow exactly this amount of tUSD8 in your wallet",
  approving: "Step 1 of 2 · Waiting for the allowance to land",
  pay: "Confirm the payment in your wallet",
  paying: "Payment sent · waiting for the network",
  confirming: "Payment on chain · SETTLARK is verifying it (about 5 blocks)",
  done: "Paid",
  failed: "",
};

export function PayerCard({ token }: { token: string }) {
  const query = useApiQuery<PublicInvoice>(["public-invoice", token], `/api/v1/public/invoices/${token}`);
  return (
    <div className="min-h-screen">
      <header className="no-print mx-auto flex max-w-lg items-center justify-between px-4 py-5">
        <Wordmark />
        <ThemeToggle />
      </header>
      <main id="content" className="mx-auto grid max-w-lg gap-4 px-4 pb-16">
        {query.isLoading ? (
          <div className="slip grid gap-4 p-6" role="status" aria-live="polite">
            <span className="sr-only">Loading invoice</span>
            <div className="skeleton h-10 w-10 rounded-full" />
            <div className="skeleton h-12 w-48" />
            <div className="skeleton h-24" />
            <div className="skeleton h-12" />
          </div>
        ) : query.isError ? (
          <ErrorState message={errorText(query.error)} onRetry={() => void query.refetch()} />
        ) : query.data ? (
          <PayerBody data={query.data} refresh={() => void query.refetch()} />
        ) : null}
      </main>
    </div>
  );
}

function PayerBody({ data, refresh }: { data: PublicInvoice; refresh: () => void }) {
  const inv = data.invoice;
  const from = { address: inv.recipient, handle: data.handles[inv.recipient] ?? null };
  const to = inv.payerAddress ? { address: inv.payerAddress, handle: data.handles[inv.payerAddress] ?? null } : null;
  const overdue = inv.status === "issued" && inv.dueAt && new Date(inv.dueAt).getTime() < Date.now();
  const display = inv.status === "paid" ? "paid" : inv.status === "cancelled" ? "cancelled" : overdue ? "overdue" : inv.status === "issued" ? "sent" : "draft";
  const [showItems, setShowItems] = useState(false);
  const subtotal = BigInt(inv.subtotal);
  const discount = BigInt(inv.discount);
  const slip = (
    <InvoiceSlip
      model={{
        number: inv.number,
        status: display,
        from,
        to,
        senderName: inv.senderName,
        senderDetails: inv.senderDetails,
        lines: data.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: BigInt(l.unitPrice) })),
        subtotal,
        discount,
        taxBps: BigInt(inv.taxBps),
        tax: BigInt(inv.amount) - (subtotal - discount),
        total: BigInt(inv.amount),
        note: inv.memo,
        dueAt: inv.dueAt,
        issuedAt: inv.createdAt,
      }}
    />
  );

  return (
    <>
      <article className="slip no-print overflow-hidden" aria-labelledby="pay-h" data-testid="payer-card">
        <div className="grid justify-items-center gap-3 px-6 pb-5 pt-7 text-center">
          <Identicon address={from.address} size={56} className="rounded-2xl" />
          <p className="text-sm text-muted">
            <strong className="text-ink">{whoLabel(from)}</strong>
            {inv.senderName ? ` (${inv.senderName})` : ""} {display === "paid" ? "was paid" : "is requesting"}
          </p>
          <h1 id="pay-h" className="num text-5xl leading-none sm:text-6xl" data-testid="pay-amount">
            {formatTokenAmount(BigInt(inv.amount))} <span className="text-2xl">tUSD8</span>
          </h1>
          <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted">
            <StatusChip status={display} />
            <span>{inv.number}</span>
            {inv.dueAt ? <span>· due {new Date(inv.dueAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span> : null}
          </div>
          {inv.memo ? <p className="max-w-sm text-balance italic text-muted">“{inv.memo}”</p> : null}
          {to ? (
            <p className="text-xs text-muted">
              Billed to <WhoTag who={to} size={18} />
            </p>
          ) : null}
        </div>
        <div className="border-t border-dashed border-line px-6 py-5">
          {display === "paid" ? (
            <div className="grid justify-items-center gap-2">
              <SettlarkMark size={52} state="success" label="Payment complete" />
              <p className="text-center text-sm text-muted">This invoice is settled. The receipt is below.</p>
            </div>
          ) : display === "cancelled" ? (
            <p className="text-center text-sm text-muted">The sender cancelled this invoice. Nothing to pay.</p>
          ) : (
            <PayPanel data={data} onPaid={refresh} />
          )}
        </div>
        <div className="flex flex-wrap justify-center gap-2 border-t border-line px-6 py-3">
          <button type="button" className="btn btn-ghost btn-small" aria-expanded={showItems} onClick={() => setShowItems((v) => !v)}>
            <ChevronDown aria-hidden className={`h-4 w-4 ${showItems ? "rotate-180" : ""}`} /> {showItems ? "Hide details" : `View ${data.lines.length} item${data.lines.length === 1 ? "" : "s"}`}
          </button>
          <button type="button" className="btn btn-ghost btn-small" onClick={() => window.print()}>
            <Printer aria-hidden className="h-4 w-4" /> Download / print
          </button>
        </div>
        <div className="slip-tear" aria-hidden />
      </article>
      {display === "paid" ? <Receipt amountDisplay={formatTokenAmount(BigInt(inv.amount))} txHash={inv.txHash} paymentId={inv.paymentId} number={inv.number} paidAt={inv.paidAt} from={from} to={to} /> : null}
      <div className={showItems ? "" : "hidden print:block"}>{slip}</div>
      <p className="no-print text-center text-xs text-muted">Aevum testnet. tUSD8 and tQDAY have no cash value. Settled by the SETTLARK Checkout contract; SETTLARK never holds the funds.</p>
    </>
  );
}

function PayPanel({ data, onPaid }: { data: PublicInvoice; onPaid: () => void }) {
  const inv = data.invoice;
  const queryClient = useQueryClient();
  const config = useAppConfig();
  const { address, isConnected } = useAccount();
  const walletChain = useChainId();
  const { switchChainAsync } = useSwitchChain();
  const checkout = asAddress(data.checkout);
  const onchainToken = useReadContract({ address: checkout ?? undefined, abi: checkoutAbi, functionName: "token", query: { enabled: Boolean(checkout) } });
  const fee = useFeeEstimate(inv.amount, address ?? null);
  const onchain = useOnchainInvoice(inv.paymentId);
  const [step, setStep] = useState<Step>("idle");
  const [txHash, setTxHash] = useState<Hex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [poll, setPoll] = useState(0);
  const target = knownChainId(config.data?.chainId);
  const wrongChain = Boolean(isConnected && target && walletChain !== target);
  const amount = BigInt(inv.amount);
  const payment = asBytes32(inv.paymentId);
  const terms = asBytes32(inv.termsHash);
  const merchant = asAddress(inv.recipient);
  const tokenAddress = asAddress(onchainToken.data);

  useEffect(() => {
    if (step !== "confirming" || !txHash) return;
    let stopped = false;
    let attempts = 0;
    const tick = async () => {
      if (stopped) return;
      attempts += 1;
      try {
        const body = await api<ConfirmBody>("/api/v1/payments/confirm", { method: "POST", body: JSON.stringify({ kind: "invoice", id: inv.id, txHash }) });
        if (stopped) return;
        if (isPaymentConfirmed(body)) {
          setStep("done");
          void queryClient.invalidateQueries();
          onPaid();
          return;
        }
      } catch (reason) {
        if (stopped) return;
        setError(errorText(reason));
        setStep("failed");
        return;
      }
      if (attempts < 20) window.setTimeout(() => void tick(), 6000);
    };
    void tick();
    return () => {
      stopped = true;
    };
  }, [step, txHash, inv.id, onPaid, queryClient, poll]);

  async function pay() {
    if (!checkout || !payment || !terms || !merchant || !tokenAddress || !address) return;
    setError(null);
    try {
      const allowance = await readContract(wagmiConfig, { address: tokenAddress, abi: erc20Abi, functionName: "allowance", args: [address, checkout] });
      if (allowance < amount) {
        setStep("approve");
        // Exact-amount approval: the checkout contract can pull this invoice's amount and nothing more.
        const approveHash = await writeContract(wagmiConfig, { address: tokenAddress, abi: erc20Abi, functionName: "approve", args: [checkout, amount], chainId: target });
        setStep("approving");
        await waitForTransactionReceipt(wagmiConfig, { hash: approveHash });
      }
      setStep("pay");
      const hash = await writeContract(wagmiConfig, { address: checkout, abi: checkoutAbi, functionName: "pay", args: [payment, merchant, amount, terms], chainId: target });
      setTxHash(hash);
      setStep("paying");
      await waitForTransactionReceipt(wagmiConfig, { hash });
      setStep("confirming");
    } catch (reason) {
      setError(errorText(reason).split("\n")[0] ?? "Payment failed");
      setStep("failed");
    }
  }

  async function fixChain() {
    setError(null);
    try {
      if (target) await switchChainAsync({ chainId: target });
    } catch {
      try {
        await addAevumChain();
      } catch (reason) {
        setError(errorText(reason));
      }
    }
  }

  const blocked = !checkout
    ? "Payments are not enabled on this deployment"
    : onchainToken.isError
      ? "Could not read the Checkout contract"
      : !payment || !terms
        ? "This invoice has not been issued yet"
        : onchain.registered === false
          ? "The sender hasn’t published this invoice on-chain yet. This page updates by itself once they do."
          : null;
  const busy = step === "approve" || step === "approving" || step === "pay" || step === "paying" || step === "confirming";
  const networkFee = fee.data?.networkFeeWei ? `${formatNative(fee.data.networkFeeWei)} tQDAY` : fee.isLoading ? "estimating…" : "unavailable";

  return (
    <div className="grid gap-4">
      <dl className="grid gap-1.5 rounded-xl bg-raised p-4 text-sm" aria-label="What you will pay" data-testid="fee-breakdown">
        <div className="flex justify-between gap-3"><dt className="text-muted">Invoice amount</dt><dd className="num">{formatTokenAmount(amount)} tUSD8</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">SETTLARK fee</dt><dd className="num">0 tUSD8</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted">Network fee (est., at most)</dt><dd className="num">{networkFee}</dd></div>
        <div className="mt-1 flex justify-between gap-3 border-t border-line pt-2 font-semibold">
          <dt>You pay</dt>
          <dd className="num text-right">{formatTokenAmount(amount)} tUSD8{fee.data?.networkFeeWei ? ` + ${formatNative(fee.data.networkFeeWei)} tQDAY` : ""}</dd>
        </div>
        <p className="mt-1 text-xs text-muted">
          One network: Aevum testnet. {fee.data ? `${fee.data.steps} wallet confirmation${fee.data.steps === 1 ? "" : "s"}${fee.data.needsApproval ? " (allow, then pay)" : ""}.` : ""} No email code: your wallet signature is the confirmation.
        </p>
      </dl>
      {blocked ? <Alert>{blocked}</Alert> : null}
      {step !== "idle" && step !== "failed" ? (
        <div className="grid justify-items-center gap-2" data-testid="pay-progress">
          <SettlarkMark size={52} state={step === "done" ? "success" : "sending"} label={step === "done" ? "Payment complete" : "Payment in progress"} />
          <p role="status" aria-live="polite" className="text-center text-sm">{STEP_TEXT[step]}</p>
        </div>
      ) : null}
      {txHash ? (
        <a className="break-all text-center font-mono text-xs text-teal underline" href={`https://explorer-test.qday.info/tx/${txHash}`} target="_blank" rel="noreferrer">{txHash}</a>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
      {!isConnected ? (
        <WalletPicker label="Connect wallet to pay" className="grid" />
      ) : wrongChain ? (
        <button type="button" className="btn btn-primary w-full" onClick={() => void fixChain()}>Switch to Aevum testnet</button>
      ) : (
        <button type="button" className="btn btn-primary min-h-[3.25rem] w-full text-lg" disabled={Boolean(blocked) || busy || !tokenAddress} onClick={() => void pay()} data-testid="pay-button">
          {busy ? "Working…" : `Pay ${formatTokenAmount(amount)} tUSD8`}
        </button>
      )}
      {step === "confirming" ? <button type="button" className="btn btn-ghost btn-small justify-self-center" onClick={() => setPoll((n) => n + 1)}>Check again</button> : null}
      {isConnected && address ? <p className="text-center text-xs text-muted">Paying from <span className="inline-flex items-center gap-1 align-middle"><Identicon address={address} size={16} />{address.slice(0, 6)}…{address.slice(-4)}</span></p> : null}
    </div>
  );
}
