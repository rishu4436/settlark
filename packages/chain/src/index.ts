import {
  createPublicClient,
  defineChain,
  encodeAbiParameters,
  getAddress,
  http,
  isAddress,
  keccak256,
  parseAbi,
  parseAbiParameters,
  stringToBytes,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { agentVaultAbi, batchAbi, checkoutAbi, claimAbi, escrowAbi, mockTokenAbi, subscriptionAbi } from "./abis.generated";

export { agentVaultAbi, batchAbi, checkoutAbi, claimAbi, escrowAbi, mockTokenAbi, subscriptionAbi };

/**
 * Canonical network definition. Single source of truth for chain id, RPC, explorer, token and decimals.
 * Values verified 9 Dec 2026: eth_chainId on rpc-test.qday.info returned 0xabe5 and the tUSD8 contract at the
 * address below reports decimals()=6 with EIP-712 domain ("tUSD8","2",44005,token) — see contracts/test/fork.
 */
export const AEVUM_CHAIN_ID = 44005;
export const AEVUM_RPC_URL = "https://rpc-test.qday.info";
export const AEVUM_EXPLORER_URL = "https://explorer-test.qday.info";
export const TUSD8_ADDRESS: Address = "0x456569838f1d43009A91ebA4263147Afd7233483";
export const TUSD8_DECIMALS = 6;
export const TUSD8_SYMBOL = "tUSD8";
export const FAUCET_URL = "https://faucet.qday.info/";
export const LOCAL_CHAIN_ID = 31337;
export const FORK_CHAIN_ID = 440050;
export const ALLOWED_CHAIN_IDS = [AEVUM_CHAIN_ID, LOCAL_CHAIN_ID, FORK_CHAIN_ID] as const;
/** Successor blocks required before a receipt is treated as final by every component (web, worker, rewards). */
export const FINALITY_BLOCKS = 5n;

export const AEVUM = defineChain({
  id: AEVUM_CHAIN_ID,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [AEVUM_RPC_URL] } },
  blockExplorers: { default: { name: "Aevum Explorer", url: AEVUM_EXPLORER_URL } },
  contracts: {
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" },
  },
});

export const LOCAL_ANVIL = defineChain({
  id: LOCAL_CHAIN_ID,
  name: "SETTLARK Local",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
});

export const AEVUM_FORK = defineChain({
  id: FORK_CHAIN_ID,
  name: "Aevum Fork",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8555"] } },
});

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
  "event Transfer(address indexed from, address indexed to, uint256 value)",
]);

export type ContractName = "checkout" | "escrow" | "claim" | "batch" | "subscription";

export type DeploymentConfig = {
  chainId: number;
  token: Address;
  contracts: Partial<Record<ContractName, Address>>;
  deployBlock: number | null;
};

export class ChainConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChainConfigError";
  }
}

function addr(value: string | undefined | null, label: string): Address | undefined {
  if (value == null || value.trim() === "") return undefined;
  if (!isAddress(value.trim())) throw new ChainConfigError(`${label} is not an address`);
  const out = getAddress(value.trim());
  if (out === "0x0000000000000000000000000000000000000000") throw new ChainConfigError(`${label} is the zero address`);
  return out;
}

/**
 * Builds and validates the deployment config from environment-style values. Fails closed:
 * - chain id must be enabled; local/fork chains only outside production;
 * - on Aevum the token MUST be the official tUSD8 address (a different 6-decimal token is rejected);
 * - a local mock token can never be configured for chain 44005.
 */
export function deploymentConfig(env: Record<string, string | undefined>): DeploymentConfig {
  const chainId = Number(env.CHAIN_ID ?? AEVUM_CHAIN_ID);
  if (!ALLOWED_CHAIN_IDS.includes(chainId as 44005)) throw new ChainConfigError(`Chain ${chainId} is not enabled`);
  if (chainId !== AEVUM_CHAIN_ID && env.SETTLARK_ENV === "production") {
    throw new ChainConfigError("Local and fork chains are disabled in production");
  }
  const token = addr(env.TUSD8_ADDRESS ?? env.NEXT_PUBLIC_TUSD8_ADDRESS, "TUSD8_ADDRESS") ?? TUSD8_ADDRESS;
  if ((chainId === AEVUM_CHAIN_ID || chainId === FORK_CHAIN_ID) && token !== TUSD8_ADDRESS) {
    throw new ChainConfigError("Aevum requires the official tUSD8 address");
  }
  const contracts: DeploymentConfig["contracts"] = {};
  const pick = (name: ContractName, server: string, pub: string) => {
    const a = addr(env[server], server);
    const b = addr(env[pub], pub);
    if (a && b && a !== b) throw new ChainConfigError(`${server} and ${pub} disagree`);
    const value = a ?? b;
    if (value) contracts[name] = value;
  };
  pick("checkout", "CHECKOUT_ADDRESS", "NEXT_PUBLIC_CHECKOUT_ADDRESS");
  pick("escrow", "ESCROW_ADDRESS", "NEXT_PUBLIC_ESCROW_ADDRESS");
  pick("claim", "CLAIM_ESCROW_ADDRESS", "NEXT_PUBLIC_CLAIM_ESCROW_ADDRESS");
  pick("batch", "BATCH_PAYOUT_ADDRESS", "NEXT_PUBLIC_BATCH_PAYOUT_ADDRESS");
  pick("subscription", "SUBSCRIPTION_ADDRESS", "NEXT_PUBLIC_SUBSCRIPTION_ADDRESS");
  const rawBlock = env.DEPLOY_BLOCK?.trim();
  if (rawBlock && !/^\d+$/.test(rawBlock)) throw new ChainConfigError("DEPLOY_BLOCK must be a non-negative integer");
  return { chainId, token, contracts, deployBlock: rawBlock ? Number(rawBlock) : null };
}

/** On-chain verification: chain id, token decimals and code at every configured contract. */
export async function verifyDeployment(client: PublicClient, config: DeploymentConfig): Promise<{ ok: boolean; problems: string[] }> {
  const problems: string[] = [];
  const id = await client.getChainId();
  if (id !== config.chainId) problems.push(`RPC chain ${id} != configured ${config.chainId}`);
  const tokenCode = await client.getCode({ address: config.token });
  if (!tokenCode || tokenCode === "0x") problems.push("token has no code");
  else {
    const decimals = await client.readContract({ address: config.token, abi: erc20Abi, functionName: "decimals" });
    if (decimals !== TUSD8_DECIMALS) problems.push(`token decimals ${decimals} != 6`);
  }
  for (const [name, address] of Object.entries(config.contracts)) {
    const code = await client.getCode({ address: address as Address });
    if (!code || code === "0x") {
      problems.push(`${name} has no code at ${address}`);
      continue;
    }
    const token = await client.readContract({ address: address as Address, abi: checkoutAbi, functionName: "token" }).catch(() => null);
    if (!token || getAddress(token) !== getAddress(config.token)) problems.push(`${name} token() does not match configured token`);
  }
  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------------------- canonical identifiers
// These mirror the Solidity helpers exactly (tested against the contracts in packages/chain/test).

const DOMAINS = {
  order: keccak256(stringToBytes("SETTLARK_ESCROW_ORDER_V2")),
  delivery: keccak256(stringToBytes("SETTLARK_ESCROW_DELIVERY_V2")),
  payment: keccak256(stringToBytes("SETTLARK_CHECKOUT_PAYMENT_V2")),
  claim: keccak256(stringToBytes("SETTLARK_CLAIM_V2")),
  claimSecret: keccak256(stringToBytes("SETTLARK_CLAIM_SECRET_V2")),
  subscription: keccak256(stringToBytes("SETTLARK_SUBSCRIPTION_V2")),
} as const;

const scopedParams = parseAbiParameters("bytes32, uint256, address, address, bytes32");

function scoped(domain: Hex, chainId: number, contract: Address, owner: Address, ref: Hex): Hex {
  return keccak256(encodeAbiParameters(scopedParams, [domain, BigInt(chainId), contract, owner, ref]));
}

export const orderIdOf = (chainId: number, escrow: Address, payer: Address, orderRef: Hex) =>
  scoped(DOMAINS.order, chainId, escrow, payer, orderRef);
export const paymentIdOf = (chainId: number, checkout: Address, merchant: Address, paymentRef: Hex) =>
  scoped(DOMAINS.payment, chainId, checkout, merchant, paymentRef);
export const claimIdOf = (chainId: number, claimEscrow: Address, funder: Address, claimRef: Hex) =>
  scoped(DOMAINS.claim, chainId, claimEscrow, funder, claimRef);
export const subIdOf = (chainId: number, subscription: Address, payer: Address, subRef: Hex) =>
  scoped(DOMAINS.subscription, chainId, subscription, payer, subRef);

export function claimSecretHash(claimId: Hex, recipient: Address, secret: Hex): Hex {
  return keccak256(
    encodeAbiParameters(parseAbiParameters("bytes32, bytes32, address, bytes32"), [DOMAINS.claimSecret, claimId, recipient, secret]),
  );
}

export function deliveryCommitment(input: {
  chainId: number;
  escrow: Address;
  orderId: Hex;
  workflowHash: Hex;
  policyVersion: bigint;
  outputHash: Hex;
  receiptHash: Hex;
}): Hex {
  return keccak256(
    encodeAbiParameters(parseAbiParameters("bytes32, uint256, address, bytes32, bytes32, uint64, bytes32, bytes32"), [
      DOMAINS.delivery,
      BigInt(input.chainId),
      input.escrow,
      input.orderId,
      input.workflowHash,
      input.policyVersion,
      input.outputHash,
      input.receiptHash,
    ]),
  );
}

export type RecipientCap = { account: Address; cap: bigint };

export function hashRecipientCaps(caps: RecipientCap[]): Hex {
  const tuples = caps.map((cap) => ({ account: cap.account, cap: cap.cap }));
  return keccak256(encodeAbiParameters(parseAbiParameters("(address account, uint256 cap)[]"), [tuples]));
}

export type PayoutRow = { recipient: Address; amount: bigint };

export function hashPayoutRows(rows: PayoutRow[]): Hex {
  return keccak256(encodeAbiParameters(parseAbiParameters("(address recipient, uint256 amount)[]"), [rows]));
}

/** Deterministic bytes32 reference from an application identifier (e.g. a UUID). */
export function refOf(namespace: string, id: string): Hex {
  return keccak256(stringToBytes(`settlark:${namespace}:${id}`));
}

export function chainById(chainId: number) {
  if (chainId === AEVUM_CHAIN_ID) return AEVUM;
  if (chainId === FORK_CHAIN_ID) return AEVUM_FORK;
  if (chainId === LOCAL_CHAIN_ID) return LOCAL_ANVIL;
  return null;
}

export function publicClientFor(chainId: number, rpcUrl?: string): PublicClient {
  const chain = chainById(chainId);
  if (!chain) throw new Error(`Chain ${chainId} is not enabled`);
  return createPublicClient({ chain, transport: http(rpcUrl ?? chain.rpcUrls.default.http[0]) });
}

export function explorerTx(chainId: number, hash: string): string | null {
  if (chainId !== AEVUM_CHAIN_ID) return null;
  return `${AEVUM_EXPLORER_URL}/tx/${hash}`;
}

export function explorerAddress(chainId: number, address: string): string | null {
  if (chainId !== AEVUM_CHAIN_ID) return null;
  return `${AEVUM_EXPLORER_URL}/address/${address}`;
}

/**
 * Addresses of the well-known public anvil development accounts. A signer whose address is in this set is never
 * acceptable outside a local chain. (Stored as addresses, not keys, so no key material lives in the repository.)
 */
export const ANVIL_ADDRESSES = new Set([
  "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266",
  "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc",
  "0x90f79bf6eb2c4f870365e785982e1f101e93b906",
  "0x15d34aaf54267db7d7c367839aaf71a00a2c6a65",
]);

export function isPublicAnvilKey(key: string): boolean {
  try {
    return ANVIL_ADDRESSES.has(privateKeyToAccount(key as Hex).address.toLowerCase());
  } catch {
    return false;
  }
}
