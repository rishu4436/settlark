"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useConnect } from "wagmi";
import { Button } from "@/components/ui";
import { discoverBrowserWallets, getBrowserWallets, getServerBrowserWallets, selectBrowserWallet, subscribeBrowserWallets, type BrowserWallet } from "@/lib/wallets";
import { Loader } from "./settlark-mark";

export function WalletPicker({ className = "", label = "Connect wallet" }: { className?: string; label?: string }) {
  const { connect, connectors, isPending } = useConnect();
  const wallets = useSyncExternalStore(subscribeBrowserWallets, getBrowserWallets, getServerBrowserWallets);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    discoverBrowserWallets();
  }, []);

  function choose(wallet: BrowserWallet | null) {
    selectBrowserWallet(wallet);
    const connector = connectors[0];
    if (!connector) return;
    connect({ connector });
    setOpen(false);
  }

  return (
    <div className={className}>
      <Button disabled={isPending} aria-haspopup="dialog" aria-expanded={open} onClick={() => { discoverBrowserWallets(); setOpen(true); }}>
        {isPending ? <Loader size={20} label="Waiting for wallet" /> : null}
        {isPending ? "Waiting for wallet" : label}
      </Button>
      {open ? (
        <div className="card mt-3 grid gap-2 p-3" role="dialog" aria-label="Choose a browser wallet">
          <p className="text-sm text-muted">Choose which extension should open. The first button no longer uses whichever wallet claimed the browser default.</p>
          {wallets.length === 0 ? <p className="text-sm">No extension has announced itself yet. Wait a moment, or use the browser default below.</p> : null}
          <ul className="grid gap-2">
            {wallets.map((wallet) => (
              <li key={wallet.uuid}>
                <button type="button" className="btn btn-ghost flex w-full items-center justify-start gap-3" onClick={() => choose(wallet)}>
                  {wallet.icon ? <img src={wallet.icon} alt="" width={24} height={24} className="rounded" /> : null}
                  <span>{wallet.name}</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-ghost w-full justify-start" onClick={() => choose(null)}>
            Browser default
          </button>
          <p className="text-xs text-muted">Browser default is whichever extension overwrote the shared slot. That is often Binance Wallet. Pick a named wallet above to avoid it.</p>
          <Button variant="ghost" small onClick={() => setOpen(false)}>Close</Button>
        </div>
      ) : null}
    </div>
  );
}
