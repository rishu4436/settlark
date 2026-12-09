// @vitest-environment node
import { describe, expect, it } from "vitest";
import { getBrowserWallets, getServerBrowserWallets, subscribeBrowserWallets, discoverBrowserWallets } from "../src/lib/wallets";

/**
 * Regression: useSyncExternalStore needs a referentially stable snapshot. A fresh array per call made /sign-in loop
 * forever in the browser (React error #185, "Application error: a client-side exception has occurred").
 */
describe("browser wallet store", () => {
  it("returns the same snapshot reference while nothing changed", () => {
    expect(getBrowserWallets()).toBe(getBrowserWallets());
    expect(getServerBrowserWallets()).toBe(getServerBrowserWallets());
  });

  it("announced wallets produce a new stable snapshot and notify subscribers once per change", () => {
    const listeners: Record<string, (e: unknown) => void> = {};
    const g = globalThis as unknown as Record<string, unknown>;
    g.window = {
      addEventListener: (name: string, fn: (e: unknown) => void) => (listeners[name] = fn),
      dispatchEvent: () => true,
    };
    let calls = 0;
    const off = subscribeBrowserWallets(() => (calls += 1));
    const before = getBrowserWallets();
    discoverBrowserWallets();
    listeners["eip6963:announceProvider"]!({ detail: { info: { uuid: "u1", name: "Test", icon: "", rdns: "x.test" }, provider: { request: async () => null } } });
    const after = getBrowserWallets();
    expect(calls).toBe(1);
    expect(after).not.toBe(before);
    expect(after).toHaveLength(1);
    expect(getBrowserWallets()).toBe(after);
    off();
    delete g.window;
  });
});
