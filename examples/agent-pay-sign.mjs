/**
 * Restricted local signer. Validates prepared vault.pay() bytes, simulates, then
 * broadcasts from a disposable agent key. Never reads owner keys.
 *
 * Aevum requires AGENT_PAY_ALLOW_AEVUM=true. Hosted MCP never calls this.
 */
import { createRequire } from "node:module";
import { mkdir, open, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { assertSafeAgentPayBroadcast, SettlarkAgentPayClient } from "../packages/sdk/src/agent-pay.ts";

const require = createRequire(new URL("../apps/mcp/package.json", import.meta.url));
const { createPublicClient, defineChain, getAddress, http, keccak256, parseAbi } = require("viem");
const { mnemonicToAccount, privateKeyToAccount } = require("viem/accounts");
const vaultReads = parseAbi(["function token() view returns (address)", "function paidRef(address, bytes32) view returns (bool)"]);
const aevumToken = "0x456569838f1d43009A91ebA4263147Afd7233483";
const payAbi = [
  {
    type: "function",
    name: "pay",
    stateMutability: "nonpayable",
    inputs: [
      { name: "owner", type: "address" },
      { name: "recipient", type: "address" },
      { name: "amount", type: "uint256" },
      { name: "paymentRef", type: "bytes32" },
      { name: "expectedEpoch", type: "uint64" },
      { name: "deadline", type: "uint64" },
    ],
    outputs: [],
  },
];

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function main() {
  const intent = JSON.parse(await readFile(required("AGENT_PAY_INTENT_FILE"), "utf8"));
  const { quoteId, chainId } = intent;
  if (chainId !== 31337 && chainId !== 44005) throw new Error("Use Anvil or Aevum testnet");
  const rpc = new URL(intent.rpc);
  if (rpc.username || rpc.password || rpc.search || rpc.hash ||
      (chainId === 31337
        ? rpc.protocol !== "http:" || !["127.0.0.1", "[::1]", "localhost"].includes(rpc.hostname)
        : rpc.href !== "https://rpc-test.qday.info/" || getAddress(intent.token) !== aevumToken)) {
    throw new Error("Unsupported Agent Pay RPC or token");
  }
  const client = new SettlarkAgentPayClient({
    baseUrl: intent.apiOrigin,
    apiKey: required("SETTLARK_AGENT_PAY_API_KEY"),
  });
  const account = privateKeyToAccount((await readFile(required("AGENT_PAY_AGENT_KEY_FILE"), "utf8")).trim());
  if (chainId === 44005) {
    for (let addressIndex = 0; addressIndex < 20; addressIndex++) {
      if (mnemonicToAccount("test test test test test test test test test test test junk", { addressIndex }).address === account.address) {
        throw new Error("Public development keys cannot sign on Aevum");
      }
    }
  }
  const ready = assertSafeAgentPayBroadcast(await client.prepare(quoteId), intent, account.address, process.env.AGENT_PAY_ALLOW_AEVUM === "true");
  const positive = (value) => {
    if (typeof value !== "string" || !/^[1-9][0-9]{0,19}$/.test(value)) throw new Error("Invalid local gas policy");
    return BigInt(value);
  };
  const gasCap = positive(intent.maxGas);
  const feeCap = positive(intent.maxFeeWei);
  const chain = defineChain({
    id: chainId,
    name: "SETTLARK signer",
    nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
    rpcUrls: { default: { http: [rpc.href] } },
  });
  const clientTransport = http(rpc.href, { retryCount: 0, timeout: 8_000, fetchOptions: { redirect: "error" } });
  const publicClient = createPublicClient({ chain, transport: clientTransport });
  if ((await publicClient.getChainId()) !== chainId) throw new Error("RPC chain mismatch");
  const address = ready.transaction.to;
  const [code, tokenCode, token, alreadyPaid] = await Promise.all([
    publicClient.getCode({ address }),
    publicClient.getCode({ address: intent.token }),
    publicClient.readContract({ address, abi: vaultReads, functionName: "token" }),
    publicClient.readContract({ address, abi: vaultReads, functionName: "paidRef", args: [ready.owner, ready.paymentRef] }),
  ]);
  if (!code || code === "0x" || keccak256(code) !== intent.vaultCodeHash || !tokenCode || tokenCode === "0x" ||
      getAddress(token) !== getAddress(intent.token)) throw new Error("Vault or token identity mismatch");
  if (alreadyPaid) throw new Error("Payment reference already settled. Recover its receipt.");

  const journalDirectory = join(homedir(), ".settlark", "agent-pay");
  await mkdir(journalDirectory, { recursive: true, mode: 0o700 });
  const journalPath = join(journalDirectory, `${chainId}-${address.toLowerCase()}-${ready.paymentRef.toLowerCase()}.json`);
  const journal = await open(journalPath, "wx", 0o600).catch((error) => {
    if (error.code === "EEXIST") throw new Error("A signer attempt exists. Reconcile this reference using the local journal.");
    throw error;
  });
  try {
    const tx = { account: account.address, to: address, data: ready.transaction.data, value: 0n };
    const [gas, gasPrice, nonce] = await Promise.all([
      publicClient.estimateGas(tx), publicClient.getGasPrice(),
      publicClient.getTransactionCount({ address: account.address, blockTag: "pending" }),
    ]);
    if (gas > gasCap || gas * gasPrice > feeCap) throw new Error("Transaction exceeds the approved gas policy");
    await publicClient.simulateContract({
    account: account.address,
    address: ready.transaction.to,
    abi: payAbi,
    functionName: "pay",
    args: [ready.owner, ready.recipient, BigInt(ready.amount), ready.paymentRef, BigInt(ready.epoch), BigInt(ready.deadline)],
    });
    const signed = await account.signTransaction({
      type: "legacy", chainId, to: tx.to, data: tx.data, value: 0n, nonce, gas, gasPrice,
    });
    const hash = keccak256(signed);
    await journal.writeFile(JSON.stringify({ quoteId, paymentRef: ready.paymentRef, txHash: hash, chainId, vault: address }));
    await journal.sync();
    if (await publicClient.sendRawTransaction({ serializedTransaction: signed }) !== hash) throw new Error("RPC returned a different transaction hash");
    console.log(JSON.stringify({ status: "broadcast", quoteId, txHash: hash, chainId, vault: address }));
    await client.verify(quoteId, hash);
  } finally {
    await journal.close();
  }
}

main().catch(() => {
  console.error("Signing or confirmation stopped. Check the reviewed terms and local journal before attempting recovery.");
  process.exit(1);
});
