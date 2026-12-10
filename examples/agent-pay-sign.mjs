/**
 * Restricted local signer. Validates prepared vault.pay() bytes, simulates, then
 * broadcasts from a disposable agent key. Never reads owner keys.
 *
 * Aevum requires AGENT_PAY_ALLOW_AEVUM=true. Hosted MCP never calls this.
 */
import { createRequire } from "node:module";
import { assertSafeAgentPayBroadcast, SettlarkAgentPayClient } from "../packages/sdk/src/agent-pay.ts";

const require = createRequire(new URL("../apps/mcp/package.json", import.meta.url));
const { createPublicClient, createWalletClient, defineChain, http } = require("viem");
const { privateKeyToAccount } = require("viem/accounts");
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
  const quoteId = required("AGENT_PAY_QUOTE_ID");
  const client = new SettlarkAgentPayClient({
    baseUrl: required("SETTLARK_API_URL"),
    apiKey: required("SETTLARK_AGENT_PAY_API_KEY"),
  });
  const chainId = Number(required("AGENT_PAY_CHAIN_ID"));
  const pin = {
    chainId,
    token: required("AGENT_PAY_TOKEN"),
    vault: required("AGENT_PAY_VAULT"),
    agent: required("AGENT_PAY_AGENT"),
  };
  const quoted = await client.receipt(quoteId).catch(() => client.prepare(quoteId));
  const prepared = quoted.transaction ? quoted : await client.prepare(quoteId);
  const account = privateKeyToAccount(required("AGENT_PAY_AGENT_PRIVATE_KEY"));
  const ready = assertSafeAgentPayBroadcast(prepared, pin, account.address, process.env.AGENT_PAY_ALLOW_AEVUM === "true");
  const rpc = required("AGENT_PAY_RPC");
  const chain = defineChain({
    id: chainId,
    name: "SETTLARK signer",
    nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 },
    rpcUrls: { default: { http: [rpc] } },
  });
  const publicClient = createPublicClient({ chain, transport: http(rpc) });
  if ((await publicClient.getChainId()) !== chainId) throw new Error("RPC chain mismatch");
  const { request } = await publicClient.simulateContract({
    account: account.address,
    address: ready.transaction.to,
    abi: payAbi,
    functionName: "pay",
    args: [ready.owner, ready.recipient, BigInt(ready.amount), ready.paymentRef, BigInt(ready.epoch), BigInt(ready.deadline)],
  });
  const wallet = createWalletClient({ account, chain, transport: http(rpc) });
  const hash = await wallet.writeContract(request);
  console.log(JSON.stringify({ status: "broadcast", quoteId, txHash: hash, chainId, vault: pin.vault }));
}

main().catch((error) => {
  console.error(String(error instanceof Error ? error.message : error).replace(/sl_agent_[\w-]+|0x[a-f0-9]{64}/gi, "[redacted]"));
  process.exit(1);
});
