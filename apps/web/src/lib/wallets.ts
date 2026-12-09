export type BrowserWallet = {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
  provider: {
    request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  };
};

const wallets = new Map<string, BrowserWallet>();
const listeners = new Set<() => void>();
let selected: BrowserWallet | null = null;
let listening = false;

// useSyncExternalStore requires getSnapshot to return the SAME reference until the store changes; returning a fresh
// array on every call makes React re-render forever ("Maximum update depth exceeded", React error #185).
const EMPTY: BrowserWallet[] = [];
let snapshot: BrowserWallet[] = EMPTY;

function rebuild() {
  snapshot = wallets.size === 0 ? EMPTY : [...wallets.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function emit() {
  rebuild();
  for (const listener of listeners) listener();
}

/** Stable empty list for the server snapshot. */
export function getServerBrowserWallets(): BrowserWallet[] {
  return EMPTY;
}

export function currentWalletProvider(): BrowserWallet["provider"] | undefined {
  return selected?.provider;
}

export function currentWalletName(): string {
  return selected?.name ?? "Browser wallet";
}

export function selectBrowserWallet(wallet: BrowserWallet | null) {
  selected = wallet;
  emit();
}

export function getBrowserWallets(): BrowserWallet[] {
  return snapshot;
}

export function subscribeBrowserWallets(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function discoverBrowserWallets() {
  if (typeof window === "undefined" || listening) {
    if (typeof window !== "undefined") window.dispatchEvent(new Event("eip6963:requestProvider"));
    return;
  }
  listening = true;
  window.addEventListener("eip6963:announceProvider", (event) => {
    const detail = (event as CustomEvent<{ info?: { uuid?: string; name?: string; icon?: string; rdns?: string }; provider?: BrowserWallet["provider"] }>).detail;
    const info = detail?.info;
    if (!info?.uuid || !info.name || !detail.provider) return;
    wallets.set(info.uuid, {
      uuid: info.uuid,
      name: info.name,
      icon: info.icon ?? "",
      rdns: info.rdns ?? info.uuid,
      provider: detail.provider,
    });
    emit();
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}
