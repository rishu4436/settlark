/**
 * End-user CLI example; not the MCP process. No secrets are accepted on the
 * command line or sent to SETTLARK. See examples/AGENT-PAY.md.
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { setTimeout } from "node:timers/promises";
import { assertAgentPayPrepared, SettlarkAgentPayClient } from "../packages/sdk/src/agent-pay.ts";

const require = createRequire(new URL("../apps/mcp/package.json", import.meta.url));
const { createPublicClient, createWalletClient, defineChain, encodeFunctionData, getAddress, http, parseAbi } = require("viem");
const { privateKeyToAccount } = require("viem/accounts");
const payAbi = parseAbi(["function pay(address owner,address recipient,uint256 amount,bytes32 paymentRef,uint64 expectedEpoch,uint64 deadline)"]);
const stablecoin = "0x456569838f1d43009A91ebA4263147Afd7233483";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function same(a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

async function main() {
  const action = process.argv[2] ?? "plan";
  check(["plan", "broadcast-local", "verify"].includes(action), "Use plan, broadcast-local or verify");
  const client = new SettlarkAgentPayClient({ baseUrl: required("SETTLARK_API_URL"), apiKey: required("SETTLARK_AGENT_PAY_API_KEY") });
  if (action === "verify") {
    const quoteId = required("AGENT_PAY_QUOTE_ID");
    const txHash = required("AGENT_PAY_TX_HASH");
    const result = await client.verify(quoteId, txHash);
    console.log(JSON.stringify(result));
    if (result.status !== "verified") process.exitCode = 2;
    return;
  }

  const chainId = Number(required("AGENT_PAY_CHAIN_ID"));
  const pinned = {
    chainId,
    token: getAddress(required("AGENT_PAY_TOKEN")),
    vault: getAddress(required("AGENT_PAY_VAULT")),
    agent: getAddress(required("AGENT_PAY_AGENT")),
    owner: getAddress(required("AGENT_PAY_OWNER")),
    recipient: getAddress(required("AGENT_PAY_RECIPIENT")),
  };
  check([44005, 31337, 440050].includes(chainId), "Only Aevum testnet, local Anvil and the local Aevum fork are supported");
  if (chainId === 44005 || chainId === 440050) check(same(pinned.token, stablecoin), "Aevum requires the official tUSD8 contract");
  const key = required("AGENT_PAY_IDEMPOTENCY_KEY");
  const maxAmount = required("AGENT_PAY_MAX_BASE_UNITS");
  check(/^[1-9][0-9]{0,76}$/.test(maxAmount), "AGENT_PAY_MAX_BASE_UNITS must be an integer in base units");
  const input = await readFile(required("AGENT_PAY_INPUT_FILE"), "utf8");
  check(input.trim() && Buffer.byteLength(input) <= 4096, "Input must be nonempty text up to 4096 UTF-8 bytes");
  const serviceId = "document-hash";
  function verifyTerms(terms) {
    check(terms.chainId === chainId && same(terms.token, pinned.token) &&
      same(terms.vault, pinned.vault) && same(terms.agent, pinned.agent) &&
      same(terms.owner, pinned.owner) && same(terms.recipient, pinned.recipient), "Server terms disagree with locally pinned chain, vault or parties");
  }

  const [config, catalog, budget] = await Promise.all([client.config(), client.discover(), client.budget()]);
  const service = catalog.services.find((entry) => entry.id === serviceId);
  check(config.enabled && config.chainId === chainId && same(config.token, pinned.token) && same(config.vault, pinned.vault), "Unexpected or disabled deployment");
  check(service && same(service.recipient, pinned.recipient) && BigInt(service.amount) <= BigInt(maxAmount), "Service recipient or price exceeds local limits");
  verifyTerms(budget);

  const accepted = await client.quote({ serviceId, input, idempotencyKey: key });
  verifyTerms(accepted);
  check(accepted.serviceId === serviceId && accepted.amount === service.amount && BigInt(accepted.amount) <= BigInt(maxAmount), "Quote differs from accepted service and approved maximum");
  if (accepted.status === "verified") {
    // Same idempotency key and service input return the original result, never a second payment.
    console.log(JSON.stringify(await client.receipt(accepted.quoteId)));
    return;
  }
  check(accepted.status === "quoted" || accepted.status === "prepared", "Quote cannot prepare another transaction; use verify with the existing hash");
  check(budget.active && !budget.frozen && budget.allowed && BigInt(budget.remaining) >= BigInt(accepted.amount), "Agent budget or allowlist does not permit the payment");
  const prepared = assertAgentPayPrepared(accepted, await client.prepare(accepted.quoteId), pinned);
  const args = [pinned.owner, pinned.recipient, BigInt(accepted.amount), prepared.paymentRef, BigInt(prepared.epoch), BigInt(prepared.deadline)];
  const data = encodeFunctionData({ abi: payAbi, functionName: "pay", args });
  check(same(data, prepared.transaction.data), "Preparation does not encode the exact reviewed pay() terms");
  console.log(JSON.stringify({ status: "prepared", quoteId: accepted.quoteId, chainId, token: pinned.token, vault: pinned.vault, amount: accepted.amount, recipient: pinned.recipient, deadline: String(prepared.deadline) }));
  if (action !== "broadcast-local") return;

  check([31337, 440050].includes(chainId), "This example intentionally never broadcasts to a remote chain");
  const rpc = new URL(required("AGENT_PAY_LOCAL_RPC"));
  check(["localhost", "127.0.0.1", "[::1]"].includes(rpc.hostname) && rpc.protocol === "http:" && !rpc.username && !rpc.password && !rpc.search && !rpc.hash, "Local broadcast requires an HTTP loopback RPC");
  const account = privateKeyToAccount(required("AGENT_PAY_LOCAL_AGENT_PRIVATE_KEY"));
  check(same(account.address, pinned.agent), "Local signer is not the approved agent wallet");
  const transport = http(rpc.href, { retryCount: 0 });
  const chain = defineChain({ id: chainId, name: "Local SETTLARK demo", nativeCurrency: { name: "Local Gas", symbol: "TEST", decimals: 18 }, rpcUrls: { default: { http: [rpc.href] } } });
  const reads = createPublicClient({ chain, transport });
  check(await reads.getChainId() === chainId, "Local RPC returned a different chain ID");
  const { request } = await reads.simulateContract({ account: account.address, address: pinned.vault, abi: payAbi, functionName: "pay", args });
  const wallet = createWalletClient({ account, chain, transport });
  const hash = await wallet.writeContract(request);
  console.log(JSON.stringify({ status: "broadcast", quoteId: accepted.quoteId, txHash: hash }));
  for (let attempt = 0; attempt < 15; attempt++) {
    const verified = await client.verify(accepted.quoteId, hash);
    if (verified.status === "verified") {
      const expectedDigest = createHash("sha256").update(input).digest("hex");
      check(verified.result?.algorithm === "SHA-256" && verified.result.digest === expectedDigest, "Verified result does not match the original text fingerprint");
      console.log(JSON.stringify(verified));
      return;
    }
    check(verified.status === "confirming", "Unexpected verification state");
    await setTimeout(2000);
  }
  process.exitCode = 2;
  console.error("Awaiting confirmation. Save the printed quote ID and tx hash; run verify rather than sending again.");
}

try {
  await main();
} catch (error) {
  // Never include a transport exception body (it may include configuration).
  const explain = error instanceof Error ? error.message.split("\n")[0] : "Unknown error";
  console.error(explain.replace(/0x[0-9a-f]{64}|sl_agent_[\w-]+/ig, "[redacted]"));
  process.exitCode = 1;
}
