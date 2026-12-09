import { getAddress, isAddress, isHex, type Address, type Hex } from "viem";

/** Checkout treats the zero address as "any payer". It is not a deployed contract. */
export const OPEN_PAYER = "0x0000000000000000000000000000000000000000" as const;

export function asAddress(value: unknown): Address | null {
  if (typeof value !== "string" || !isAddress(value)) return null;
  if (value.toLowerCase() === OPEN_PAYER) return null;
  return getAddress(value);
}

export function asBytes32(value: unknown): Hex | null {
  if (typeof value !== "string" || !isHex(value, { strict: true }) || value.length !== 66) return null;
  return value;
}

export async function addAevumChain(): Promise<void> {
  const ethereum = (window as Window & { ethereum?: { request: (args: unknown) => Promise<unknown> } }).ethereum;
  if (!ethereum) throw new Error("No injected wallet is available");
  await ethereum.request({
    method: "wallet_addEthereumChain",
    params: [
      {
        chainId: "0xabe5",
        chainName: "QDay Aevum Testnet",
        nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
        rpcUrls: ["https://rpc-test.qday.info"],
        blockExplorerUrls: ["https://explorer-test.qday.info"],
      },
    ],
  });
}
