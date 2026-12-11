/**
 * Flagship end-to-end on a local anvil chain + real Postgres + real HTTP providers:
 *   plan from signed quotes -> payer funds escrow -> indexer marks FUNDED after finality -> worker executes the DAG,
 *   verifies every receipt and the deliverable -> settles from verified charges -> indexer marks SETTLED.
 * Plus negative paths: primary failure uses the budget-safe fallback; fabricated delivery fails safely and the payer
 * refunds; a revoked agent is refused before any provider call; an over-budget plan is rejected.
 * Uses anvil's unlocked dev accounts over JSON-RPC: no private keys are present anywhere.
 */
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { getAddress, keccak256, stringToBytes, type Address, type Hex } from "viem";
import { LOCAL_ANVIL, escrowAbi, hashRecipientCaps, mockTokenAbi, orderIdOf } from "@settlark/chain";
import { anvilAvailable, startAnvil, type Anvil } from "@settlark/chain/testing";
import { createTestDatabase, testDatabaseAvailable } from "@settlark/db/testing";
import { RESEARCH_REPORT_TEMPLATE, workflowContentHash, outputHashOf } from "@settlark/core";
import { collectQuotes, escrowTermsFromPlan, httpTransport, planOrder, toStoredPlan, type RegistryProvider } from "@settlark/agent";
import { createProvider, fixtureFx, marketHandler, reportHandler, serveProvider, statsHandler, type Fault } from "@settlark/providers";
import { encryptSecret } from "../src/crypto.js";
import type { Sql } from "../src/db.js";
import type { Env } from "../src/env.js";
import { applyFinalEvents } from "../src/effects.js";
import { runIndexer } from "../src/indexer.js";
import { watchedContracts } from "../src/abi.js";
import { loadOrder, providerLookup } from "../src/agent.js";
import { viemChainPort } from "../src/execute/chainPort.js";
import { executeOrder, type ExecutorDeps } from "../src/execute/executor.js";

const ready = anvilAvailable() && testDatabaseAvailable();
const ENC = randomBytes(32).toString("hex"); // generated per run, never persisted

describe.runIf(ready)("flagship workflow on anvil + Postgres", () => {
  let anvil: Anvil;
  let db: { url: string; drop: () => Promise<void> };
  let sql: Sql;
  let token: Address, escrow: Address;
  let deployer: Address, payer: Address, merchant: Address, feeRecipient: Address, agent: Address;
  const payouts: Record<string, Address> = {};
  const faults: Record<string, Fault> = {};
  const servers: Server[] = [];
  const registry: RegistryProvider[] = [];
  let orgId: string, userId: string, versionId: string, workflowHash: Hex;
  let env: Env;
  let providerCalls = 0;
  const POLICY = { price: 2_000_000n, maxProviderCost: 1_200_000n, feeBps: 100n, minMarginBps: 2_000n };

  const balance = (a: Address) => anvil.publicClient.readContract({ address: token, abi: mockTokenAbi, functionName: "balanceOf", args: [a] }) as Promise<bigint>;
  const mine = (n = 6) => anvil.test.mine({ blocks: n });
  async function index() {
    await mine();
    const contracts = watchedContracts(env);
    const { client } = await runIndexer(sql, env, contracts);
    await applyFinalEvents(sql, client!, env.chainId, contracts);
  }
  async function status(orderId: string) {
    return (await sql<{ status: string }[]>`select status from orders where id = ${orderId}`)[0]!.status;
  }
  function deps(): ExecutorDeps {
    const transport = httpTransport({ allowLoopback: true });
    return {
      sql,
      chain: viemChainPort({
        client: anvil.publicClient,
        chainId: 31337,
        escrow,
        agent,
        send: async (_intent, data) => {
          const hash = await anvil.wallet(agent).sendTransaction({ to: escrow, data, account: agent, chain: LOCAL_ANVIL });
          const r = await anvil.publicClient.waitForTransactionReceipt({ hash });
          return { state: r.status === "success" ? "confirmed" : "reverted", txHash: hash };
        },
      }),
      transport: { post: async (e, p, b) => { if (p === "/execute") providerCalls++; return transport.post(e, p, b); } },
      provider: providerLookup(sql, ENC),
    };
  }

  beforeAll(async () => {
    anvil = await startAnvil();
    db = await createTestDatabase();
    sql = postgres(db.url, { max: 4, onnotice: () => {} });
    [deployer, payer, merchant, feeRecipient, agent] = anvil.accounts.slice(0, 5).map((a) => getAddress(a)) as Address[];
    token = await anvil.deploy("MockUSD8", [], deployer);
    escrow = await anvil.deploy("SettlarkWorkflowEscrow", [token, deployer], deployer);
    env = {
      databaseUrl: db.url, chainId: 31337, rpcUrl: anvil.url, settlarkEnv: "development", workerId: "e2e", pollMs: 1000,
      checkout: null, escrow, claimEscrow: null, batchPayout: null, subscription: null, signerKey: "", encryptionKey: ENC,
      payrollExecution: false, subscriptionExecution: false, webhookAllowLoopback: false, startBlock: 0,
    };

    [userId] = (await sql<{ id: string }[]>`insert into users (display_name) values ('merchant') returning id`).map((r) => r.id) as [string];
    [orgId] = (await sql<{ id: string }[]>`insert into organizations (name, slug, owner_id) values ('Acme', 'acme', ${userId}) returning id`).map((r) => r.id) as [string];
    await sql`insert into memberships (org_id, user_id, role) values (${orgId}, ${userId}, 'owner')`;
    const [wf] = await sql<{ id: string }[]>`insert into workflows (org_id, name, status) values (${orgId}, 'Research report', 'published') returning id`;
    workflowHash = workflowContentHash({ graph: RESEARCH_REPORT_TEMPLATE, price: POLICY.price.toString(), maxProviderCost: POLICY.maxProviderCost.toString(), feeBps: 100, minMarginBps: 2000 });
    const [ver] = await sql<{ id: string }[]>`
      insert into workflow_versions (workflow_id, version, graph, price, max_provider_cost, fee_bps, min_margin_bps, content_hash, published_at)
      values (${wf!.id}, 1, ${sql.json(RESEARCH_REPORT_TEMPLATE as never)}, ${POLICY.price.toString()}, ${POLICY.maxProviderCost.toString()}, 100, 2000, ${workflowHash}, now())
      returning id`;
    versionId = ver!.id;

    const specs = [
      { key: "fx-primary", type: "market-data", schema: "fx-rates.v1", price: 300_000n, run: marketHandler(fixtureFx, "fixture: deterministic snapshot"), acct: 5 },
      { key: "fx-backup", type: "market-data", schema: "fx-rates.v1", price: 350_000n, run: marketHandler(fixtureFx, "fixture: backup snapshot"), acct: 6 },
      { key: "stats", type: "statistics", schema: "stats.v1", price: 200_000n, run: statsHandler, acct: 7 },
      { key: "report", type: "report", schema: "report.v1", price: 250_000n, run: reportHandler, acct: 8 },
    ];
    for (const spec of specs) {
      const payout = getAddress(anvil.accounts[spec.acct]!);
      payouts[spec.key] = payout;
      faults[spec.key] = "none";
      const secret = randomBytes(24).toString("hex");
      const [row] = await sql<{ id: string }[]>`
        insert into providers (org_id, name, service_type, payout_address, wallet_verified, endpoint, output_schema, price, availability_bps)
        values (${orgId}, ${spec.key}, ${spec.type}, ${payout}, true, 'pending', ${spec.schema}, ${spec.price.toString()}, 9900) returning id`;
      const provider = createProvider({ providerId: row!.id, recipient: payout, secret, serviceType: spec.type, outputSchema: spec.schema, price: spec.price, run: spec.run, fault: () => faults[spec.key]!, quoteTtlMs: 30 * 60_000 });
      const { server, url } = await serveProvider(provider);
      servers.push(server);
      await sql`update providers set endpoint = ${url} where id = ${row!.id}`;
      await sql`insert into provider_secrets (provider_id, ciphertext) values (${row!.id}, ${encryptSecret(ENC, secret)})`;
      registry.push({ id: row!.id, endpoint: url, payoutAddress: payout, secret, serviceType: spec.type, outputSchema: spec.schema, approved: true, active: true, availabilityBps: 9900 });
    }
    await sql`
      insert into agent_grants (org_id, user_id, agent_address, chain_id, policy_version, max_per_action, aggregate_cap, expiry)
      values (${orgId}, ${userId}, ${agent}, 31337, 1, '500000', '10000000', now() + interval '7 days')`;
    // payer gets test tokens on the local mock only
    const mint = await anvil.wallet(deployer).writeContract({ address: token, abi: mockTokenAbi, functionName: "mint", args: [payer, 100_000_000n], account: deployer, chain: LOCAL_ANVIL });
    await anvil.publicClient.waitForTransactionReceipt({ hash: mint });
    // start the indexer at the current head
    await runIndexer(sql, env, watchedContracts(env));
  }, 120_000);

  afterAll(async () => {
    servers.forEach((s) => s.close());
    await sql?.end();
    await db?.drop();
    await anvil?.stop();
  });

  /** Plans from live signed quotes, records the order, and has the payer fund the escrow on chain. */
  async function planAndFund(label: string): Promise<{ id: string; orderId: Hex }> {
    const requestId = `ord_${label}_${randomBytes(4).toString("hex")}`;
    const quotes = await collectQuotes({ graph: RESEARCH_REPORT_TEMPLATE, requestId, workflowHash, providers: registry, transport: httpTransport({ allowLoopback: true }), now: Date.now() });
    expect(quotes.rejected).toEqual([]);
    const plan = planOrder(RESEARCH_REPORT_TEMPLATE, quotes.candidates, { ...POLICY, customerMax: POLICY.price, now: Date.now() });
    if (!plan.ok) throw new Error(plan.reason);
    const now = (await anvil.publicClient.getBlock()).timestamp;
    const draft = escrowTermsFromPlan(plan, { payer, merchant, agent, feeRecipient, expiry: now + 86_400n, policyVersion: 1n, workflowHash }, 2000);
    const recipientsHash = hashRecipientCaps(draft.caps);
    const stored = toStoredPlan(plan, quotes.signatures, workflowHash, draft, recipientsHash);
    const orderRef = keccak256(stringToBytes(requestId));
    const orderId = orderIdOf(31337, escrow, payer, orderRef);
    const [row] = await sql<{ id: string }[]>`
      insert into orders (org_id, workflow_version_id, payer_address, status, ledger, gross, max_provider_cost, fee, min_margin_bps, chain_id,
        order_key, order_ref, policy_version, workflow_hash, agent_address, plan, plan_hash, recipients_hash)
      values (${orgId}, ${versionId}, ${payer}, 'QUOTED', 'aevum', ${plan.economics.gross}, ${plan.economics.maxProviderCost}, ${plan.economics.fee}, 2000, 31337,
        ${orderId}, ${orderRef}, 1, ${workflowHash}, ${agent}, ${sql.json(stored as never)}, ${plan.planHash}, ${recipientsHash})
      returning id`;
    const terms = { ...draft.terms, recipientsHash };
    const w = anvil.wallet(payer);
    const approve = await w.writeContract({ address: token, abi: mockTokenAbi, functionName: "approve", args: [escrow, draft.terms.grossPrice], account: payer, chain: LOCAL_ANVIL });
    await anvil.publicClient.waitForTransactionReceipt({ hash: approve });
    const fund = await w.writeContract({ address: escrow, abi: escrowAbi, functionName: "fund", args: [orderRef, terms, draft.caps], account: payer, chain: LOCAL_ANVIL });
    expect((await anvil.publicClient.waitForTransactionReceipt({ hash: fund })).status).toBe("success");
    await index();
    expect(await status(row!.id)).toBe("FUNDED");
    return { id: row!.id, orderId };
  }

  it("happy path: executes all nodes, verifies receipts, settles exactly, indexer marks SETTLED", async () => {
    const before = { payer: await balance(payer), merchant: await balance(merchant), fee: await balance(feeRecipient), fx: await balance(payouts["fx-primary"]!), stats: await balance(payouts.stats!), report: await balance(payouts.report!) };
    const { id, orderId } = await planAndFund("happy");
    const result = await executeOrder(deps(), (await loadOrder(sql, id))!);
    expect(result.state).toBe("settlement_submitted");
    expect(await status(id)).toBe("SETTLEMENT_SUBMITTED");
    await index();
    expect(await status(id)).toBe("SETTLED");
    expect((await balance(payer)) - before.payer).toBe(-2_000_000n);
    expect((await balance(payouts["fx-primary"]!)) - before.fx).toBe(300_000n);
    expect((await balance(payouts.stats!)) - before.stats).toBe(200_000n);
    expect((await balance(payouts.report!)) - before.report).toBe(250_000n);
    expect((await balance(feeRecipient)) - before.fee).toBe(20_000n);
    expect((await balance(merchant)) - before.merchant).toBe(1_230_000n);
    const [o] = await sql<{ deliverable: unknown; output_hash: string; tx_settle: string }[]>`select deliverable, output_hash, tx_settle from orders where id = ${id}`;
    expect(outputHashOf(o!.deliverable)).toBe(o!.output_hash);
    const state = await anvil.publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: "stateOf", args: [orderId] });
    expect(state[0]).toBe(3); // Settled
    expect(await anvil.publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: "totalLiabilities" })).toBe(0n);
    const steps = await sql<{ node_id: string; status: string }[]>`select s.node_id, s.status from workflow_steps s join workflow_runs r on r.id = s.run_id where r.order_id = ${id} order by s.node_id`;
    expect(steps.map((s) => `${s.node_id}:${s.status}`)).toEqual(["analytics:verified", "market:verified", "report:verified"]);
    // idempotent: re-running the job does not settle twice
    const again = await executeOrder(deps(), (await loadOrder(sql, id))!);
    expect(again.state).toBe("already");
  }, 120_000);

  it("primary provider failure uses the planned fallback and stays within budget", async () => {
    faults["fx-primary"] = "fail";
    const backup = await balance(payouts["fx-backup"]!);
    const { id } = await planAndFund("fallback");
    const result = await executeOrder({ ...deps(), maxPrimaryAttempts: 1 }, (await loadOrder(sql, id))!);
    expect(result.state).toBe("settlement_submitted");
    await index();
    expect(await status(id)).toBe("SETTLED");
    expect((await balance(payouts["fx-backup"]!)) - backup).toBe(350_000n);
    faults["fx-primary"] = "none";
  }, 120_000);

  it("rechecks the fallback quote under the provider's current signing key before execution", async () => {
    const { id } = await planAndFund("fallback-key-rotation");
    const base = deps();
    const backup = registry.find((provider) => provider.payoutAddress === payouts["fx-backup"])!;
    const calls = providerCalls;
    faults["fx-primary"] = "fail";
    try {
      const result = await executeOrder({
        ...base,
        maxPrimaryAttempts: 1,
        provider: async (providerId) => {
          const provider = await base.provider(providerId);
          return provider?.id === backup.id ? { ...provider, secret: randomBytes(24).toString("hex") } : provider;
        },
      }, (await loadOrder(sql, id))!);
      expect(result.state).toBe("failed");
      expect(await status(id)).toBe("REFUND_PENDING");
      expect(providerCalls - calls).toBe(1); // The primary was called. The invalid fallback was refused locally.
    } finally {
      faults["fx-primary"] = "none";
    }
  }, 120_000);

  it("fabricated delivery (receipt hash does not match output) fails safely; no settlement; payer refunds", async () => {
    faults.report = "wrong_hash";
    const { id, orderId } = await planAndFund("fake");
    const payerBefore = await balance(payer);
    const result = await executeOrder(deps(), (await loadOrder(sql, id))!);
    expect(result.state).toBe("failed");
    expect(await status(id)).toBe("REFUND_PENDING");
    const state = await anvil.publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: "stateOf", args: [orderId] });
    expect(state[0]).toBe(1); // still Funded: nothing was paid out
    const refund = await anvil.wallet(payer).writeContract({ address: escrow, abi: escrowAbi, functionName: "refund", args: [orderId], account: payer, chain: LOCAL_ANVIL });
    await anvil.publicClient.waitForTransactionReceipt({ hash: refund });
    await index();
    expect(await status(id)).toBe("REFUNDED");
    expect((await balance(payer)) - payerBefore).toBe(2_000_000n);
    faults.report = "none";
  }, 120_000);

  it("revoked agent is refused before any provider is called", async () => {
    const { id, orderId } = await planAndFund("revoked");
    const revoke = await anvil.wallet(payer).writeContract({ address: escrow, abi: escrowAbi, functionName: "revokeAgent", args: [orderId], account: payer, chain: LOCAL_ANVIL });
    await anvil.publicClient.waitForTransactionReceipt({ hash: revoke });
    const calls = providerCalls;
    await expect(executeOrder(deps(), (await loadOrder(sql, id))!)).rejects.toThrow(/revoked/);
    expect(providerCalls).toBe(calls);
  }, 120_000);

  it("a valid OrderFunded log that does not match the planned terms is recorded as a mismatch and changes nothing", async () => {
    const requestId = `ord_mismatch_${randomBytes(4).toString("hex")}`;
    const quotes = await collectQuotes({ graph: RESEARCH_REPORT_TEMPLATE, requestId, workflowHash, providers: registry, transport: httpTransport({ allowLoopback: true }), now: Date.now() });
    const plan = planOrder(RESEARCH_REPORT_TEMPLATE, quotes.candidates, { ...POLICY, customerMax: POLICY.price, now: Date.now() });
    if (!plan.ok) throw new Error(plan.reason);
    const now = (await anvil.publicClient.getBlock()).timestamp;
    const draft = escrowTermsFromPlan(plan, { payer, merchant, agent, feeRecipient, expiry: now + 86_400n, policyVersion: 1n, workflowHash }, 2000);
    const recipientsHash = hashRecipientCaps(draft.caps);
    const stored = toStoredPlan(plan, quotes.signatures, workflowHash, draft, recipientsHash);
    // platform recorded a different agent than the one the payer actually funds
    stored.escrow.terms.agent = getAddress(anvil.accounts[9]!);
    const orderRef = keccak256(stringToBytes(requestId));
    const orderId = orderIdOf(31337, escrow, payer, orderRef);
    const [row] = await sql<{ id: string }[]>`
      insert into orders (org_id, workflow_version_id, payer_address, status, ledger, gross, max_provider_cost, fee, min_margin_bps, chain_id,
        order_key, order_ref, policy_version, workflow_hash, agent_address, plan, plan_hash, recipients_hash)
      values (${orgId}, ${versionId}, ${payer}, 'QUOTED', 'aevum', ${plan.economics.gross}, ${plan.economics.maxProviderCost}, ${plan.economics.fee}, 2000, 31337,
        ${orderId}, ${orderRef}, 1, ${workflowHash}, ${agent}, ${sql.json(stored as never)}, ${plan.planHash}, ${recipientsHash})
      returning id`;
    const w = anvil.wallet(payer);
    await anvil.publicClient.waitForTransactionReceipt({ hash: await w.writeContract({ address: token, abi: mockTokenAbi, functionName: "approve", args: [escrow, draft.terms.grossPrice], account: payer, chain: LOCAL_ANVIL }) });
    await anvil.publicClient.waitForTransactionReceipt({ hash: await w.writeContract({ address: escrow, abi: escrowAbi, functionName: "fund", args: [orderRef, { ...draft.terms, recipientsHash }, draft.caps], account: payer, chain: LOCAL_ANVIL }) });
    await index();
    expect(await status(row!.id)).toBe("QUOTED");
    const notes = await sql<{ note: string }[]>`select payload->>'effectsNote' as note from chain_events where event_name = 'OrderFunded' and payload->>'effectsNote' is not null`;
    expect(notes.some((n) => /business mismatch: agent/.test(n.note))).toBe(true);
  }, 120_000);

  it("revoked platform grant blocks execution; over-budget plans are rejected before funding", async () => {
    const { id } = await planAndFund("nogrant");
    await sql`update agent_grants set revoked_at = now() where org_id = ${orgId}`;
    await expect(executeOrder(deps(), (await loadOrder(sql, id))!)).rejects.toThrow(/grant/);
    await sql`update agent_grants set revoked_at = null where org_id = ${orgId}`;
    const quotes = await collectQuotes({ graph: RESEARCH_REPORT_TEMPLATE, requestId: "ob", workflowHash, providers: registry, transport: httpTransport({ allowLoopback: true }), now: Date.now() });
    const plan = planOrder(RESEARCH_REPORT_TEMPLATE, quotes.candidates, { ...POLICY, maxProviderCost: 600_000n, customerMax: POLICY.price, now: Date.now() });
    expect(plan.ok).toBe(false);
  }, 120_000);
});
