import { AEVUM, AEVUM_FORK, LOCAL_ANVIL } from "@settlark/chain";
import { cookieStorage, createConfig, createStorage, http } from "wagmi";
import { injected } from "settlark-injected-connector";
import { currentWalletName, currentWalletProvider } from "./wallets";

export type KnownChainId = 44005 | 31337 | 440050;

export function knownChainId(value: number | undefined): KnownChainId | undefined {
  if (value === 44005 || value === 31337 || value === 440050) return value;
  return undefined;
}

export const wagmiConfig = createConfig({
  chains: [AEVUM, LOCAL_ANVIL, AEVUM_FORK],
  connectors: [
    injected({
      shimDisconnect: true,
      target: () => ({
        id: "injected",
        name: currentWalletName(),
        provider: () =>
          currentWalletProvider() ??
          (typeof window === "undefined" ? undefined : (window as Window & { ethereum?: unknown }).ethereum),
      }),
    }),
  ],
  ssr: true,
  storage: createStorage({ storage: cookieStorage }),
  transports: {
    [AEVUM.id]: http(AEVUM.rpcUrls.default.http[0]),
    [LOCAL_ANVIL.id]: http(LOCAL_ANVIL.rpcUrls.default.http[0]),
    [AEVUM_FORK.id]: http(AEVUM_FORK.rpcUrls.default.http[0]),
  },
});

export const AEVUM_ADD_PARAMS = {
  chainId: "0xabe5",
  chainName: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: ["https://rpc-test.qday.info"],
  blockExplorerUrls: ["https://explorer-test.qday.info"],
} as const;
