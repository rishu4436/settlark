"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useAccount } from "wagmi";
import { WalletPicker } from "@/components/wallet-picker";
import { RegisterPayment } from "@/components/register-payment";
import { Alert, Button, CopyButton, Field, Money } from "@/components/ui";
import { api, errorText } from "@/lib/http";
import { type StoreProduct } from "@/lib/merchant-store";
import { formatTokenAmount, shortAddress } from "@/lib/money";
import { useAppConfig } from "@/lib/queries";
import type { MeWallet } from "@/lib/types";

type Issued = {
  path: string;
  checkout: {
    paymentId: string;
    paymentRef: string;
    termsHash: string;
    recipient: string;
    amount: string;
    expiresAt: string;
  };
};

export function MerchantCheckoutSetup({ item, wallets, cancel, onLinked }: {
  item: StoreProduct;
  wallets: MeWallet[];
  cancel: () => void;
  onLinked: () => Promise<void>;
}) {
  const config = useAppConfig();
  const { address, isConnected } = useAccount();
  const [issued, setIssued] = useState<Issued>();
  const [registered, setRegistered] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [existing, setExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const verified = address && wallets.some((wallet) =>
    wallet.chainId === config.data?.chainId && wallet.address.toLowerCase() === address.toLowerCase(),
  );

  async function prepare() {
    if (!address || !verified || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      setIssued(await api<Issued>("/api/v1/checkouts", {
        method: "POST",
        body: JSON.stringify({ amount: formatTokenAmount(BigInt(item.price)), recipient: address }),
      }));
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  async function link(path: string) {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/api/v1/merchant-store/products/${item.id}/checkout`, {
        method: "POST",
        body: JSON.stringify({ checkout: path }),
      });
      await onLinked();
    } catch (reason) {
      setError(errorText(reason));
    } finally {
      setBusy(false);
    }
  }

  function linkExisting(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const path = new FormData(event.currentTarget).get("checkout");
    if (typeof path === "string") void link(path);
  }

  return (
    <section className="card grid gap-4 p-5" aria-labelledby="store-checkout-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="store-checkout-title" className="break-words font-display text-2xl">Checkout for {item.name}</h3>
          <p className="mt-1 text-sm text-muted"><Money base={item.price} /> · One payment per link</p>
        </div>
        <Button variant="ghost" small disabled={busy || registering} onClick={cancel}>Close</Button>
      </div>
      {error ? <Alert>{error}</Alert> : null}
      {issued ? (
        <div className="grid gap-3">
          {!registered ? (
            <RegisterPayment {...issued.checkout} defaultExpiry={issued.checkout.expiresAt}
              checkoutAddress={config.data?.contracts.checkout ?? null} compact
              onBusyChange={setRegistering}
              onRegistered={() => { setRegistered(true); void link(issued.path); }}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p role="status" className="text-sm text-muted">{busy ? "Linking checkout to your product…" : "Checkout registered in your wallet."}</p>
              {error ? <Button small onClick={() => void link(issued.path)}>Retry linking</Button> : null}
            </div>
          )}
          <div className="w-fit"><CopyButton value={issued.path} label="Copy checkout path" /></div>
        </div>
      ) : existing ? (
        <form className="grid gap-3" onSubmit={linkExisting}>
          <Field label="Checkout path" hint="Paste a registered checkout for this product’s price.">
            <input className="input" name="checkout" placeholder="/pay/…" maxLength={256} required />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" small loading={busy} disabled={busy}>Link checkout</Button>
            <Button variant="ghost" small disabled={busy} onClick={() => { setExisting(false); setError(undefined); }}>Create a new link</Button>
          </div>
        </form>
      ) : (
        <div className="grid gap-3">
          {address && verified ? <p className="text-sm text-muted">Payment goes to <span className="font-mono text-ink">{shortAddress(address)}</span>.</p> : (
            <div className="flex flex-wrap items-center gap-3">
              <WalletPicker />
              {config.isLoading ? <p className="text-sm text-muted">Checking the checkout network…</p> : isConnected ?
                <Link href="/sign-in?next=%2Fstudio%2Fmerchant-store" className="text-sm text-teal underline">Sign in with this payout wallet</Link> :
                <p className="text-sm text-muted">Connect the wallet that will receive the payment.</p>}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button small loading={busy} disabled={!verified || busy || !config.data?.contracts.checkout} onClick={() => void prepare()}>Prepare checkout</Button>
            <Button variant="ghost" small disabled={busy} onClick={() => { setExisting(true); setError(undefined); }}>Use an existing link</Button>
          </div>
        </div>
      )}
    </section>
  );
}
