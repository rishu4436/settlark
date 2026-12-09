"use client";

import { useState } from "react";
import { useSwitchChain } from "wagmi";
import { addAevumChain } from "@/lib/address";
import { errorText } from "@/lib/http";
import { Alert, Button } from "./ui";

export function ChainPanel({ targetChainId }: { targetChainId?: number }) {
  const { switchChain, isPending } = useSwitchChain();
  const [error, setError] = useState<string | null>(null);

  async function add() {
    setError(null);
    try {
      await addAevumChain();
    } catch (reason) {
      setError(errorText(reason));
    }
  }

  return (
    <section className="card p-4">
      <h2 className="font-display text-2xl">Add Aevum</h2>
      <dl className="mt-3 grid gap-2 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-muted">Chain ID</dt>
          <dd className="num">44005</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted">RPC</dt>
          <dd className="break-all text-right">https://rpc-test.qday.info</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted">Symbol</dt>
          <dd>tQDAY</dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-muted">Explorer</dt>
          <dd className="break-all text-right">https://explorer-test.qday.info</dd>
        </div>
      </dl>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => void add()}>Add Aevum testnet</Button>
        {targetChainId ? (
          <Button
            variant="ghost"
            disabled={isPending}
            onClick={() => {
              setError(null);
              switchChain(
                { chainId: targetChainId },
                { onError: (reason) => setError(errorText(reason)) },
              );
            }}
          >
            Switch to chain {targetChainId}
          </Button>
        ) : null}
      </div>
      {error ? (
        <div className="mt-3">
          <Alert>{error}</Alert>
        </div>
      ) : null}
    </section>
  );
}
