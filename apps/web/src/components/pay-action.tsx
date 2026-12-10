"use client";

import { checkoutAbi, erc20Abi, explorerTx } from "@settlark/chain";
import { useEffect, useState } from "react";
import { useAccount, useChainId, useReadContract } from "wagmi";
import { WalletPicker } from "@/components/wallet-picker";
import { readContract, simulateContract, writeContract } from "wagmi/actions";
import { TxStillPending, txErrorText, waitForOutcome } from "@/lib/tx";
import type { Hex } from "viem";
import { asAddress, asBytes32 } from "@/lib/address";
import { api, errorText, isPaymentConfirmed, type ConfirmBody } from "@/lib/http";
import { useAppConfig } from "@/lib/queries";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { ChainPanel } from "./chain-panel";
import { ConfirmBar } from "./settlement-bars";
import { Alert, Button, ErrorState, LoadingBlock, PhaseRail, TxLink, type WalletPhase } from "./ui";

export function PayAction({
  kind,
  id,
  paymentId,
  merchant,
  termsHash,
  amount,
  apiToken,
  checkoutAddress,
  alreadyConfirmed,
}: {
  kind: "invoice" | "checkout";
  id: string;
  paymentId: string | null;
  merchant: string;
  termsHash: string | null;
  amount: string;
  apiToken?: string | null;
  checkoutAddress: string | null;
  alreadyConfirmed?: boolean;
}) {
  const config = useAppConfig();
  const { address, isConnected } = useAccount();
  const walletChain = useChainId();
  
  const checkout = asAddress(checkoutAddress);
  const onchainToken = useReadContract({
    address: checkout ?? undefined,
    abi: checkoutAbi,
    functionName: "token",
    query: { enabled: Boolean(checkout) },
  });
  const [phase, setPhase] = useState<WalletPhase>(alreadyConfirmed ? "confirmed" : "idle");
  const [detail, setDetail] = useState<string | undefined>(alreadyConfirmed ? "SETTLARK already recorded this payment." : undefined);
  const [txHash, setTxHash] = useState<Hex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollKey, setPollKey] = useState(0);

  const configuredChain = config.data?.chainId;
  const targetChain = configuredChain === 44005 || configuredChain === 31337 || configuredChain === 440050 ? configuredChain : undefined;
  const wrongChain = Boolean(isConnected && targetChain && walletChain !== targetChain);
  const payment = asBytes32(paymentId);
  const payee = asAddress(merchant);
  const terms = asBytes32(termsHash);
  const token = asAddress(onchainToken.data);
  const baseAmount = /^\d+$/.test(amount) ? BigInt(amount) : null;

  useEffect(() => {
    if (phase !== "confirming" || !txHash) return;
    let stopped = false;
    let attempts = 0;
    const tick = async () => {
      if (stopped) return;
      attempts += 1;
      try {
        const body = await api<ConfirmBody>("/api/v1/payments/confirm", {
          method: "POST",
          body: JSON.stringify({ kind, id, txHash }),
        });
        if (stopped) return;
        if (isPaymentConfirmed(body)) {
          setPhase("confirmed");
          setDetail(body.explorer ? "SETTLARK verified this payment." : "SETTLARK verified this payment.");
          return;
        }
        const progress = body.confirmations ? `${body.confirmations} of ${body.required ?? "5"} confirmations.` : "Waiting for SETTLARK to verify the receipt.";
        setDetail(`${progress} A payment is not confirmed until the API says so.`);
      } catch (reason) {
        if (stopped) return;
        setPhase("failed");
        setDetail(errorText(reason));
        setError(errorText(reason));
        return;
      }
      if (attempts < 8) window.setTimeout(() => void tick(), 8000);
    };
    void tick();
    return () => {
      stopped = true;
    };
  }, [phase, txHash, kind, id, pollKey]);

  if (config.isLoading) return <LoadingBlock label="Loading network configuration" />;
  if (config.isError) return <ErrorState message={errorText(config.error)} onRetry={() => void config.refetch()} />;

  const shownPhase: WalletPhase = !isConnected ? "disconnected" : wrongChain ? "wrong_chain" : phase;
  const canPay = Boolean(checkout && payment && payee && terms && token && baseAmount && isConnected && !wrongChain && phase !== "confirmed" && phase !== "awaiting_signature" && phase !== "submitted" && phase !== "confirming");

  async function pay() {
    if (!checkout || !payment || !payee || !terms || !token || !baseAmount || !address) return;
    setError(null);
    try {
      const allowance = await readContract(wagmiConfig, {
        address: token,
        abi: erc20Abi,
        functionName: "allowance",
        args: [address, checkout],
      });
      if (allowance < baseAmount) {
        setPhase("awaiting_signature");
        setDetail("Approve the exact tUSD8 amount. SETTLARK does not sign for you.");
        const approveHash = await writeContract(wagmiConfig, {
          address: token,
          abi: erc20Abi,
          functionName: "approve",
          args: [checkout, baseAmount],
          chainId: knownChainId(targetChain),
        });
        setPhase("submitted");
        setTxHash(approveHash);
        setDetail("Approval submitted. Waiting for the receipt before pay.");
        const approved = await waitForOutcome(approveHash, knownChainId(targetChain));
        if (approved.status !== "success") throw new Error("The allowance transaction failed on chain. Nothing was paid.");
      }
      setPhase("awaiting_signature");
      setDetail("Sign the checkout pay call.");
      // Simulate first: a cancelled, paid, expired or wrong-wallet payment fails here with a clear reason.
      const sim = await simulateContract(wagmiConfig, {
        address: checkout,
        abi: checkoutAbi,
        functionName: "pay",
        // pay() re-checks merchant, amount and terms on chain, so the payer cannot be switched to other terms.
        args: [payment, payee!, baseAmount, terms!],
        account: address,
        chainId: knownChainId(targetChain),
      });
      const hash = await writeContract(wagmiConfig, sim.request);
      setTxHash(hash);
      setPhase("submitted");
      setDetail("Payment submitted. Waiting for the receipt, then SETTLARK verification.");
      const outcome = await waitForOutcome(hash, knownChainId(targetChain));
      if (outcome.status !== "success") throw new Error("The payment transaction reverted on chain. No tUSD8 left your wallet.");
      if (outcome.hash !== hash) setTxHash(outcome.hash);
      setPhase("confirming");
      setPollKey((value) => value + 1);
    } catch (reason) {
      const text = reason instanceof TxStillPending ? reason.message : txErrorText(reason);
      setPhase("failed");
      setDetail(text);
      setError(text);
    }
  }

  const disabledReason = !checkout
    ? "Contract not deployed"
    : !payment
      ? "This record has no payment id yet."
      : onchainToken.isLoading
        ? "Reading the checkout token."
        : onchainToken.isError
          ? errorText(onchainToken.error)
          : !token
            ? "Contract not deployed"
            : !baseAmount
              ? "Amount is not a base-unit integer."
              : null;

  return (
    <div className="grid gap-4">
      <ConfirmBar confirmed={shownPhase === "confirmed"} />
      <PhaseRail phase={shownPhase} detail={detail} />
      {txHash ? <TxLink hash={txHash} chainId={targetChain ?? explorerChain(txHash)} /> : null}
      {error ? <Alert>{error}</Alert> : null}
      {!isConnected ? <WalletPicker /> : null}
      {wrongChain ? <ChainPanel targetChainId={targetChain} /> : null}
      <Button disabled={!canPay || Boolean(disabledReason)} loading={shownPhase === "awaiting_signature" || shownPhase === "submitted" || shownPhase === "confirming"} loadingState="sending" onClick={() => void pay()}>
        Pay
      </Button>
      {apiToken ? <p className="text-xs text-muted">Token published with this record: {apiToken}. The pay button uses the token read from the checkout contract.</p> : null}
      {disabledReason ? <p className="text-sm text-danger">{disabledReason}</p> : null}
      {phase === "confirming" ? (
        <Button variant="ghost" onClick={() => setPollKey((value) => value + 1)}>
          Check confirmation
        </Button>
      ) : null}
    </div>
  );
}

function explorerChain(hash: string): number | undefined {
  return explorerTx(44005, hash) ? 44005 : undefined;
}
