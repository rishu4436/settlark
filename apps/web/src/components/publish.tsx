"use client";

import { checkoutAbi, paymentIdOf } from "@settlark/chain";
import { useState } from "react";
import type { Hex } from "viem";
import { useAccount, useChainId, useReadContract, useSwitchChain } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { WalletPicker } from "./wallet-picker";
import { Alert } from "./ui";
import { OPEN_PAYER, addAevumChain, asAddress, asBytes32 } from "@/lib/address";
import { errorText } from "@/lib/http";
import { useAppConfig } from "@/lib/queries";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { Loader } from "./settlark-mark";

export type Publishable = {
  paymentId: string | null;
  paymentRef: string | null;
  termsHash: string | null;
  amount: string;
  publishExpiry: string;
  creator: string;
};

const ZERO = "0x0000000000000000000000000000000000000000";

/** Reads the Checkout contract's record for a payment id. registered=false means the creator has not published it. */
export function useOnchainInvoice(paymentId: string | null | undefined) {
  const config = useAppConfig();
  const checkout = asAddress(config.data?.contracts.checkout);
  const id = asBytes32(paymentId);
  const chainId = knownChainId(config.data?.chainId);
  const read = useReadContract({ address: checkout ?? undefined, abi: checkoutAbi, functionName: "invoices", args: id ? [id] : undefined, chainId, query: { enabled: Boolean(checkout && id && chainId), refetchInterval: (q) => (q.state.data && (q.state.data as readonly unknown[])[0] !== ZERO ? false : 8000) } });
  const row = read.data as readonly [string, string, bigint, bigint, string, string, boolean, boolean] | undefined;
  return {
    loading: read.isLoading,
    error: read.error,
    registered: row ? row[0] !== ZERO : undefined,
    paid: row ? row[6] : undefined,
    cancelled: row ? row[7] : undefined,
    expiry: row ? row[3] : undefined,
    refetch: read.refetch,
  };
}

export type PublishPhase = "idle" | "signing" | "mining" | "done" | "failed";

/** Creator signs Checkout.create(...) so the terms exist on chain and the payer can pay them. */
export function usePublish() {
  const config = useAppConfig();
  const { address } = useAccount();
  const [phase, setPhase] = useState<PublishPhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<Hex | null>(null);

  async function publish(item: Publishable): Promise<Hex | null> {
    const checkout = asAddress(config.data?.contracts.checkout);
    const target = knownChainId(config.data?.chainId);
    const id = asBytes32(item.paymentId);
    const ref = asBytes32(item.paymentRef);
    const terms = asBytes32(item.termsHash);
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
      setPhase("signing");
      const tx = await writeContract(wagmiConfig, {
        address: checkout,
        abi: checkoutAbi,
        functionName: "create",
        args: [ref, OPEN_PAYER, BigInt(item.amount), BigInt(item.publishExpiry), terms],
        chainId: target,
      });
      setHash(tx);
      setPhase("mining");
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash: tx, chainId: target });
      if (receipt.status !== "success") throw new Error("The network rejected the transaction.");
      setPhase("done");
      return tx;
    } catch (reason) {
      setError(errorText(reason).split("\n")[0] ?? "Could not publish");
      setPhase("failed");
      return null;
    }
  }

  return { publish, phase, error, hash };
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

export function PublishButton({ item, onDone, label = "Publish on-chain" }: { item: Publishable; onDone: (hash: Hex) => void; label?: string }) {
  const { publish, phase, error, hash } = usePublish();
  const state = useWalletReady(item.creator);
  return (
    <div className="grid gap-2">
      <WalletFix expected={item.creator} />
      <button
        type="button"
        className="btn btn-primary"
        disabled={!state.ready || phase === "signing" || phase === "mining"}
        onClick={() => void publish(item).then((h) => h && onDone(h))}
      >
        {phase === "signing" || phase === "mining" ? <Loader size={20} state={phase === "mining" ? "sending" : "loading"} label={phase === "mining" ? "Publishing" : "Confirm in your wallet"} /> : null}
        {phase === "signing" ? "Confirm in your wallet…" : phase === "mining" ? "Publishing…" : label}
      </button>
      {hash ? <a className="break-all font-mono text-xs text-teal underline" href={`https://explorer-test.qday.info/tx/${hash}`} target="_blank" rel="noreferrer">{hash}</a> : null}
      {error ? <Alert>{error}</Alert> : null}
    </div>
  );
}
