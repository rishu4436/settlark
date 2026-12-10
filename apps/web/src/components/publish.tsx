"use client";

import { checkoutAbi, paymentIdOf } from "@settlark/chain";
import { useState } from "react";
import type { Address, Hex } from "viem";
import { useAccount, useChainId, useReadContract, useSwitchChain } from "wagmi";
import { readContract, simulateContract, writeContract } from "wagmi/actions";
import { WalletPicker } from "./wallet-picker";
import { Alert } from "./ui";
import { OPEN_PAYER, addAevumChain, asAddress, asBytes32 } from "@/lib/address";
import { api, errorText } from "@/lib/http";
import { clearPending, savePending, TxStillPending, txErrorText, waitForOutcome } from "@/lib/tx";
import { useAppConfig } from "@/lib/queries";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { Loader } from "./settlark-mark";

export type Publishable = {
  id?: string;
  paymentId: string | null;
  paymentRef: string | null;
  termsHash: string | null;
  amount: string;
  publishExpiry: string;
  creator: string;
  /** Payer wallet the invoice is bound to on chain; OPEN_PAYER (or absent) = anyone with the link. */
  expectedPayer?: string | null;
};

const ZERO = "0x0000000000000000000000000000000000000000";

/** Reads the Checkout contract's record for a payment id. registered=false means the creator has not published it. */
export function useOnchainInvoice(paymentId: string | null | undefined) {
  const config = useAppConfig();
  const checkout = asAddress(config.data?.contracts.checkout);
  const id = asBytes32(paymentId);
  const chainId = knownChainId(config.data?.chainId);
  const read = useReadContract({ address: checkout ?? undefined, abi: checkoutAbi, functionName: "invoices", args: id ? [id] : undefined, chainId, query: { enabled: Boolean(checkout && id && chainId), refetchInterval: (q) => {
    const row = q.state.data as readonly unknown[] | undefined;
    // Poll until registered, then keep a slow poll while it is still open (paid/cancelled are terminal).
    if (!row || row[0] === ZERO) return 8000;
    return row[6] || row[7] ? false : 15000;
  } } });
  const row = read.data as readonly [string, string, bigint, bigint, string, string, boolean, boolean] | undefined;
  return {
    loading: read.isLoading,
    error: read.error,
    registered: row ? row[0] !== ZERO : undefined,
    /** null = anyone may pay; otherwise the only wallet the contract accepts. */
    expectedPayer: row ? (row[1] === ZERO ? null : row[1]) : undefined,
    payer: row && row[6] ? row[5] : null,
    paid: row ? row[6] : undefined,
    cancelled: row ? row[7] : undefined,
    expiry: row ? row[3] : undefined,
    refetch: read.refetch,
  };
}

export type PublishPhase = "idle" | "signing" | "mining" | "verifying" | "done" | "failed";

type SyncBody = { invoice: { status: string; lastSyncError: string | null }; note: string | null };

async function syncUntil(id: string, wanted: string[], attempts = 15, delayMs = 4000): Promise<SyncBody> {
  let last: SyncBody | null = null;
  for (let i = 0; i < attempts; i++) {
    last = await api<SyncBody>(`/api/v1/invoices/${id}/sync`, { method: "POST", body: "{}" });
    if (wanted.includes(last.invoice.status)) return last;
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return last!;
}

/**
 * Creator signs Checkout.create(...) so the terms exist on chain and the payer can pay them. The invoice is bound to
 * the named payer wallet on chain (expectedPayer), the call is simulated before the wallet opens, the tx hash is
 * reported (publishing) so a refresh can recover, and SETTLARK reads the terms back before calling it sent.
 */
export function usePublish() {
  const config = useAppConfig();
  const { address } = useAccount();
  const [phase, setPhase] = useState<PublishPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<Hex | null>(null);

  async function publish(item: Publishable): Promise<Hex | "already" | null> {
    const checkout = asAddress(config.data?.contracts.checkout);
    const target = knownChainId(config.data?.chainId);
    const id = asBytes32(item.paymentId);
    const ref = asBytes32(item.paymentRef);
    const terms = asBytes32(item.termsHash);
    const payerBinding = (asAddress(item.expectedPayer) ?? OPEN_PAYER) as Address;
    setError(null);
    if (!checkout || !target || !id || !ref || !terms) {
      setError("This invoice is missing on-chain terms.");
      setPhase("failed");
      return null;
    }
    if (!address || address.toLowerCase() !== item.creator.toLowerCase()) {
      setError("Connect the wallet you signed in with to send this invoice.");
      setPhase("failed");
      return null;
    }
    // The contract derives the id from (chain, checkout, sender, ref); refuse to sign anything that would not match.
    if (paymentIdOf(target, checkout, address, ref).toLowerCase() !== id.toLowerCase()) {
      setError("This wallet would publish a different payment id.");
      setPhase("failed");
      return null;
    }
    try {
      // Idempotent: if an earlier attempt already landed (e.g. the tab closed mid-way), just confirm it.
      const existing = (await readContract(wagmiConfig, { address: checkout, abi: checkoutAbi, functionName: "invoices", args: [id], chainId: target })) as readonly [string, ...unknown[]];
      if (existing[0] !== ZERO) {
        if (item.id) {
          setPhase("verifying");
          const synced = await syncUntil(item.id, ["issued", "paid", "cancelled"], 3, 2000);
          if (synced.invoice.lastSyncError) throw new Error(synced.invoice.lastSyncError);
        }
        setPhase("done");
        return "already";
      }
      setPhase("signing");
      const args = [ref, payerBinding, BigInt(item.amount), BigInt(item.publishExpiry), terms] as const;
      // Dry-run first so a bad call fails here, with a clear reason, instead of in the wallet or on chain.
      const sim = await simulateContract(wagmiConfig, { address: checkout, abi: checkoutAbi, functionName: "create", args, account: address, chainId: target });
      const tx = await writeContract(wagmiConfig, sim.request);
      setHash(tx);
      if (item.id) {
        savePending(`publish:${item.id}`, { hash: tx, kind: "publish", at: Date.now() });
        await api(`/api/v1/invoices/${item.id}/publishing`, { method: "POST", body: JSON.stringify({ txHash: tx }) }).catch(() => null);
      }
      setPhase("mining");
      const outcome = await waitForOutcome(tx, target);
      if (outcome.hash !== tx) setHash(outcome.hash);
      if (outcome.status !== "success") throw new Error("The network rejected the publish transaction. Nothing was registered; you can try again.");
      if (item.id) {
        setPhase("verifying");
        const synced = await syncUntil(item.id, ["issued", "paid", "cancelled"]);
        if (synced.invoice.status !== "issued" && synced.invoice.status !== "paid") throw new Error(synced.invoice.lastSyncError ?? synced.note ?? "SETTLARK could not confirm the terms on chain yet. Refresh in a minute.");
        clearPending(`publish:${item.id}`);
      }
      setPhase("done");
      return outcome.hash;
    } catch (reason) {
      setError(reason instanceof TxStillPending ? reason.message : txErrorText(reason, "Could not publish"));
      setPhase("failed");
      return null;
    }
  }

  return { publish, phase, error, hash };
}

export type CancelPhase = "idle" | "signing" | "mining" | "confirming" | "done" | "failed";

/** Creator cancels on chain (Checkout.cancel); SETTLARK marks it cancelled only after the Cancelled state is final. */
export function useOnchainCancel() {
  const config = useAppConfig();
  const { address } = useAccount();
  const [phase, setPhase] = useState<CancelPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<Hex | null>(null);

  async function cancel(item: { id: string; paymentId: string | null; creator: string }): Promise<boolean> {
    const checkout = asAddress(config.data?.contracts.checkout);
    const target = knownChainId(config.data?.chainId);
    const id = asBytes32(item.paymentId);
    setError(null);
    if (!checkout || !target || !id || !address) {
      setError("Connect the wallet that sent this invoice.");
      setPhase("failed");
      return false;
    }
    if (address.toLowerCase() !== item.creator.toLowerCase()) {
      setError("Only the wallet that sent this invoice can cancel it. Switch accounts in your wallet.");
      setPhase("failed");
      return false;
    }
    try {
      setPhase("signing");
      const sim = await simulateContract(wagmiConfig, { address: checkout, abi: checkoutAbi, functionName: "cancel", args: [id], account: address, chainId: target });
      const tx = await writeContract(wagmiConfig, sim.request);
      setHash(tx);
      savePending(`cancel:${item.id}`, { hash: tx, kind: "cancel", at: Date.now() });
      await api(`/api/v1/invoices/${item.id}/cancelling`, { method: "POST", body: JSON.stringify({ txHash: tx }) }).catch(() => null);
      setPhase("mining");
      const outcome = await waitForOutcome(tx, target);
      if (outcome.hash !== tx) setHash(outcome.hash);
      if (outcome.status !== "success") throw new Error("The cancel transaction failed. The invoice is still payable.");
      setPhase("confirming");
      // Final after 5 blocks: until then the invoice shows "Cancelling…".
      const synced = await syncUntil(item.id, ["cancelled", "paid"], 30, 4000);
      clearPending(`cancel:${item.id}`);
      if (synced.invoice.status === "paid") throw new Error("A payment landed before the cancellation. The invoice is paid.");
      if (synced.invoice.status !== "cancelled") throw new Error("Cancelled on chain; SETTLARK is still waiting for confirmations. Refresh shortly.");
      setPhase("done");
      return true;
    } catch (reason) {
      setError(reason instanceof TxStillPending ? reason.message : txErrorText(reason, "Could not cancel"));
      setPhase("failed");
      return false;
    }
  }

  return { cancel, phase, error, hash };
}

/** Wallet readiness for the signed-in creator: connected, same address, right chain. Renders the fix when not. */
export function useWalletReady(expected: string | null | undefined) {
  const config = useAppConfig();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const target = config.data?.chainId;
  const sameWallet = Boolean(address && expected && address.toLowerCase() === expected.toLowerCase());
  const rightChain = Boolean(target && chainId === target);
  return { isConnected, sameWallet, rightChain, ready: isConnected && sameWallet && rightChain, address, target };
}

export function WalletFix({ expected }: { expected: string | null | undefined }) {
  const state = useWalletReady(expected);
  const { switchChainAsync } = useSwitchChain();
  const [error, setError] = useState<string | null>(null);
  if (state.ready) return null;
  return (
    <div className="grid gap-2 rounded-xl border border-dashed border-line p-3 text-sm">
      {!state.isConnected ? (
        <>
          <p className="text-muted">Sending asks your wallet to publish the invoice terms on Aevum. Connect it first.</p>
          <WalletPicker label="Connect wallet to send" />
        </>
      ) : !state.sameWallet ? (
        <p className="text-danger">The connected wallet ({state.address?.slice(0, 6)}…{state.address?.slice(-4)}) is not the one you signed in with. Switch accounts in your wallet.</p>
      ) : (
        <button
          type="button"
          className="btn btn-ghost btn-small justify-self-start"
          onClick={() => {
            setError(null);
            void switchChainAsync({ chainId: knownChainId(state.target)! }).catch(() => addAevumChain().catch((e) => setError(errorText(e))));
          }}
        >
          Switch to Aevum testnet
        </button>
      )}
      {error ? <Alert>{error}</Alert> : null}
    </div>
  );
}

export function PublishButton({ item, onDone, label = "Publish on-chain" }: { item: Publishable; onDone: (hash: Hex | "already") => void; label?: string }) {
  const { publish, phase, error, hash } = usePublish();
  const state = useWalletReady(item.creator);
  return (
    <div className="grid gap-2">
      <WalletFix expected={item.creator} />
      <button
        type="button"
        className="btn btn-primary"
        disabled={!state.ready || phase === "signing" || phase === "mining" || phase === "verifying"}
        onClick={() => void publish(item).then((h) => h && onDone(h))}
      >
        {phase === "signing" || phase === "mining" || phase === "verifying" ? <Loader size={20} state={phase === "signing" ? "loading" : "sending"} label={phase === "signing" ? "Confirm in your wallet" : "Publishing"} /> : null}
        {phase === "signing" ? "Confirm in your wallet…" : phase === "mining" ? "Publishing…" : phase === "verifying" ? "Checking the chain…" : label}
      </button>
      {hash ? <a className="break-all font-mono text-xs text-teal underline" href={`https://explorer-test.qday.info/tx/${hash}`} target="_blank" rel="noreferrer">{hash}</a> : null}
      {error ? <Alert>{error}</Alert> : null}
    </div>
  );
}
