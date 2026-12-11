"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { formatUnits, type Address } from "viem";
import { api, errorText } from "@/lib/http";

const endpoint = "/api/v1/agent-pay";
const labels: Record<string, string> = {
  pending_payment: "Awaiting payment", pending: "Delivery pending", delivering: "Delivery in progress",
  delivered: "Delivered", retryable_failed: "Delivery failed", terminal_failed: "Delivery needs support",
};
type Purchase = {
  id: string; serviceId: string; amount: string; status: string;
  candidateTxHash: string | null; explorer: string | null; deliveryState: string;
};

function PurchaseRow({ purchase, onChange }: { purchase: Purchase; onChange: () => void }) {
  const [hash, setHash] = useState("");
  const action = useMutation({
    mutationFn: async (mode: "verify" | "delivery") => {
      if (mode === "delivery") {
        return api<{ status: string }>(`${endpoint}/delivery/${purchase.id}`, { method: "POST" });
      }
      return api<{ status: string }>(`${endpoint}/verify`, {
        method: "POST",
        body: JSON.stringify({ quoteId: purchase.id, txHash: hash.trim() || undefined }),
      });
    },
    onSettled: onChange,
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!action.isPending) action.mutate("verify");
  }

  const canRetry = ["pending", "retryable_failed", "delivering"].includes(purchase.deliveryState);
  return <li className="grid gap-2 rounded-lg border border-line p-3">
    <p className="font-semibold">{purchase.serviceId === "bitcoin-market" ? "Bitcoin market data" : "Document fingerprint"} · {formatUnits(BigInt(purchase.amount), 6)} tUSD8</p>
    <p className="text-sm text-muted">
      {purchase.status === "verified" ? `Payment confirmed · ${labels[purchase.deliveryState] ?? purchase.deliveryState}` : purchase.status}
    </p>
    {purchase.explorer ? <a className="text-sm underline" href={purchase.explorer} target="_blank" rel="noreferrer">View transaction receipt</a> : null}
    {canRetry ? <button className="btn btn-ghost btn-small justify-self-start" type="button" disabled={action.isPending} onClick={() => action.mutate("delivery")}>Retry service delivery</button> : null}
    {["confirming", "prepared", "expired"].includes(purchase.status) ? <form className="grid gap-2" onSubmit={submit}>
      <label className="grid gap-1 text-sm">Transaction hash
        <input
          className="input font-mono" value={hash} onChange={(event) => setHash(event.target.value)}
          placeholder={purchase.candidateTxHash ?? "0x…"} maxLength={66} spellCheck={false}
          pattern="0x[0-9a-fA-F]{64}" required={!purchase.candidateTxHash}
        />
      </label>
      <button className="btn btn-ghost btn-small justify-self-start" type="submit" disabled={action.isPending}>Check confirmation</button>
    </form> : null}
    {action.isPending ? <p role="status" className="text-sm">Checking…</p> : null}
    {action.isError ? <p role="alert" className="text-sm">{errorText(action.error)}</p> : null}
    {action.data?.status === "confirming" ? <p role="status" className="text-sm">The transaction is awaiting verification on Aevum.</p> : null}
  </li>;
}

export function PurchaseHistory({ owner }: { owner: Address }) {
  const history = useQuery({
    queryKey: ["agent-pay", "history", owner], retry: false,
    queryFn: async () => {
      const data = await api<{ owner: string; quotes: Purchase[] }>(`${endpoint}/quotes`);
      if (data.owner.toLowerCase() !== owner.toLowerCase()) throw new Error("Wallet session changed");
      return data.quotes;
    },
  });
  return <section className="card grid gap-3 p-5" aria-label="Agent Pay purchases">
    <h2 className="font-display text-xl">Purchases and receipts</h2>
    <p className="text-sm text-muted">Check a submitted payment or retry delivery using the original quote.</p>
    {history.isPending ? <p role="status" className="text-sm">Loading purchases…</p>
      : history.isError ? <p role="alert" className="text-sm">Purchase history is unavailable for this wallet.</p>
        : history.data.length ? <ul className="grid gap-2">
          {history.data.map((purchase) => <PurchaseRow key={purchase.id} purchase={purchase} onChange={() => { void history.refetch(); }} />)}
        </ul> : <p className="text-sm text-muted">No quotes for this owner wallet yet.</p>}
  </section>;
}
