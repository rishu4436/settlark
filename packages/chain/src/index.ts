import {
  createPublicClient,
  defineChain,
  encodeAbiParameters,
  http,
  keccak256,
  parseAbi,
  parseAbiParameters,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

/** Retrieved 7 December 2026 from wiki.qday.info and confirmed with eth_chainId 0xabe5. */
export const AEVUM = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc-test.qday.info"] } },
  blockExplorers: { default: { name: "Aevum Explorer", url: "https://explorer-test.qday.info" } },
  contracts: {
    multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" },
  },
});

export const LOCAL_ANVIL = defineChain({
  id: 31337,
  name: "SETTLARK Local",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8545"] } },
});

export const AEVUM_FORK = defineChain({
  id: 440050,
  name: "Aevum Fork",
  nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["http://127.0.0.1:8555"] } },
});

export const TUSD8_ADDRESS: Address = "0x456569838f1d43009A91ebA4263147Afd7233483";
export const TUSD8_DECIMALS = 6;
export const FAUCET_URL = "https://faucet.qday.info/";
export const ALLOWED_CHAIN_IDS = [44005, 31337, 440050] as const;

export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
  "function transfer(address,uint256) returns (bool)",
]);

export const checkoutAbi = parseAbi([
  "function token() view returns (address)",
  "function create(bytes32 paymentId, address expectedPayer, uint256 amount, uint64 expiry, bytes32 termsHash)",
  "function cancel(bytes32 paymentId)",
  "function pay(bytes32 paymentId)",
  "function payWithAuthorization(bytes32 paymentId, address from, uint256 validAfter, uint256 validBefore, uint8 v, bytes32 r, bytes32 s)",
  "function authorizationNonce(bytes32 paymentId) view returns (bytes32)",
  "function invoices(bytes32) view returns (address merchant, address expectedPayer, uint256 amount, uint64 expiry, bytes32 termsHash, address payer, bool paid, bool cancelled)",
  "event Paid(bytes32 indexed paymentId, address indexed payer, address indexed merchant, uint256 amount, bytes32 termsHash)",
  "event InvoiceCreated(bytes32 indexed paymentId, address indexed merchant, address expectedPayer, uint256 amount, uint64 expiry, bytes32 termsHash)",
]);

export const escrowAbi = parseAbi([
  "function token() view returns (address)",
  "function paused() view returns (bool)",
  "function totalLiabilities() view returns (uint256)",
  "function guardian() view returns (address)",
  "function fund(bytes32 orderId, (address payer, address merchant, address agent, address feeRecipient, uint256 grossPrice, uint256 maxProviderCost, uint256 platformFee, uint256 maxPerAction, uint16 minMarginBps, uint64 expiry, uint64 policyVersion, bytes32 workflowHash, bytes32 recipientsHash) terms, (address account, uint256 cap)[] caps)",
  "function settle(bytes32 orderId, (address recipient, uint256 amount, uint8 kind)[] rows, uint256 refundAmount, bytes32 deliveryHash)",
  "function refund(bytes32 orderId)",
  "function refundExpired(bytes32 orderId)",
  "function revokeAgent(bytes32 orderId)",
  "function reserve(bytes32 orderId, address recipient, uint256 amount, uint256 nonce)",
  "function spend(bytes32 orderId, address recipient, uint256 amount)",
  "function release(bytes32 orderId, address recipient, uint256 amount)",
  "function hashCaps((address account, uint256 cap)[] caps) pure returns (bytes32)",
  "function available(bytes32 orderId) view returns (uint256)",
  "event OrderFunded(bytes32 indexed orderId, address indexed payer, address indexed merchant, address agent, uint256 grossPrice, uint256 maxProviderCost, uint256 platformFee, uint16 minMarginBps, uint64 expiry, uint64 policyVersion, bytes32 workflowHash)",
  "event OrderSettled(bytes32 indexed orderId, uint256 providerCost, uint256 fee, uint256 merchantNet, uint256 refundAmount, bytes32 deliveryHash)",
  "event OrderRefunded(bytes32 indexed orderId, address indexed payer, uint256 refundAmount, uint256 spentKept)",
  "event AgentRevoked(bytes32 indexed orderId, address indexed payer)",
]);

export const claimAbi = parseAbi([
  "function create(bytes32 claimId, address recipient, uint256 amount, uint64 expiry, bytes32 secretHash)",
  "function claim(bytes32 claimId, bytes32 secret)",
  "function refund(bytes32 claimId)",
  "event Claimed(bytes32 indexed claimId, address indexed recipient, uint256 amount)",
  "event ClaimCreated(bytes32 indexed claimId, address indexed funder, address indexed recipient, uint256 amount, uint64 expiry)",
  "event ClaimRefunded(bytes32 indexed claimId, address indexed funder, uint256 amount)",
]);

export const batchAbi = parseAbi([
  "function execute(bytes32 batchId, (address recipient, uint256 amount)[] rows)",
  "event BatchExecuted(bytes32 indexed batchId, address indexed payer, uint256 total, uint256 rows)",
]);

export const subscriptionAbi = parseAbi([
  "function open(bytes32 subId, address merchant, address executor, uint256 amountPerPeriod, uint64 periodSeconds, uint256 aggregateCap, uint64 expiry)",
  "function cancel(bytes32 subId)",
  "function charge(bytes32 subId)",
  "event Charged(bytes32 indexed subId, uint256 amount, uint256 chargedTotal, uint64 nextDue)",
  "event Cancelled(bytes32 indexed subId, address indexed payer)",
]);

export type RecipientCap = { account: Address; cap: bigint };

export function hashRecipientCaps(caps: RecipientCap[]): Hex {
  const tuples = caps.map((cap) => [cap.account, cap.cap] as const);
  return keccak256(encodeAbiParameters(parseAbiParameters("(address,uint256)[]"), [tuples]));
}

export function chainById(chainId: number) {
  if (chainId === 44005) return AEVUM;
  if (chainId === 440050) return AEVUM_FORK;
  if (chainId === 31337) return LOCAL_ANVIL;
  return null;
}

export function publicClientFor(chainId: number, rpcUrl?: string): PublicClient {
  const chain = chainById(chainId);
  if (!chain) throw new Error(`Chain ${chainId} is not enabled`);
  return createPublicClient({ chain, transport: http(rpcUrl ?? chain.rpcUrls.default.http[0]) });
}

export function explorerTx(chainId: number, hash: string): string | null {
  if (chainId !== 44005) return null;
  return `https://explorer-test.qday.info/tx/${hash}`;
}

export function explorerAddress(chainId: number, address: string): string | null {
  if (chainId !== 44005) return null;
  return `https://explorer-test.qday.info/address/${address}`;
}

export const ANVIL_KEYS = new Set([
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
]);

export function isPublicAnvilKey(key: string): boolean {
  return ANVIL_KEYS.has(key.toLowerCase());
}
