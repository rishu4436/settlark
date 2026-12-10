/* eslint-disable @typescript-eslint/no-explicit-any -- loosely typed JSON from the hosted API */
/**
 * One real Aevum TESTNET journey through the HOSTED stack (chain 44005 only):
 *   web app (APP_URL) -> hosted demo providers (RUNTIME_URL/<id>) -> payer funds escrow -> hosted worker executes,
 *   verifies three signed receipts and settles -> hosted indexer marks SETTLED.
 *
 *   setup: signs in to the hosted app as the merchant (SIWE with the merchant's testnet key), creates an org, an
 *          agent grant for WORKER_ADDRESS, registers the three providers and publishes a 0.2 tUSD8 workflow.
 *          Provider attestation secrets and ids are written to SECRETS_DIR (chmod 600) and never printed; the
 *          operator then sets them on the provider host.
 *   run:   creates an order, plans it from live signed quotes, payer approves + funds, then polls until SETTLED.
 *
 * Env (never printed): MERCHANT_PRIVATE_KEY, PAYER_PRIVATE_KEY; public: APP_URL, RUNTIME_URL, WORKER_ADDRESS,
 * STATE_FILE, SECRETS_DIR. Refuses to broadcast unless the RPC reports chain 44005.
 */
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createWalletClient, encodeFunctionData, getAddress, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { AEVUM, AEVUM_CHAIN_ID, TUSD8_ADDRESS, erc20Abi, escrowAbi, explorerTx, publicClientFor } from "@settlark/chain";
import { RESEARCH_REPORT_TEMPLATE } from "@settlark/core";

const need = (n: string) => {
  const v = process.env[n]?.trim();
  if (!v) throw new Error(`${n} is required`);
  return v;
};
const RPC = process.env.RPC_URL?.trim() || "https://rpc-test.qday.info";
const APP = need("APP_URL").replace(/\/$/, "");
const STATE = need("STATE_FILE");
const PROVIDERS = [
  { key: "fx-primary", type: "market-data", schema: "fx-rates.v1", price: "0.03", payout: "0xfA5517ee5C2871c757c4fDbBBEc83f0708C394FD" },
  { key: "stats", type: "statistics", schema: "stats.v1", price: "0.02", payout: "0x2b14fcAe7d362281d1C3f23d8F215D9B51BB113E" },
  { key: "report", type: "report", schema: "report.v1", price: "0.025", payout: "0xE0175147DD8fBb7eBe6C63a0F144CC14D9FDB814" },
] as const;

type State = { session: string; csrf: string; orgId?: string; workflowId?: string; providers?: Record<string, string> };
const save = (s: State) => {
  writeFileSync(STATE, JSON.stringify(s), { mode: 0o600 });
  chmodSync(STATE, 0o600);
};
const load = (): State => JSON.parse(readFileSync(STATE, "utf8")) as State;

async function api(state: State | null, method: string, route: string, body?: unknown): Promise<{ status: number; data: any; headers: Headers }> {
  const headers: Record<string, string> = { origin: APP, "content-type": "application/json" };
  if (state) {
    headers.cookie = `sl_session=${state.session}; sl_csrf=${state.csrf}`;
    headers["x-settlark-csrf"] = state.csrf;
    if (state.orgId) headers["x-settlark-org"] = state.orgId;
  }
  const res = await fetch(`${APP}/api/v1/${route}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* keep text */
  }
  if (!res.ok) throw new Error(`${method} ${route} -> ${res.status}: ${typeof data === "string" ? data.slice(0, 300) : JSON.stringify(data).slice(0, 300)}`);
  return { status: res.status, data, headers: res.headers };
}

async function signIn(): Promise<State> {
  const merchant = privateKeyToAccount(need("MERCHANT_PRIVATE_KEY") as Hex);
  const { data } = await api(null, "POST", "auth/challenge", { address: merchant.address, chainId: AEVUM_CHAIN_ID });
  const signature = await merchant.signMessage({ message: data.message as string });
  const res = await api(null, "POST", "auth/verify", { message: data.message, signature });
  const cookies = res.headers.getSetCookie();
  const pick = (name: string) => cookies.map((c) => c.split(";")[0]!).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
  const session = pick("sl_session");
  const csrf = pick("sl_csrf");
  if (!session || !csrf) throw new Error("sign-in did not return a session");
  return { session, csrf };
}

async function setup() {
  const runtime = need("RUNTIME_URL").replace(/\/$/, "");
  const secretsDir = need("SECRETS_DIR");
  const state = await signIn();
  const org = await api(state, "POST", "org", { name: "Settlark hosted demo" });
  state.orgId = org.data.organization.id;
  save(state);
  await api(state, "POST", "agent/grants", {
    agentAddress: getAddress(need("WORKER_ADDRESS")),
    maxPerAction: "0.05",
    aggregateCap: "1",
    expiry: new Date(Date.now() + 14 * 86_400_000).toISOString(),
  });
  state.providers = {};
  for (const p of PROVIDERS) {
    const r = await api(state, "POST", "providers", {
      name: `demo-${p.key}`,
      serviceType: p.type,
      payoutAddress: p.payout,
      endpoint: `${runtime}/${p.key}`,
      outputSchema: p.schema,
      price: p.price,
    });
    const upper = p.key.toUpperCase().replace(/-/g, "_");
    // Attestation secret and id go straight to private files for the provider host; never printed.
    writeFileSync(path.join(secretsDir, `PROVIDER_${upper}_SECRET`), String(r.data.attestationSecret), { mode: 0o600 });
    writeFileSync(path.join(secretsDir, `PROVIDER_${upper}_ID`), String(r.data.providerIdForQuotes), { mode: 0o600 });
    state.providers[p.key] = r.data.providerIdForQuotes;
  }
  const wf = await api(state, "POST", "workflows", { name: "Research report (0.2 tUSD8 demo)", graph: RESEARCH_REPORT_TEMPLATE });
  state.workflowId = wf.data.workflow.id;
  await api(state, "PATCH", `workflows/${state.workflowId}`, { price: "0.2", maxProviderCost: "0.12", feeBps: 100, minMarginBps: 2000 });
  const pub = await api(state, "POST", `workflows/${state.workflowId}/publish`);
  save(state);
  console.log(JSON.stringify({ setup: "ok", orgId: state.orgId, workflowId: state.workflowId, contentHash: pub.data.contentHash, providers: state.providers }, null, 2));
}

function toAbiTerms(terms: Record<string, string | number>) {
  const fund = (escrowAbi as readonly any[]).find((x) => x.type === "function" && x.name === "fund");
  const comps = fund.inputs.find((i: any) => i.name === "terms").components as { name: string; type: string }[];
  return Object.fromEntries(comps.map((c) => [c.name, c.type.startsWith("uint") ? BigInt(terms[c.name] as string) : terms[c.name]]));
}

async function run() {
  const client = publicClientFor(AEVUM_CHAIN_ID, RPC);
  if ((await client.getChainId()) !== AEVUM_CHAIN_ID) throw new Error("RPC is not chain 44005. Refusing to broadcast.");
  const state = load();
  const fresh = await signIn();
  state.session = fresh.session;
  state.csrf = fresh.csrf;
  save(state);
  const payerAcct = privateKeyToAccount(need("PAYER_PRIVATE_KEY") as Hex);
  const merchant = getAddress(privateKeyToAccount(need("MERCHANT_PRIVATE_KEY") as Hex).address) as Address;
  const payer = getAddress(payerAcct.address) as Address;
  const order = await api(state, "POST", "orders", { workflowId: state.workflowId, ledger: "aevum" });
  const orderId = order.data.order.id as string;
  const plan = await api(state, "POST", `orders/${orderId}/plan`, { payer, merchant });
  if (!plan.data.ok) throw new Error(`plan failed: ${JSON.stringify(plan.data)}`);
  const fund = plan.data.fund as { escrow: Address; orderRef: Hex; orderKey: Hex; terms: Record<string, string | number>; caps: { account: Address; cap: string }[] };
  const terms = toAbiTerms(fund.terms);
  const caps = fund.caps.map((c) => ({ account: c.account, cap: BigInt(c.cap) }));
  const gross = terms.grossPrice as bigint;
  if (gross !== 200_000n) throw new Error(`unexpected gross ${gross}`);

  const token = TUSD8_ADDRESS as Address;
  const bal = async (a: Address) => (await client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [a] })) as bigint;
  const accounts: Record<string, Address> = { payer, merchant, feeRecipient: getAddress(fund.terms.feeRecipient as string) as Address, ...Object.fromEntries(PROVIDERS.map((p) => [p.key, getAddress(p.payout) as Address])) };
  const before: Record<string, bigint> = {};
  for (const [k, a] of Object.entries(accounts)) before[k] = await bal(a);
  if (before.payer! < gross) throw new Error(`payer holds ${before.payer}, needs ${gross}`);

  const wallet = createWalletClient({ account: payerAcct, chain: AEVUM, transport: http(RPC) });
  const gasPrice = await client.getGasPrice();
  const txs: { step: string; hash: Hex; block: string; explorer: string | null }[] = [];
  async function send(step: string, to: Address, data: Hex) {
    if ((await client.getChainId()) !== AEVUM_CHAIN_ID) throw new Error("chain id changed; aborting");
    const hash = await wallet.sendTransaction({ to, data, account: payerAcct, chain: AEVUM, gasPrice, type: "legacy" });
    const r = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    txs.push({ step, hash, block: r.blockNumber.toString(), explorer: explorerTx(AEVUM_CHAIN_ID, hash) });
    if (r.status !== "success") throw new Error(`${step} reverted`);
  }
  await send("payer approve exact gross", token, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [fund.escrow, gross] }));
  await send("payer fund escrow", fund.escrow, encodeFunctionData({ abi: escrowAbi, functionName: "fund", args: [fund.orderRef, terms as never, caps] }));
  console.log(JSON.stringify({ orderId, orderKey: fund.orderKey, funded: txs }, null, 2));

  const deadline = Date.now() + 20 * 60_000;
  let last = "";
  let detail: any = null;
  while (Date.now() < deadline) {
    detail = (await api(state, "GET", `orders/${orderId}`)).data;
    const status = detail.order.status as string;
    if (status !== last) {
      console.log(`${new Date().toISOString()} status ${status}`);
      last = status;
    }
    if (status === "SETTLED" || status === "REFUNDED" || status === "FAILED") break;
    await new Promise((r) => setTimeout(r, 10_000));
  }
  const after: Record<string, bigint> = {};
  for (const [k, a] of Object.entries(accounts)) after[k] = await bal(a);
  const deltas = Object.fromEntries(Object.keys(accounts).map((k) => [k, (after[k]! - before[k]!).toString()]));
  const out = {
    network: "Aevum testnet",
    chainId: AEVUM_CHAIN_ID,
    app: APP,
    orderId,
    orderKey: fund.orderKey,
    finalStatus: last,
    payerTxs: txs,
    order: { txFund: detail?.order?.txFund ?? null, txSettle: detail?.order?.txSettle ?? null, planHash: detail?.order?.planHash ?? null },
    events: (detail?.events ?? []).map((e: any) => ({ status: e.status, source: e.source, at: e.createdAt, tx: e.txHash ?? null })),
    tokenDeltas: deltas,
  };
  console.log(JSON.stringify(out, null, 2));
  if (process.env.EVIDENCE_FILE) writeFileSync(process.env.EVIDENCE_FILE, JSON.stringify(out, null, 2) + "\n");
}

const mode = process.argv[2];
if (mode === "setup") await setup();
else if (mode === "run") await run();
else {
  console.error("usage: hosted-journey.ts setup|run");
  process.exit(2);
}
if (!existsSync(STATE)) process.exit(0);
