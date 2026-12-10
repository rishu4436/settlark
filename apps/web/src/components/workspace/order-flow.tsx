"use client";

import { useState } from "react";
import { useAccount } from "wagmi";
import { erc20Abi, escrowAbi } from "@settlark/chain";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { asAddress, asBytes32 } from "@/lib/address";
import { api, errorText } from "@/lib/http";
import { useAppConfig } from "@/lib/queries";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { Alert, Button, Field, Money, PhaseRail, type WalletPhase } from "@/components/ui";

type PlanResponse = {
  ok: true;
  orderId: string;
  planHash: string;
  economics: Record<string, string>;
  selections: { nodeId: string; primary: string; primaryAmount: string; fallback: string | null }[];
  rejected: { nodeId: string; providerId: string; reason: string }[];
  fund: {
    escrow: string;
    orderRef: string;
    orderKey: string;
    terms: Record<string, string | number>;
    caps: { account: string; cap: string }[];
    note: string;
  };
};

/**
 * Flagship order flow: plan from signed provider quotes -> payer approves the exact gross and signs fund() ->
 * SETTLARK confirms the final OrderFunded log against the planned terms. The worker executes only after that.
 */
export function OrderFlow() {
  const config = useAppConfig();
  const { address, isConnected } = useAccount();
  const [orderId, setOrderId] = useState("");
  const [merchant, setMerchant] = useState("");
  const [plan, setPlan] = useState<PlanResponse | null>(null);
  const [rejection, setRejection] = useState<string | null>(null);
  const [phase, setPhase] = useState<WalletPhase>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const token = asAddress(config.data?.token.address);
  const chainId = knownChainId(config.data?.chainId);

  async function makePlan() {
    setError(null);
    setRejection(null);
    setPlan(null);
    try {
      const body = await api<PlanResponse | { ok: false; reason: string; rejected: PlanResponse["rejected"] }>(`/api/v1/orders/${orderId}/plan`, {
        method: "POST",
        body: JSON.stringify({ payer: address, merchant }),
      });
      if (body.ok) setPlan(body);
      else setRejection(`${body.reason}${body.rejected.length ? ` (${body.rejected.map((r) => `${r.nodeId}/${r.providerId}: ${r.reason}`).join("; ")})` : ""}`);
    } catch (reason) {
      setError(errorText(reason));
    }
  }

  async function fund() {
    if (!plan || !token || !chainId || !address) return;
    const escrow = asAddress(plan.fund.escrow);
    const orderRef = asBytes32(plan.fund.orderRef);
    if (!escrow || !orderRef) return;
    const t = plan.fund.terms;
    if (String(t.payer).toLowerCase() !== address.toLowerCase()) {
      setError("The connected wallet is not the payer this plan was made for.");
      return;
    }
    const terms = {
      payer: asAddress(t.payer)!,
      merchant: asAddress(t.merchant)!,
      agent: asAddress(t.agent)!,
      feeRecipient: asAddress(t.feeRecipient)!,
      grossPrice: BigInt(String(t.grossPrice)),
      maxProviderCost: BigInt(String(t.maxProviderCost)),
      platformFee: BigInt(String(t.platformFee)),
      maxPerAction: BigInt(String(t.maxPerAction)),
      minMarginBps: Number(t.minMarginBps),
      expiry: BigInt(String(t.expiry)),
      policyVersion: BigInt(String(t.policyVersion)),
      workflowHash: asBytes32(t.workflowHash)!,
      recipientsHash: asBytes32(t.recipientsHash)!,
    };
    const caps = plan.fund.caps.map((c) => ({ account: asAddress(c.account)!, cap: BigInt(c.cap) }));
    setError(null);
    try {
      setPhase("awaiting_signature");
      setDetail("Approve exactly the order gross for the escrow.");
      const approve = await writeContract(wagmiConfig, { address: token, abi: erc20Abi, functionName: "approve", args: [escrow, terms.grossPrice], chainId });
      setPhase("submitted");
      await waitForTransactionReceipt(wagmiConfig, { hash: approve });
      setPhase("awaiting_signature");
      setDetail("Sign fund(). The escrow re-validates every term and recipient cap.");
      const hash = await writeContract(wagmiConfig, { address: escrow, abi: escrowAbi, functionName: "fund", args: [orderRef, terms, caps], chainId });
      setPhase("submitted");
      setDetail(`Fund submitted ${hash}. Waiting for finality and SETTLARK verification.`);
      await waitForTransactionReceipt(wagmiConfig, { hash });
      setPhase("confirming");
      for (let i = 0; i < 10; i++) {
        const body = await api<{ status: string; confirmations?: string }>("/api/v1/payments/confirm", {
          method: "POST",
          body: JSON.stringify({ kind: "escrow_funded", id: plan.orderId, txHash: hash }),
        });
        if (body.status === "confirmed") {
          setPhase("confirmed");
          setDetail("Funding verified against the planned terms. The worker executes the workflow next.");
          return;
        }
        setDetail(`${body.confirmations ?? "0"} of 5 confirmations.`);
        await new Promise((resolve) => setTimeout(resolve, 6000));
      }
    } catch (reason) {
      setPhase("failed");
      setError(errorText(reason));
    }
  }

  return (
    <section className="card grid gap-3 p-4">
      <h2 className="font-display text-2xl">Plan and fund an order</h2>
      <p className="text-sm text-muted">Quotes are requested from your registered providers and verified before planning. The connected wallet is the payer.</p>
      <Field label="Order id"><input className="input" value={orderId} onChange={(event) => setOrderId(event.target.value)} /></Field>
      <Field label="Merchant payout address" hint="Receives the merchant net at settlement."><input className="input" value={merchant} onChange={(event) => setMerchant(event.target.value)} spellCheck={false} /></Field>
      <Button variant="ghost" disabled={!orderId || !merchant || !isConnected} onClick={() => void makePlan()}>Plan from live quotes</Button>
      {rejection ? <Alert>{rejection}</Alert> : null}
      {plan ? (
        <div className="grid gap-2 text-sm">
          <p>Plan {plan.planHash.slice(0, 18)}…</p>
          <dl className="grid gap-1">
            <div className="flex justify-between"><dt>Price</dt><dd><Money base={plan.economics.gross!} /></dd></div>
            <div className="flex justify-between"><dt>Provider cost (planned / worst case)</dt><dd><Money base={plan.economics.providerCost!} /> / <Money base={plan.economics.worstCaseProviderCost!} /></dd></div>
            <div className="flex justify-between"><dt>Platform fee</dt><dd><Money base={plan.economics.fee!} /></dd></div>
            <div className="flex justify-between"><dt>Merchant net</dt><dd><Money base={plan.economics.merchantNet!} /></dd></div>
            <div className="flex justify-between"><dt>Refundable if the workflow fails</dt><dd><Money base={plan.economics.refundableIfFailed!} /></dd></div>
          </dl>
          <ul className="grid gap-1">
            {plan.selections.map((s) => (
              <li key={s.nodeId}>{s.nodeId}: <Money base={s.primaryAmount} /> {s.fallback ? "· fallback ready" : "· no fallback within budget"}</li>
            ))}
          </ul>
          {plan.rejected.length ? <p className="text-muted">Rejected quotes: {plan.rejected.map((r) => `${r.nodeId}: ${r.reason}`).join("; ")}</p> : null}
          <PhaseRail phase={phase} detail={detail} />
          <Button disabled={!token || phase === "submitted" || phase === "awaiting_signature" || phase === "confirmed"} loading={phase === "submitted" || phase === "awaiting_signature"} loadingState="sending" onClick={() => void fund()}>Approve and fund escrow</Button>
        </div>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
    </section>
  );
}
