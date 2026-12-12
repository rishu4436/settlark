"use client";

import { checkoutAbi, paymentIdOf } from "@settlark/chain";
import { useState } from "react";
import { useAccount, useChainId } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { OPEN_PAYER, asAddress, asBytes32 } from "@/lib/address";
import { errorText } from "@/lib/http";
import { useAppConfig } from "@/lib/queries";
import { knownChainId, wagmiConfig } from "@/lib/wagmi";
import { ChainPanel } from "./chain-panel";
import { Alert, Button, Field, PhaseRail, TxLink, type WalletPhase } from "./ui";

export function RegisterPayment({
  paymentId,
  paymentRef,
  termsHash,
  amount,
  recipient,
  checkoutAddress,
  defaultExpiry,
  onRegistered,
  compact = false,
  onBusyChange,
}: {
  paymentId: string;
  paymentRef: string | null;
  termsHash: string;
  amount: string;
  recipient: string;
  checkoutAddress: string | null;
  defaultExpiry?: string | null;
  /** Called after a successful create receipt (e.g. to have SETTLARK read the terms back and mark it issued). */
  onRegistered?: (txHash: string) => void;
  compact?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const config = useAppConfig();
  const { address, isConnected } = useAccount();
  const walletChain = useChainId();
  const checkout = asAddress(checkoutAddress);
  const [expiry, setExpiry] = useState(() => defaultExpiry ?? "");
  const [phase, setPhase] = useState<WalletPhase>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [hash, setHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const target = config.data?.chainId;
  const wrongChain = Boolean(isConnected && target && walletChain !== target);
  const phaseShown: WalletPhase = !isConnected ? "disconnected" : wrongChain ? "wrong_chain" : phase;
  const sameRecipient = address && recipient.toLowerCase() === address.toLowerCase();

  async function register() {
    const id = asBytes32(paymentId);
    const ref = asBytes32(paymentRef);
    const terms = asBytes32(termsHash);
    if (!checkout || !id || !ref || !terms || !address || !/^\d+$/.test(amount) || !expiry) return;
    // The contract derives the payment id from (chain, checkout, msg.sender, paymentRef). Refuse to sign if the
    // connected wallet would register a different id than the one SETTLARK issued.
    if (target && paymentIdOf(target, checkout, address, ref).toLowerCase() !== id.toLowerCase()) {
      setError("This wallet would register a different payment id. Connect the recipient wallet.");
      setPhase("failed");
      return;
    }
    const expirySeconds = Math.floor(new Date(expiry).getTime() / 1000);
    if (!Number.isSafeInteger(expirySeconds) || expirySeconds <= Math.floor(Date.now() / 1000)) {
      setError("Expiry must be in the future");
      setPhase("failed");
      return;
    }
    setError(null);
    try {
      onBusyChange?.(true);
      setPhase("awaiting_signature");
      setDetail("Sign create. The contract records your wallet as the merchant.");
      const tx = await writeContract(wagmiConfig, {
        address: checkout,
        abi: checkoutAbi,
        functionName: "create",
        args: [ref, OPEN_PAYER, BigInt(amount), BigInt(expirySeconds), terms],
        chainId: knownChainId(target),
      });
      setHash(tx);
      setPhase("submitted");
      setDetail("Registration submitted.");
      const receipt = await waitForTransactionReceipt(wagmiConfig, { hash: tx });
      if (receipt.status !== "success") {
        setPhase("failed");
        setDetail("The receipt was not successful.");
        return;
      }
      setPhase("confirmed");
      setDetail("Checkout registered.");
      onRegistered?.(tx);
    } catch (reason) {
      setPhase("failed");
      const message = errorText(reason);
      setDetail(message);
      setError(message);
    } finally {
      onBusyChange?.(false);
    }
  }

  return (
    <section className="grid gap-3 rounded-2xl border border-line p-4">
      {compact ? <p className="text-sm text-muted" role="status">{detail || "Confirm the registration in your wallet to link this checkout."}</p> : (
        <><h3 className="font-display text-2xl">Register on the checkout contract</h3><PhaseRail phase={phaseShown} detail={detail} /></>
      )}
      {hash ? <TxLink hash={hash} chainId={target} /> : null}
      {!checkout ? <p className="text-sm text-danger">Contract not deployed</p> : null}
      {checkout && isConnected && !sameRecipient ? (
        <p className="text-sm text-danger">Connect the recipient wallet. The contract sets the merchant to msg.sender.</p>
      ) : null}
      {!defaultExpiry ? (
        <Field label="Expiry" hint="Required by the contract. The API did not choose one.">
          <input className="input" type="datetime-local" value={expiry} onChange={(event) => setExpiry(event.target.value)} />
        </Field>
      ) : null}
      {wrongChain ? <ChainPanel targetChainId={target} /> : null}
      {!isConnected ? <p className="text-sm">Disconnected. Connect the recipient wallet before registering.</p> : null}
      {error ? <Alert>{error}</Alert> : null}
      <Button disabled={!checkout || !isConnected || wrongChain || !sameRecipient || phase === "confirmed" || phase === "awaiting_signature" || phase === "submitted"} loading={phase === "submitted" || phase === "awaiting_signature"} onClick={() => void register()}>
        {compact ? "Register in wallet" : "Register payment"}
      </Button>
    </section>
  );
}
