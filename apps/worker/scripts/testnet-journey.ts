/**
 * One real Aevum TESTNET journey (chain 44005 only): quotes -> plan -> payer funds escrow -> worker executes and verifies
 * three signed provider receipts -> worker settles -> indexer marks SETTLED. Amounts are scaled down on purpose.
 *
 * Needs, from the environment (never printed): PAYER_PRIVATE_KEY, WORKER_PRIVATE_KEY, plus public
 * MERCHANT_ADDRESS, FEE_RECIPIENT_ADDRESS, ESCROW_ADDRESS, TEST_DATABASE_URL (scratch Postgres), PROVIDER_KEYS_FILE.
 * Providers run on 127.0.0.1 inside this process. Refuses to broadcast unless the RPC reports chain 44005.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync, chmodSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { Server } from "node:http";
import postgres from "postgres";
import { createWalletClient, getAddress, http, keccak256, stringToBytes, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { AEVUM, AEVUM_CHAIN_ID, TUSD8_ADDRESS, erc20Abi, escrowAbi, explorerTx, hashRecipientCaps, orderIdOf, publicClientFor } from "@settlark/chain";
import { createTestDatabase } from "@settlark/db/testing";
import { RESEARCH_REPORT_TEMPLATE, outputHashOf, workflowContentHash } from "@settlark/core";
import { collectQuotes, escrowTermsFromPlan, httpTransport, planOrder, toStoredPlan, type RegistryProvider } from "@settlark/agent";
import { createProvider, fixtureFx, marketHandler, reportHandler, serveProvider, statsHandler } from "@settlark/providers";
import { encryptSecret } from "../src/crypto.js";
import type { Env } from "../src/env.js";
import { applyFinalEvents } from "../src/effects.js";
import { runIndexer } from "../src/indexer.js";
import { watchedContracts } from "../src/abi.js";
import { loadOrder, providerLookup } from "../src/agent.js";
import { viemChainPort } from "../src/execute/chainPort.js";
import { executeOrder } from "../src/execute/executor.js";

const need = (n: string) => {
  const v = process.env[n]?.trim();
  if (!v) throw new Error(`${n} is required`);
  return v;
};
const RPC = process.env.RPC_URL?.trim() || "https://rpc-test.qday.info";
const addr = (n: string) => getAddress(need(n)) as Address;

// Scaled-down demo economics (0.2 tUSD8 total, same proportions as the 2 tUSD8 reference order).
const POLICY = { price: 200_000n, maxProviderCost: 120_000n, feeBps: 100n, minMarginBps: 2_000n };
const PROVIDERS = [
  { key: "fx-primary", type: "market-data", schema: "fx-rates.v1", price: 30_000n, run: marketHandler(fixtureFx, "fixture: deterministic snapshot") },
  { key: "stats", type: "statistics", schema: "stats.v1", price: 20_000n, run: statsHandler },
  { key: "report", type: "report", schema: "report.v1", price: 25_000n, run: reportHandler },
] as const;

async function main() {
  const client = publicClientFor(AEVUM_CHAIN_ID, RPC);
  const chainId = await client.getChainId();
  if (chainId !== AEVUM_CHAIN_ID) throw new Error(`RPC reports chain ${chainId}, expected ${AEVUM_CHAIN_ID}. Refusing to broadcast.`);

  const payerAcct = privateKeyToAccount(need("PAYER_PRIVATE_KEY") as Hex);
  const workerAcct = privateKeyToAccount(need("WORKER_PRIVATE_KEY") as Hex);
  const payer = getAddress(payerAcct.address) as Address;
  const agent = getAddress(workerAcct.address) as Address;
  if (payer !== addr("PAYER_ADDRESS") || agent !== addr("WORKER_ADDRESS")) throw new Error("key/address mismatch");
  const merchant = addr("MERCHANT_ADDRESS");
  const feeRecipient = addr("FEE_RECIPIENT_ADDRESS");
  const escrow = addr("ESCROW_ADDRESS");
  const token = TUSD8_ADDRESS;

  // Provider payout wallets: generated once, keys kept in a chmod-600 file outside the repo, never printed.
  const keysFile = need("PROVIDER_KEYS_FILE");
  if (!existsSync(keysFile)) {
    mkdirSync(path.dirname(keysFile), { recursive: true });
    writeFileSync(keysFile, PROVIDERS.map((p) => `PROVIDER_${p.key.toUpperCase().replace(/-/g, "_")}_PRIVATE_KEY=${generatePrivateKey()}`).join("\n") + "\n", { mode: 0o600 });
    chmodSync(keysFile, 0o600);
  }
  const keyEnv = Object.fromEntries(readFileSync(keysFile, "utf8").split("\n").filter(Boolean).map((l) => l.split("=") as [string, string]));
  const payouts: Record<string, Address> = {};
  for (const p of PROVIDERS) payouts[p.key] = getAddress(privateKeyToAccount(keyEnv[`PROVIDER_${p.key.toUpperCase().replace(/-/g, "_")}_PRIVATE_KEY`] as Hex).address) as Address;

  const bal = async (a: Address) => (await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [a] })) as bigint;
  const accounts = { payer, merchant, feeRecipient, ...Object.fromEntries(PROVIDERS.map((p) => [p.key, payouts[p.key]!])) } as Record<string, Address>;
  const before: Record<string, bigint> = {};
  for (const [k, a] of Object.entries(accounts)) before[k] = await bal(a);
  if (before.payer! < POLICY.price) throw new Error(`payer holds ${before.payer} base units, needs ${POLICY.price}`);
  const liabilitiesBefore = (await client.readContract({ address: escrow, abi: escrowAbi, functionName: "totalLiabilities" })) as bigint;

  const ENC = randomBytes(32).toString("hex"); // scratch run only
  const db = await createTestDatabase();
  const sql = postgres(db.url, { max: 4, onnotice: () => {} });
  const servers: Server[] = [];
  const txs: { step: string; hash: Hex; block: string; explorer: string | null }[] = [];
  const gasPrice = await client.getGasPrice();
  const wallet = (account: typeof payerAcct) => createWalletClient({ account, chain: AEVUM, transport: http(RPC) });
  async function send(step: string, account: typeof payerAcct, req: { to: Address; data: Hex }) {
    if ((await client.getChainId()) !== AEVUM_CHAIN_ID) throw new Error("chain id changed; aborting");
    const hash = await wallet(account).sendTransaction({ ...req, account, chain: AEVUM, gasPrice, type: "legacy" });
    const r = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    txs.push({ step, hash, block: r.blockNumber.toString(), explorer: explorerTx(AEVUM_CHAIN_ID, hash) });
    return { hash, status: r.status };
  }

  try {
    const head = await client.getBlockNumber();
    const env: Env = {
      databaseUrl: db.url, chainId: AEVUM_CHAIN_ID, rpcUrl: RPC, settlarkEnv: "development", workerId: "testnet-journey", pollMs: 1000,
      checkout: null, escrow, claimEscrow: null, batchPayout: null, subscription: null, signerKey: "", encryptionKey: ENC,
      payrollExecution: false, subscriptionExecution: false, webhookAllowLoopback: false, startBlock: Number(head),
    };
    const [userId] = (await sql<{ id: string }[]>`insert into users (display_name) values ('merchant') returning id`).map((r) => r.id) as [string];
    const [orgId] = (await sql<{ id: string }[]>`insert into organizations (name, slug, owner_id) values ('Testnet demo', 'testnet-demo', ${userId}) returning id`).map((r) => r.id) as [string];
    await sql`insert into memberships (org_id, user_id, role) values (${orgId}, ${userId}, 'owner')`;
    const [wf] = await sql<{ id: string }[]>`insert into workflows (org_id, name, status) values (${orgId}, 'Research report', 'published') returning id`;
    const workflowHash = workflowContentHash({ graph: RESEARCH_REPORT_TEMPLATE, price: POLICY.price.toString(), maxProviderCost: POLICY.maxProviderCost.toString(), feeBps: 100, minMarginBps: 2000 });
    const [ver] = await sql<{ id: string }[]>`
      insert into workflow_versions (workflow_id, version, graph, price, max_provider_cost, fee_bps, min_margin_bps, content_hash, published_at)
      values (${wf!.id}, 1, ${sql.json(RESEARCH_REPORT_TEMPLATE as never)}, ${POLICY.price.toString()}, ${POLICY.maxProviderCost.toString()}, 100, 2000, ${workflowHash}, now()) returning id`;

    const registry: RegistryProvider[] = [];
    for (const p of PROVIDERS) {
      const secret = randomBytes(24).toString("hex");
      const [row] = await sql<{ id: string }[]>`
        insert into providers (org_id, name, service_type, payout_address, wallet_verified, endpoint, output_schema, price, availability_bps)
        values (${orgId}, ${p.key}, ${p.type}, ${payouts[p.key]!}, true, 'pending', ${p.schema}, ${p.price.toString()}, 9900) returning id`;
      const provider = createProvider({ providerId: row!.id, recipient: payouts[p.key]!, secret, serviceType: p.type, outputSchema: p.schema, price: p.price, run: p.run, quoteTtlMs: 30 * 60_000 });
      const { server, url } = await serveProvider(provider);
      servers.push(server);
      await sql`update providers set endpoint = ${url} where id = ${row!.id}`;
      await sql`insert into provider_secrets (provider_id, ciphertext) values (${row!.id}, ${encryptSecret(ENC, secret)})`;
      registry.push({ id: row!.id, endpoint: url, payoutAddress: payouts[p.key]!, secret, serviceType: p.type, outputSchema: p.schema, approved: true, active: true, availabilityBps: 9900 });
    }
    await sql`insert into agent_grants (org_id, user_id, agent_address, chain_id, policy_version, max_per_action, aggregate_cap, expiry)
      values (${orgId}, ${userId}, ${agent}, ${AEVUM_CHAIN_ID}, 1, '50000', '1000000', now() + interval '7 days')`;
    await runIndexer(sql, env, watchedContracts(env));

    // 1. plan from live signed quotes
    const requestId = `testnet_${Date.now()}_${randomBytes(3).toString("hex")}`;
    const transport = httpTransport({ allowLoopback: true });
    const quotes = await collectQuotes({ graph: RESEARCH_REPORT_TEMPLATE, requestId, workflowHash, providers: registry, transport, now: Date.now() });
    if (quotes.rejected.length) throw new Error(`quotes rejected: ${JSON.stringify(quotes.rejected)}`);
    const plan = planOrder(RESEARCH_REPORT_TEMPLATE, quotes.candidates, { ...POLICY, customerMax: POLICY.price, now: Date.now() });
    if (!plan.ok) throw new Error(plan.reason);
    const latest = await client.getBlock();
    const draft = escrowTermsFromPlan(plan, { payer, merchant, agent, feeRecipient, expiry: latest.timestamp + 86_400n, policyVersion: 1n, workflowHash }, 2000);
    const recipientsHash = hashRecipientCaps(draft.caps);
    const stored = toStoredPlan(plan, quotes.signatures, workflowHash, draft, recipientsHash);
    const orderRef = keccak256(stringToBytes(requestId));
    const orderId = orderIdOf(AEVUM_CHAIN_ID, escrow, payer, orderRef);
    const [row] = await sql<{ id: string }[]>`
      insert into orders (org_id, workflow_version_id, payer_address, status, ledger, gross, max_provider_cost, fee, min_margin_bps, chain_id,
        order_key, order_ref, policy_version, workflow_hash, agent_address, plan, plan_hash, recipients_hash)
      values (${orgId}, ${ver!.id}, ${payer}, 'QUOTED', 'aevum', ${plan.economics.gross}, ${plan.economics.maxProviderCost}, ${plan.economics.fee}, 2000, ${AEVUM_CHAIN_ID},
        ${orderId}, ${orderRef}, 1, ${workflowHash}, ${agent}, ${sql.json(stored as never)}, ${plan.planHash}, ${recipientsHash}) returning id`;
    const id = row!.id;

    // 2. payer approves the exact gross and funds the escrow
    const { encodeFunctionData } = await import("viem");
    const terms = { ...draft.terms, recipientsHash };
    const a = await send("payer approve exact gross", payerAcct, { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [escrow, draft.terms.grossPrice] }) });
    if (a.status !== "success") throw new Error("approve reverted");
    const f = await send("payer fund escrow", payerAcct, { to: escrow, data: encodeFunctionData({ abi: escrowAbi, functionName: "fund", args: [orderRef, terms, draft.caps] }) });
    if (f.status !== "success") throw new Error("fund reverted");

    const statusOf = async () => (await sql<{ status: string }[]>`select status from orders where id = ${id}`)[0]!.status;
    async function indexUntil(target: string, label: string) {
      const deadline = Date.now() + 15 * 60_000;
      while (Date.now() < deadline) {
        const contracts = watchedContracts(env);
        const { client: c } = await runIndexer(sql, env, contracts);
        await applyFinalEvents(sql, c!, env.chainId, contracts);
        if ((await statusOf()) === target) return;
        await new Promise((r) => setTimeout(r, 5000));
      }
      throw new Error(`timed out waiting for ${label}; order status ${await statusOf()}`);
    }
    await indexUntil("FUNDED", "FUNDED after finality");

    // 3. worker executes, verifies receipts, settles
    const result = await executeOrder(
      {
        sql,
        chain: viemChainPort({
          client,
          chainId: AEVUM_CHAIN_ID,
          escrow,
          agent,
          send: async (_intent, data) => {
            const r = await send("worker settle", workerAcct, { to: escrow, data });
            return { state: r.status === "success" ? "confirmed" : "reverted", txHash: r.hash };
          },
        }),
        transport,
        provider: providerLookup(sql, ENC),
      },
      (await loadOrder(sql, id))!,
    );
    if (result.state !== "settlement_submitted") throw new Error(`executor ended in ${result.state}`);
    await indexUntil("SETTLED", "SETTLED after finality");

    const after: Record<string, bigint> = {};
    for (const [k, a2] of Object.entries(accounts)) after[k] = await bal(a2);
    const deltas = Object.fromEntries(Object.keys(accounts).map((k) => [k, (after[k]! - before[k]!).toString()]));
    const state = (await client.readContract({ address: escrow, abi: escrowAbi, functionName: "stateOf", args: [orderId] })) as readonly unknown[];
    const liabilitiesAfter = (await client.readContract({ address: escrow, abi: escrowAbi, functionName: "totalLiabilities" })) as bigint;
    const [o] = await sql<{ deliverable: unknown; output_hash: string; receipt_hash: string }[]>`select deliverable, output_hash, receipt_hash from orders where id = ${id}`;
    const steps = await sql<{ node_id: string; status: string }[]>`select s.node_id, s.status from workflow_steps s join workflow_runs r on r.id = s.run_id where r.order_id = ${id} order by s.node_id`;
    const report = {
      network: "Aevum testnet", chainId: AEVUM_CHAIN_ID, escrow, token, orderId, orderRef,
      amountsBaseUnits: { gross: POLICY.price.toString(), maxProviderCost: POLICY.maxProviderCost.toString(), providers: Object.fromEntries(PROVIDERS.map((p) => [p.key, p.price.toString()])), fee: plan.economics.fee, merchantNet: plan.economics.merchantNet },
      addresses: accounts,
      balanceDeltaBaseUnits: deltas,
      escrowStatusAfter: Number(state[0]), escrowStatusNames: "0 None,1 Funded,2 Running,3 Settled,4 Refunded,5 Partial",
      totalLiabilitiesBefore: liabilitiesBefore.toString(), totalLiabilitiesAfter: liabilitiesAfter.toString(),
      outputHashMatchesDeliverable: outputHashOf(o!.deliverable) === o!.output_hash, outputHash: o!.output_hash, receiptHash: o!.receipt_hash,
      steps: steps.map((s) => `${s.node_id}:${s.status}`),
      orderStatus: await statusOf(),
      transactions: txs,
      note: "Providers are SETTLARK-operated local processes (not independent). Scratch Postgres was used for plan state.",
    };
    console.log(JSON.stringify(report, null, 2));
  } finally {
    servers.forEach((s) => s.close());
    await sql.end();
    await db.drop();
  }
}

main().catch((e) => {
  console.error(`journey failed: ${e instanceof Error ? e.message : "unknown error"}`);
  process.exit(1);
});
