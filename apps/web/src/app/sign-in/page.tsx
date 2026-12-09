"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAccount, useChainId, useSignMessage } from "wagmi";
import { ChainPanel } from "@/components/chain-panel";
import { WalletPicker } from "@/components/wallet-picker";
import { PublicFrame } from "@/components/public-frame";
import { Alert, Button } from "@/components/ui";
import { api, errorText } from "@/lib/http";
import { useAppConfig } from "@/lib/queries";
import type { Me } from "@/lib/types";

export default function SignInPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const config = useAppConfig();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { signMessageAsync } = useSignMessage();
  const [phase, setPhase] = useState<"idle" | "challenge" | "signing" | "verifying">("idle");
  const [error, setError] = useState<string | null>(null);
  const target = config.data?.chainId;

  async function signIn() {
    if (!address) return;
    setError(null);
    try {
      setPhase("challenge");
      const challenge = await api<{ message: string }>("/api/v1/auth/challenge", {
        method: "POST",
        body: JSON.stringify({ address, chainId }),
      });
      setPhase("signing");
      const signature = await signMessageAsync({ message: challenge.message });
      setPhase("verifying");
      const me = await api<Me>("/api/v1/auth/verify", {
        method: "POST",
        body: JSON.stringify({ message: challenge.message, signature }),
      });
      queryClient.setQueryData(["me"], me);
      router.push("/app");
    } catch (reason) {
      setPhase("idle");
      setError(errorText(reason));
    }
  }

  const busy = phase !== "idle";
  return (
    <PublicFrame>
      <h1 className="font-display text-4xl">Sign in</h1>
      <p className="mt-3 text-sm text-muted">SIWE asks you to sign a session message. The message says it does not move tokens. That is true of this step. Payments are a separate signature.</p>
      <div className="mt-6 grid gap-4">
        <ChainPanel targetChainId={target} />
        <section className="card grid gap-3 p-4">
          <p className="text-sm text-muted">{isConnected && address ? `Connected ${address}` : "Wallet disconnected."}</p>
          {isConnected && target && chainId !== target ? <p className="text-sm">Wrong chain. The app is configured for chain {target}.</p> : null}
          {!isConnected ? (
            <WalletPicker />
          ) : (
            <Button disabled={busy} aria-busy={busy} onClick={() => void signIn()}>
              {phase === "challenge" ? "Requesting challenge" : phase === "signing" ? "Awaiting signature" : phase === "verifying" ? "Verifying" : "Sign in with wallet"}
            </Button>
          )}
          {error ? <Alert>{error}</Alert> : null}
        </section>
      </div>
    </PublicFrame>
  );
}
