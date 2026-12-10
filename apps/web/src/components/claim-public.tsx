"use client";

import { useEffect, useState } from "react";
import { useAccount } from "wagmi";
import { writeContract } from "wagmi/actions";
import { claimAbi } from "@settlark/chain";
import type { Hex } from "viem";
import { PublicFrame } from "@/components/public-frame";
import { ErrorState, LoadingBlock, Money } from "@/components/ui";
import { asAddress, asBytes32 } from "@/lib/address";
import { errorText } from "@/lib/http";
import { formatWhen, shortAddress } from "@/lib/money";
import { useApiQuery, useAppConfig } from "@/lib/queries";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { Loader } from "./settlark-mark";

type ClaimRecord = {
  claimKey: string;
  recipient: string;
  amount: string;
  expiry: string;
  status: string;
};

export function ClaimPublic({ id }: { id: string }) {
  const config = useAppConfig();
  const claim = useApiQuery<ClaimRecord>(["public-claim", id], `/api/v1/public/claims/${id}`);
  const { isConnected, address } = useAccount();
  const [secret, setSecret] = useState<Hex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tx, setTx] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const value = window.location.hash.replace(/^#/, "");
    setSecret(asBytes32(value));
  }, []);
  const claimContract = asAddress(config.data?.contracts.claim);
  const chainId = knownChainId(config.data?.chainId);
  const claimKey = asBytes32(claim.data?.claimKey);
  const canClaim = Boolean(claimContract && claimKey && secret && chainId && isConnected && address && claim.data && address.toLowerCase() === claim.data.recipient.toLowerCase());

  async function submit() {
    if (!claimContract || !claimKey || !secret || !chainId) return;
    setBusy(true);
    setError(null);
    try {
      const hash = await writeContract(wagmiConfig, {
        address: claimContract,
        abi: claimAbi,
        functionName: "claim",
        args: [claimKey, secret],
        chainId,
      });
      setTx(hash);
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PublicFrame>
      <h1 className="font-display text-4xl">Claim</h1>
      <p className="mt-3 text-sm text-muted">
        Recipient-bound only. The secret stays in the address fragment and is not sent to SETTLARK. Bearer claims are unavailable.
      </p>
      {config.isLoading || claim.isLoading ? <div className="mt-6"><LoadingBlock label="Loading claim" /></div> : null}
      {config.isError ? <div className="mt-6"><ErrorState message={errorText(config.error)} onRetry={() => void config.refetch()} /></div> : null}
      {claim.isError ? <div className="mt-6"><ErrorState message={errorText(claim.error)} onRetry={() => void claim.refetch()} /></div> : null}
      {claim.data ? (
        <div className="mt-6 grid gap-3">
          <p className="text-sm">Amount <Money base={claim.data.amount} /> to {shortAddress(claim.data.recipient)}. Expires {formatWhen(claim.data.expiry)}.</p>
          <p className="text-sm">{secret ? "A secret fragment is present in this browser. It was not submitted to the API." : "This link has no bytes32 secret fragment."}</p>
          {!claimContract ? <p className="text-sm text-danger">Contract not deployed</p> : null}
          {isConnected && address && address.toLowerCase() !== claim.data.recipient.toLowerCase() ? (
            <p className="text-sm text-danger">The connected wallet is not the committed recipient.</p>
          ) : null}
          <button type="button" className="btn btn-primary" disabled={!canClaim || busy} onClick={() => void submit()}>
            {busy ? <Loader size={20} state="receiving" label="Waiting for wallet" /> : null}
            {busy ? "Waiting for wallet" : "Claim"}
          </button>
          {tx ? <p className="break-all text-sm">Submitted {tx}. The contract rejects a wrong recipient, a used secret, or an unfunded claim.</p> : null}
          {error ? <p className="text-sm text-danger">{error}</p> : null}
        </div>
      ) : null}
    </PublicFrame>
  );
}
