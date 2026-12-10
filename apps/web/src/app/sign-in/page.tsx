"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useAccount, useChainId, useSignMessage } from "wagmi";
import { ChainPanel } from "@/components/chain-panel";
import { Identicon } from "@/components/identity";
import { Wordmark } from "@/components/logo";
import { SettlarkMark } from "@/components/settlark-mark";
import { ThemeToggle } from "@/components/theme-toggle";
import { WalletPicker } from "@/components/wallet-picker";
import { Alert, Button } from "@/components/ui";
import { api, errorText } from "@/lib/http";
import { useAppConfig } from "@/lib/queries";
import type { Me } from "@/lib/types";
import { Loader } from "@/components/settlark-mark";

function nextPath(): string {
  if (typeof window === "undefined") return "/app";
  const next = new URLSearchParams(window.location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/app";
}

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
  const wrongChain = Boolean(isConnected && target && chainId !== target);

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
      router.push(nextPath());
    } catch (reason) {
      setPhase("idle");
      setError(errorText(reason));
    }
  }

  const busy = phase !== "idle";
  return (
    <div className="min-h-[calc(100vh-2.5rem)]">
      <header className="mx-auto flex max-w-page items-center justify-between px-4 py-5">
        <Wordmark />
        <ThemeToggle />
      </header>
      <main id="content" className="mx-auto grid max-w-page items-center gap-10 px-4 pb-16 pt-4 lg:grid-cols-2">
        <section>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-emerald">Wallet sign-in</p>
          <h1 className="mt-3 font-display text-5xl leading-[1.05]">Your wallet is your account.</h1>
          <p className="mt-4 max-w-md text-muted">No email, no password, no one-time codes. Connect a wallet, sign one message, and you’re at your desk. Then claim an @name so people can bill and pay you by it.</p>
          <ol className="mt-6 grid max-w-md gap-3 text-sm">
            {[
              ["Connect", "Pick the extension you want. We never guess."],
              ["Sign", "One message proves the wallet is yours. It does not move tokens."],
              ["Get paid", "Send invoices to @names or 0x addresses on Aevum testnet."],
            ].map(([title, body], index) => (
              <li key={title} className="flex gap-3">
                <span className="grid h-7 w-7 shrink-0 place-content-center rounded-full border border-ink text-xs font-bold">{index + 1}</span>
                <span><strong>{title}.</strong> <span className="text-muted">{body}</span></span>
              </li>
            ))}
          </ol>
        </section>
        <section className="slip grid gap-4 p-6" aria-labelledby="signin-h">
          <div className="flex items-center gap-3">
            <SettlarkMark size={44} state={busy ? "loading" : isConnected ? "receiving" : "idle"} iterations={isConnected && !busy ? 2 : undefined} />
            <h2 id="signin-h" className="font-display text-3xl">Sign in</h2>
          </div>
          {isConnected && address ? (
            <div className="flex items-center gap-3 rounded-xl bg-raised p-3">
              <Identicon address={address} size={36} />
              <div className="min-w-0">
                <p className="text-sm font-medium">Wallet connected</p>
                <p className="truncate font-mono text-xs text-muted">{address}</p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted">Step 1: connect the wallet you want to use.</p>
          )}
          {wrongChain ? <ChainPanel targetChainId={target} /> : null}
          {!isConnected ? (
            <WalletPicker />
          ) : (
            <Button disabled={busy || wrongChain} aria-busy={busy} onClick={() => void signIn()}>
              {busy ? <Loader size={20} label={phase === "verifying" ? "Verifying" : "Preparing sign-in"} /> : null}
              {phase === "challenge" ? "Preparing message" : phase === "signing" ? "Confirm in your wallet" : phase === "verifying" ? "Verifying" : "Sign in with wallet"}
            </Button>
          )}
          {error ? <Alert>{error}</Alert> : null}
          <p className="text-xs text-muted">Aevum testnet (chain 44005). Tokens here have no cash value.</p>
        </section>
      </main>
    </div>
  );
}
