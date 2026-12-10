// Full HTTP + PostgreSQL + local Anvil lifecycle (default), or explicitly funded Aevum testnet.
// No third-party API, real funds, shared databases, mainnet or unscoped signing.
import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import {
  createPublicClient, createTestClient, createWalletClient, defineChain, decodeFunctionData, encodeDeployData, encodeFunctionData, erc20Abi, getAddress, http, parseEther,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const origin = "http://127.0.0.1:3143";
const live = process.argv[2] === "--aevum";
assert(process.argv.length === (live ? 3 : 2), "Expected no flag (local) or --aevum");
if (live) assert.equal(process.env.AGENT_PAY_ALLOW_AEVUM, "true", "Live testnet broadcast consent not set");
const expectedChain = live ? 44005 : 31337;
const rpcUrl = live ? "https://rpc-test.qday.info" : "http://127.0.0.1:8545";
const aevumToken = "0x456569838f1d43009A91ebA4263147Afd7233483"; // gitleaks:allow Public ERC-20 contract address, not a credential.
const database = new URL(process.env.TEST_DATABASE_URL ?? "postgresql://settlark@127.0.0.1:55436/postgres");
assert.equal(database.protocol, "postgresql:");
assert.equal(database.hostname, "127.0.0.1");
const artifact = (name) => JSON.parse(readFileSync(
  new URL(`../../../contracts/out/${name}.sol/${name}.json`, import.meta.url), "utf8",
));
const mockArtifact = artifact("MockUSD8");
const vaultArtifact = artifact("SettlarkAgentVault");
const transport = http(rpcUrl, { retryCount: 0 });
const chain = defineChain({
  id: expectedChain, name: live ? "QDay Aevum Testnet" : "Local Agent Pay verification",
  nativeCurrency: { name: "Test gas", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
});
const pub = createPublicClient({ chain, transport });
const test = live ? null : createTestClient({ chain, transport, mode: "anvil" });
assert.equal(await pub.getChainId(), expectedChain);
const keysPath = live ? process.env.AGENT_PAY_TEST_KEYS_FILE : undefined;
if (live) {
  assert(keysPath && isAbsolute(keysPath), "An absolute test-only signer file path is required");
  assert.equal(statSync(keysPath).mode & 0o077, 0, "Restrict test key file permissions");
}
const keys = keysPath ? JSON.parse(readFileSync(keysPath, "utf8")) : null;
const identity = (role) => {
  const key = keys ? keys[role] : generatePrivateKey();
  assert(typeof key === "string" && /^0x[0-9a-f]{64}$/i.test(key), "Invalid test-only signer input");
  return privateKeyToAccount(key);
};
const owner = identity("owner");
const agent = identity("agent");
const seller = identity("seller");
assert.equal(new Set([owner.address, agent.address, seller.address]).size, 3);
const other = privateKeyToAccount(generatePrivateKey());
const wallet = (account) => createWalletClient({ chain, transport, account });
if (test) for (const account of [owner, agent, other]) await test.setBalance({ address: account.address, value: parseEther("5") });
const expectedStart = live ? 100_000n : 1_000_000n;
const deployedToken = live ? aevumToken : (await mined(await wallet(owner).deployContract({
  abi: mockArtifact.abi, bytecode: mockArtifact.bytecode.object,
}))).contractAddress;
assert(deployedToken);
const token = getAddress(deployedToken);
if (live) {
  const [code, decimals, balance, gas] = await Promise.all([
    pub.getCode({ address: token }),
    pub.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }),
    pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [owner.address] }),
    pub.getBalance({ address: owner.address }),
  ]);
  assert(code && code !== "0x");
  assert.equal(decimals, 6);
  assert(balance >= expectedStart && gas >= parseEther("0.01"), "Fund the dedicated wallet with at least 0.10 tUSD8 and 0.01 tQDAY");
}
let authorizedGasWei = 0n;
async function gasLimit(account, data, to, value = 0n) {
  if (!live) return {};
  assert.equal(await pub.getChainId(), 44005);
  const gasPrice = await pub.getGasPrice();
  const gas = (await pub.estimateGas({ account, data, to, value })) * 120n / 100n + 1n;
  authorizedGasWei += gasPrice * gas + value;
  assert(authorizedGasWei <= parseEther("0.01"), "Live test gas and agent top-up exceed the 0.01 tQDAY budget");
  return { gas, gasPrice };
}

async function mined(hash) {
  const receipt = await pub.waitForTransactionReceipt({ hash });
  assert.equal(receipt.status, "success");
  return receipt;
}
const deploymentData = encodeDeployData({ abi: vaultArtifact.abi, bytecode: vaultArtifact.bytecode.object, args: [token] });
const deployed = await mined(await wallet(owner).deployContract({
  abi: vaultArtifact.abi, bytecode: vaultArtifact.bytecode.object, args: [token],
  ...await gasLimit(owner.address, deploymentData),
}));
assert(deployed.contractAddress);
const vault = getAddress(deployed.contractAddress);
if (live) {
  console.log(JSON.stringify({ chainId: 44005, vault, deployHash: deployed.transactionHash }));
  if (await pub.getBalance({ address: agent.address }) < parseEther("0.0005")) {
    const value = parseEther("0.0005");
    await mined(await wallet(owner).sendTransaction({
      to: agent.address, value, ...await gasLimit(owner.address, undefined, agent.address, value),
    }));
  }
}
const write = (account, address, abi, functionName, args) =>
  minedAfterSimulation(account, { address, abi, functionName, args });
async function minedAfterSimulation(account, call) {
  const { request } = await pub.simulateContract({ account, ...call });
  return mined(await wallet(account).writeContract({
    ...request, ...await gasLimit(account.address, encodeFunctionData(call), call.address),
  }));
}
const vaultWrite = (name, ...args) => write(owner, vault, vaultArtifact.abi, name, args);
const amount = 10_000n;
const readToken = (account) => pub.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [account] });
const readVault = () => pub.readContract({ address: vault, abi: vaultArtifact.abi, functionName: "balanceOfOwner", args: [owner.address] });

if (!live) await write(owner, token, mockArtifact.abi, "mint", [owner.address, expectedStart]);
const initialOwner = await readToken(owner.address);
const initialSeller = await readToken(seller.address);

const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", "3143"], {
  cwd: new URL("../", import.meta.url), stdio: "inherit",
  env: {
    ...process.env, NEXT_TELEMETRY_DISABLED: "1", APP_ORIGIN: origin, NEXT_PUBLIC_APP_ORIGIN: origin,
    SETTLARK_ENV: "development", CHAIN_ID: String(expectedChain), NEXT_PUBLIC_CHAIN_ID: String(expectedChain), RPC_URL: rpcUrl,
    NEXT_PUBLIC_RPC_URL: rpcUrl, DATABASE_URL: database.toString(), TUSD8_ADDRESS: token,
    NEXT_PUBLIC_TUSD8_ADDRESS: token, SESSION_SECRET: randomBytes(32).toString("hex"), ENCRYPTION_KEY: randomBytes(32).toString("hex"),
    AGENT_PAY_ENABLED: "true", AGENT_VAULT_ADDRESS: vault, AGENT_PAY_SELLER_ADDRESS: seller.address,
  },
});

const jsonHeaders = { "content-type": "application/json", origin };
async function api(method, path, data, headers = {}) {
  const response = await fetch(`${origin}/api/v1/${path}`, {
    method, headers: { ...jsonHeaders, ...headers }, body: data === undefined ? undefined : JSON.stringify(data),
    signal: globalThis.AbortSignal.timeout(30_000),
  });
  return { response, body: await response.json() };
}
async function status(method, path, expected, data, headers) {
  const res = await api(method, path, data, headers);
  assert.equal(res.response.status, expected, `${method} ${path}: HTTP ${res.response.status} (${res.body?.code ?? "no code"})`);
  return res;
}
async function signIn(account) {
  const { body } = await status("POST", "auth/challenge", 200, { address: account.address, chainId: expectedChain });
  const signature = await account.signMessage({ message: body.message });
  const { response } = await status("POST", "auth/verify", 200, { message: body.message, signature });
  const pairs = response.headers.getSetCookie().map((c) => c.split(";")[0]);
  const csrf = decodeURIComponent(pairs.find((p) => p.startsWith("sl_csrf="))?.slice(8) ?? "");
  assert(csrf);
  return { cookie: pairs.join("; "), "x-settlark-csrf": csrf };
}
try {
  let ready = false;
  for (let i = 0; i < 60 && app.exitCode === null; i++) {
    try {
      ready = (await api("GET", "agent-pay/config")).body.enabled === true;
      if (ready) break;
    } catch { /* Dev server is starting. */ }
    await wait(500);
  }
  assert(ready, "Agent Pay test server did not become ready");
  const catalog = (await status("GET", "agent-pay/services", 200)).body;
  assert.equal(catalog.services[0].recipient, seller.address);
  assert.equal(catalog.services[0].amount, amount.toString());
  const ownerHeaders = await signIn(owner);
  const otherHeaders = await signIn(other);
  await write(owner, token, erc20Abi, "approve", [vault, expectedStart]);
  const depositReceipt = await vaultWrite("deposit", expectedStart);
  const expiry = (await pub.getBlock()).timestamp + 86_400n;
  const grantReceipt = await vaultWrite("grant", agent.address, expiry, live ? 20_000n : 100_000n,
    live ? 80_000n : 500_000n, live ? 50_000n : 300_000n, [seller.address]);
  if (live) console.log(JSON.stringify({ deposit: depositReceipt.transactionHash, grant: grantReceipt.transactionHash }));
  await status("POST", "agent-pay/credentials", 403, { agent: agent.address }, { cookie: ownerHeaders.cookie });
  const issued = (await status("POST", "agent-pay/credentials", 201, { agent: agent.address, owner: owner.address }, ownerHeaders)).body;
  const headers = { authorization: `Bearer ${issued.token}` };
  const list = (await status("GET", "agent-pay/credentials", 200, undefined, otherHeaders)).body;
  assert.equal(list.credentials.length, 0);
  const budget = (await status("GET", "agent-pay/budget", 200, undefined, headers)).body;
  assert.equal(budget.balance, expectedStart.toString());
  assert.equal(budget.remaining, live ? "20000" : "100000");
  const input = "Fresh local-only Agent Pay verification.";
  const request = { serviceId: "document-hash", input, idempotencyKey: randomBytes(16).toString("hex") };
  const quote = (await status("POST", "agent-pay/quote", 201, request, headers)).body;
  const retry = (await status("POST", "agent-pay/quote", 200, request, headers)).body;
  assert.equal(quote.quoteId, retry.quoteId);
  await status("POST", "agent-pay/quote", 409, { ...request, input: "Different request" }, headers);
  await status("GET", `agent-pay/receipt/${quote.quoteId}`, 404, undefined, otherHeaders);
  const { body: prepared } = await status("POST", "agent-pay/prepare", 200, { quoteId: quote.quoteId }, headers);
  assert.equal(prepared.transaction.from, agent.address);
  assert.equal(prepared.transaction.to, vault);
  const decoded = decodeFunctionData({ abi: vaultArtifact.abi, data: prepared.transaction.data });
  assert.equal(decoded.functionName, "pay");
  assert.deepEqual(decoded.args.map((part) => typeof part === "string" ? part.toLowerCase() : part),
    [owner.address.toLowerCase(), seller.address.toLowerCase(), amount, prepared.paymentRef, 1n, BigInt(prepared.deadline)]);
  const paid = await mined(await wallet(agent).sendTransaction({
    to: vault, data: prepared.transaction.data, ...await gasLimit(agent.address, prepared.transaction.data, vault),
  }));
  if (live) console.log(JSON.stringify({ payment: paid.transactionHash, block: paid.blockNumber.toString() }));
  if (test) {
    await status("POST", "agent-pay/verify", 202, { quoteId: quote.quoteId, txHash: paid.transactionHash }, headers);
    assert.equal((await status("GET", `agent-pay/receipt/${quote.quoteId}`, 200, undefined, headers)).body.result, undefined);
    await test.mine({ blocks: 5 });
  } else {
    for (let attempt = 0; await pub.getBlockNumber({ cacheTime: 0 }) < paid.blockNumber + 5n; attempt++) {
      assert(attempt < 40, "Payment mined; finality wait timed out. Recheck the same transaction.");
      await wait(2_000);
    }
  }
  const paidInfo = (await status("POST", "agent-pay/verify", 200, { quoteId: quote.quoteId, txHash: paid.transactionHash }, headers)).body;
  assert.equal(paidInfo.status, "verified");
  assert.equal(paidInfo.receipt.txHash, paid.transactionHash);
  assert.equal(paidInfo.receipt.explorer, live ? `https://explorer-test.qday.info/tx/${paid.transactionHash}` : null);
  assert.equal(paidInfo.result.digest, createHash("sha256").update(input).digest("hex"));
  await status("POST", "agent-pay/verify", 200, { quoteId: quote.quoteId, txHash: paid.transactionHash }, headers);
  assert.equal(await readToken(seller.address), initialSeller + amount);
  assert.equal(await readVault(), expectedStart - amount);

  const revoked = await vaultWrite("revoke", agent.address);
  const secondQuote = (await status("POST", "agent-pay/quote", 201, { ...request, idempotencyKey: randomBytes(16).toString("hex") }, headers)).body;
  await status("POST", "agent-pay/prepare", 409, { quoteId: secondQuote.quoteId }, headers);
  await status("DELETE", `agent-pay/credentials/${issued.id}`, 200, undefined, ownerHeaders);
  await status("GET", "agent-pay/budget", 401, undefined, headers);
  const withdrawn = await vaultWrite("withdraw", expectedStart - amount);
  assert.equal(await readVault(), 0n);
  assert.equal(await readToken(owner.address), initialOwner - amount);
  if (live) console.log(JSON.stringify({ payment: paid.transactionHash, revoked: revoked.transactionHash, withdrawn: withdrawn.transactionHash }));
  console.log(`PASS: local HTTP + PostgreSQL + ${live ? "Aevum testnet" : "Anvil"} deposit, policy, quote, paid receipt after finality, isolation, replay, revoke, and withdrawal.`);
} finally {
  app.kill("SIGTERM");
}
