/* eslint-disable @typescript-eslint/no-explicit-any -- verification script over untyped JSON API responses */
/**
 * Live verification of the 10 Dec 2026 audit fixes on Aevum testnet (chain 44005), API + chain level.
 * Keys come from the caller's environment (LIVE_MERCHANT_KEY, LIVE_PAYER_KEY, LIVE_STRANGER_KEY) and are never printed.
 * Refuses to run unless the RPC reports chain 44005; every invoice is 0.01 tUSD8.
 * Writes a key-free evidence JSON to AUDIT_EVIDENCE (default docs/evidence/audit-fixes-2026-12-10.json).
 * Run from apps/web: ../worker/node_modules/.bin/tsx e2e/audit-verify.ts
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { BaseError, ContractFunctionRevertedError, createPublicClient, createWalletClient, defineChain, erc20Abi, getAddress, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { checkoutAbi } from "@settlark/chain";

const base = (process.env.LIVE_URL || "https://settlark.vercel.app").replace(/\/$/, "");
const origin = new URL(base).origin;
const out = process.env.AUDIT_EVIDENCE || "../../docs/evidence/audit-fixes-2026-12-10.json";
const RPC = "https://rpc-test.qday.info";
const EXPLORER = "https://explorer-test.qday.info";
const TUSD8: Address = "0x456569838f1d43009A91ebA4263147Afd7233483";
const AMOUNT = "0.01";
const ZERO = "0x0000000000000000000000000000000000000000";
const aevum = defineChain({ id: 44005, name: "QDay Aevum Testnet", nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain: aevum, transport: http(RPC) });

type Check = { name: string; pass: boolean; detail?: unknown };
const evidence: { url: string; chainIdFromRpc: number; startedAt: string; finishedAt?: string; checkout?: string; checks: Check[]; txs: Record<string, string>; steps: unknown[] } = { url: base, chainIdFromRpc: 0, startedAt: new Date().toISOString(), checks: [], txs: {}, steps: [] };
const step = (s: string, data: Record<string, unknown> = {}) => { evidence.steps.push({ step: s, at: new Date().toISOString(), ...data }); console.log(s, JSON.stringify(data)); };
const check = (name: string, pass: boolean, detail?: unknown) => { evidence.checks.push({ name, pass, detail }); console.log(pass ? "PASS" : "FAIL", name, detail === undefined ? "" : JSON.stringify(detail)); };
const tx = (label: string, hash: string) => { evidence.txs[label] = `${EXPLORER}/tx/${hash}`; step(`tx:${label}`, { hash }); };
const save = () => { mkdirSync(dirname(out), { recursive: true }); evidence.finishedAt = new Date().toISOString(); writeFileSync(out, `${JSON.stringify(evidence, null, 2)}\n`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function revertName(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return r.data?.errorName ?? r.reason ?? r.shortMessage;
    return e.shortMessage;
  }
  return String(e);
}

async function api(method: string, path: string, body?: unknown, jar?: { cookie: string; csrf: string }) {
  const headers: Record<string, string> = { "content-type": "application/json", origin };
  if (jar) { headers.cookie = jar.cookie; headers["x-settlark-csrf"] = jar.csrf; }
  const res = await fetch(`${base}/api/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
}

async function signIn(key: string | undefined, label: string) {
  if (!key) throw new Error(`missing key for ${label}`);
  const account = privateKeyToAccount(key as Hex);
  const challenge = (await api("POST", "auth/challenge", { address: account.address, chainId: 44005 })).body;
  const res = await fetch(`${base}/api/v1/auth/verify`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ message: challenge.message, signature: await account.signMessage({ message: challenge.message }) }) });
  if (!res.ok) throw new Error(`${label} sign-in failed HTTP ${res.status}`);
  const pairs = res.headers.getSetCookie().map((c) => c.split(";")[0]!);
  const jar = { cookie: pairs.join("; "), csrf: decodeURIComponent(pairs.find((p) => p.startsWith("sl_csrf="))?.slice(8) ?? "") };
  const wallet = createWalletClient({ account, chain: aevum, transport: http(RPC) });
  return { account, address: account.address, jar, wallet, call: (m: string, p: string, b?: unknown) => api(m, p, b, jar) };
}
type Actor = Awaited<ReturnType<typeof signIn>>;

async function syncUntil(actor: Actor, id: string, wanted: string[], tries = 40) {
  let last: any = null;
  for (let i = 0; i < tries; i++) {
    last = (await actor.call("POST", `invoices/${id}/sync`, {})).body;
    if (wanted.includes(last?.invoice?.status)) return last;
    await sleep(3000);
  }
  return last;
}

async function sendInvoice(m: Actor, body: Record<string, unknown>) {
  return m.call("POST", "invoices/send", { idempotencyKey: `audit-${randomBytes(12).toString("hex")}`, lines: [{ description: "Audit verification", quantity: "1", amount: AMOUNT }], ...body });
}

async function publish(m: Actor, inv: any, label: string) {
  const checkout = evidence.checkout as Address;
  const args = [inv.paymentRef, (inv.expectedPayer ?? ZERO) as Address, BigInt(inv.amount), BigInt(inv.publishExpiry), inv.termsHash] as const;
  const sim = await pub.simulateContract({ address: checkout, abi: checkoutAbi, functionName: "create", args, account: m.account });
  const hash = await m.wallet.writeContract(sim.request);
  tx(label, hash);
  const reported = await m.call("POST", `invoices/${inv.id}/publishing`, { txHash: hash });
  check(`${label}: server accepts the publishing report`, reported.status === 200, { status: reported.status, state: reported.body?.invoice?.status });
  const receipt = await pub.waitForTransactionReceipt({ hash });
  check(`${label}: create mined with status success`, receipt.status === "success", { block: receipt.blockNumber.toString() });
  const synced = await syncUntil(m, inv.id, ["issued", "paid", "cancelled"]);
  check(`${label}: invoice becomes issued only after the chain has the terms`, synced?.invoice?.status === "issued", { status: synced?.invoice?.status, lastSyncError: synced?.invoice?.lastSyncError });
  return synced.invoice;
}

async function pay(p: Actor, inv: any, label: string) {
  const checkout = evidence.checkout as Address;
  const amount = BigInt(inv.amount);
  const allowance = await pub.readContract({ address: TUSD8, abi: erc20Abi, functionName: "allowance", args: [p.address, checkout] });
  if (allowance < amount) {
    const a = await p.wallet.writeContract({ address: TUSD8, abi: erc20Abi, functionName: "approve", args: [checkout, amount] });
    tx(`${label}-approve`, a);
    await pub.waitForTransactionReceipt({ hash: a });
  }
  const sim = await pub.simulateContract({ address: checkout, abi: checkoutAbi, functionName: "pay", args: [inv.paymentId, getAddress(inv.from.address), amount, inv.termsHash], account: p.account });
  const hash = await p.wallet.writeContract(sim.request);
  tx(label, hash);
  return hash;
}

async function main() {
  evidence.chainIdFromRpc = await pub.getChainId();
  if (evidence.chainIdFromRpc !== 44005) throw new Error(`RPC chain ${evidence.chainIdFromRpc} is not 44005`);
  const ready = (await api("GET", "ready")).body;
  step("ready", { ready: ready?.ok ?? ready?.status ?? null });
  const m = await signIn(process.env.LIVE_MERCHANT_KEY, "merchant");
  const p = await signIn(process.env.LIVE_PAYER_KEY, "payer");
  const s = await signIn(process.env.LIVE_STRANGER_KEY, "stranger");
  step("signed-in", { merchant: m.address, payer: p.address, stranger: s.address });
  const mp = (await m.call("GET", "me/profile")).body;
  const pp = (await p.call("GET", "me/profile")).body;
  step("profiles", { merchant: mp?.handle, merchantIdentity: mp?.identity, payer: pp?.handle });

  // ---- P1 username claim: one-time nonce, domain-bound; replay fails ----
  const sp = (await s.call("GET", "me/profile")).body;
  if (!sp?.handle) {
    const handle = `lark_audit_${randomBytes(2).toString("hex")}`;
    const issued = (await api("GET", `usernames/claim-message?handle=${handle}&address=${s.address}`)).body;
    const message = String(issued.message);
    check("claim message is domain-bound with a server nonce and expiry", message.startsWith(`${new URL(base).host} wants you to claim a SETTLARK username`) && /^Nonce: \w{16,64}$/m.test(message) && /^Expiration Time: /m.test(message) && /^Chain ID: 44005$/m.test(message), { firstLine: message.split("\n")[0] });
    const signature = await s.account.signMessage({ message });
    const first = await api("POST", "usernames/claim", { message, signature });
    check("first claim with the server-issued message succeeds", first.status === 200, { status: first.status, handle: first.body?.handle });
    const replay = await api("POST", "usernames/claim", { message, signature });
    check("replaying the same valid signature is rejected", replay.status === 401 && replay.body?.code === "replay", { status: replay.status, code: replay.body?.code });
    const legacy = ["SETTLARK username claim", `Handle: @${handle}x`, `Wallet: ${s.address}`, "Chain ID: 44005", `Issued At: ${new Date().toISOString()}`, "This signature only links the handle to this wallet. It does not move tokens."].join("\n");
    const legacyRes = await api("POST", "usernames/claim", { message: legacy, signature: await s.account.signMessage({ message: legacy }) });
    check("pre-audit claim format (no nonce/domain) is rejected", legacyRes.status === 400 || legacyRes.status === 401, { status: legacyRes.status });
    const foreign = message.replace(new URL(base).host, "evil.example");
    const foreignRes = await api("POST", "usernames/claim", { message: foreign, signature: await s.account.signMessage({ message: foreign }) });
    check("a claim message for another domain is rejected", foreignRes.status === 400 || foreignRes.status === 401, { status: foreignRes.status });
  } else {
    step("stranger already has a handle; claim-replay check skipped", { handle: sp.handle });
  }
  const sNow = (await s.call("GET", "me/profile")).body;
  check("identity is labelled wallet-verified, not business-verified", sNow?.identity?.level !== "business_verified", { identity: sNow?.identity });

  // ---- discover checkout ----
  // ---- P0 recipient restriction + issue state + privacy + attribution ----
  const sent = await sendInvoice(m, { to: `@${pp.handle}`, note: "Private audit memo" });
  check("send creates a draft, bound to the payer wallet, private by default", sent.status === 200 && sent.body?.invoice?.status === "draft" && sent.body?.invoice?.expectedPayer === p.address && sent.body?.invoice?.detailsPublic === false, { status: sent.status, state: sent.body?.invoice?.status, expectedPayer: sent.body?.invoice?.expectedPayer, detailsPublic: sent.body?.invoice?.detailsPublic });
  let inv = sent.body.invoice;
  const draftDetail = (await m.call("GET", `invoices/detail/${inv.id}`)).body;
  evidence.checkout = getAddress(draftDetail?.onchain?.checkout ?? draftDetail?.checkout ?? process.env.CHECKOUT_ADDRESS ?? "0x5dB54463FE248eb218F0909591974f065f45b656");
  step("checkout", { address: evidence.checkout });
  const token = String(inv.publicPath).split("/").pop();
  const received = (await p.call("GET", "invoices/received")).body?.invoices ?? [];
  check("payer does not see the invoice while it is only a draft", !received.some((r: any) => r.id === inv.id));
  const anonDraft = await api("GET", `public/invoices/${token}`);
  check("public link does not offer a draft for payment", anonDraft.status !== 200 || anonDraft.body?.invoice?.status !== "issued", { status: anonDraft.status, state: anonDraft.body?.invoice?.status });

  inv = await publish(m, inv, "restricted-create");
  const onchain = await pub.readContract({ address: evidence.checkout as Address, abi: checkoutAbi, functionName: "invoices", args: [inv.paymentId] }) as readonly unknown[];
  check("on-chain terms bind the payer wallet (expectedPayer)", getAddress(String(onchain[1])) === p.address, { merchant: onchain[0], expectedPayer: onchain[1] });

  const anon = (await api("GET", `public/invoices/${token}`)).body;
  check("anonymous public link hides memo, lines and parties", anon?.invoice?.redacted === true && !anon?.invoice?.memo && (anon?.lines?.length ?? 0) === 0 && !JSON.stringify(anon).includes("Private audit memo") && !JSON.stringify(anon).includes("Audit verification"), { redacted: anon?.invoice?.redacted, restrictedTo: anon?.invoice?.restrictedTo });
  const asPayer = (await api("GET", `public/invoices/${token}`, undefined, p.jar)).body;
  check("the bound payer, signed in, sees the full details", asPayer?.invoice?.redacted !== true && JSON.stringify(asPayer).includes("Private audit memo") && JSON.stringify(asPayer).includes("Audit verification"), { redacted: asPayer?.invoice?.redacted, viewer: asPayer?.viewer });
  const asStranger = (await api("GET", `public/invoices/${token}`, undefined, s.jar)).body;
  check("another signed-in wallet still gets the redacted view", asStranger?.invoice?.redacted === true && !JSON.stringify(asStranger).includes("Private audit memo"));

  // Wrong wallet: simulated, then a mined attempt (testnet gas only).
  try {
    await pub.simulateContract({ address: evidence.checkout as Address, abi: checkoutAbi, functionName: "pay", args: [inv.paymentId, getAddress(inv.from.address), BigInt(inv.amount), inv.termsHash], account: s.account });
    check("wrong wallet pay is rejected in simulation", false);
  } catch (e) {
    check("wrong wallet pay is rejected in simulation", /UnexpectedPayer/.test(revertName(e)), { error: revertName(e) });
  }
  const sGas = await pub.getBalance({ address: s.address });
  if (sGas > 10n ** 15n) {
    const hash = await s.wallet.writeContract({ address: evidence.checkout as Address, abi: checkoutAbi, functionName: "pay", args: [inv.paymentId, getAddress(inv.from.address), BigInt(inv.amount), inv.termsHash], gas: 200_000n });
    tx("wrong-wallet-pay", hash);
    const r = await pub.waitForTransactionReceipt({ hash });
    check("wrong wallet pay mined on chain reverts", r.status === "reverted", { status: r.status, block: r.blockNumber.toString() });
  } else step("stranger has no gas; mined wrong-wallet attempt skipped", { wei: sGas.toString() });

  const paid = await pay(p, inv, "restricted-pay-right-wallet");
  await api("POST", `public/invoices/${token}/payment-submitted`, { txHash: paid });
  const pr = await pub.waitForTransactionReceipt({ hash: paid });
  check("right wallet pay mined with status success", pr.status === "success", { block: pr.blockNumber.toString() });
  let conf: any = null;
  for (let i = 0; i < 40; i++) { conf = await api("POST", "payments/confirm", { kind: "invoice", id: inv.id, txHash: paid }); if (conf.status === 200) break; await sleep(3000); }
  check("payment confirmed after finality", conf?.status === 200, { status: conf?.status, body: conf?.body?.status ?? conf?.body?.state });
  const after = (await m.call("GET", `invoices/detail/${inv.id}`)).body?.invoice;
  check("receipt attributes the actual payer from the Paid event", after?.status === "paid" && after?.paidBy?.address === p.address, { status: after?.status, paidBy: after?.paidBy, txHash: after?.txHash });
  const activity = (await p.call("GET", "activity")).body;
  step("payer-activity-sample", { first: (activity?.items ?? activity?.activity ?? [])[0] ?? null });

  // ---- P0 cancel on chain ----
  const sent2 = await sendInvoice(m, { to: `@${pp.handle}` });
  let inv2 = await publish(m, sent2.body.invoice, "cancel-create");
  const voided = await m.call("POST", `invoices/void/${inv2.id}`, {});
  check("a published invoice cannot be cancelled DB-only (409 onchain_cancel_required)", voided.status === 409 && voided.body?.code === "onchain_cancel_required", { status: voided.status, code: voided.body?.code });
  const csim = await pub.simulateContract({ address: evidence.checkout as Address, abi: checkoutAbi, functionName: "cancel", args: [inv2.paymentId], account: m.account });
  const ch = await m.wallet.writeContract(csim.request);
  tx("cancel", ch);
  const cr = await m.call("POST", `invoices/${inv2.id}/cancelling`, { txHash: ch });
  check("server records the cancelling state", cr.status === 200 && cr.body?.invoice?.status === "cancelling", { status: cr.status, state: cr.body?.invoice?.status });
  await pub.waitForTransactionReceipt({ hash: ch });
  const cs = await syncUntil(m, inv2.id, ["cancelled", "paid"]);
  check("invoice becomes cancelled from the final on-chain state", cs?.invoice?.status === "cancelled", { status: cs?.invoice?.status, cancelTxHash: cs?.invoice?.cancelTxHash });
  inv2 = cs.invoice;
  try {
    await pub.simulateContract({ address: evidence.checkout as Address, abi: checkoutAbi, functionName: "pay", args: [inv2.paymentId, getAddress(inv2.from.address), BigInt(inv2.amount), inv2.termsHash], account: p.account });
    check("paying a cancelled invoice is rejected in simulation", false);
  } catch (e) {
    check("paying a cancelled invoice is rejected in simulation", /IsCancelled/.test(revertName(e)), { error: revertName(e) });
  }
  const allowance = await pub.readContract({ address: TUSD8, abi: erc20Abi, functionName: "allowance", args: [p.address, evidence.checkout as Address] });
  if (allowance < BigInt(inv2.amount)) {
    const a = await p.wallet.writeContract({ address: TUSD8, abi: erc20Abi, functionName: "approve", args: [evidence.checkout as Address, BigInt(inv2.amount)] });
    tx("cancelled-pay-approve", a);
    await pub.waitForTransactionReceipt({ hash: a });
  }
  const bad = await p.wallet.writeContract({ address: evidence.checkout as Address, abi: checkoutAbi, functionName: "pay", args: [inv2.paymentId, getAddress(inv2.from.address), BigInt(inv2.amount), inv2.termsHash], gas: 200_000n });
  tx("pay-cancelled-invoice", bad);
  const br = await pub.waitForTransactionReceipt({ hash: bad });
  check("paying a cancelled invoice mined on chain reverts", br.status === "reverted", { status: br.status, block: br.blockNumber.toString() });
  const left = await pub.readContract({ address: TUSD8, abi: erc20Abi, functionName: "allowance", args: [p.address, evidence.checkout as Address] });
  step("payer allowance left after reverted pay", { allowance: left.toString() });

  // ---- P1 fee wording ----
  const fee = (await api("GET", `fees/estimate?amount=${inv.amount}&payer=${p.address}`)).body;
  check("network fee is labelled an estimate, not a maximum", fee?.guaranteed === false && /estimat/i.test(String(fee?.label)) && /not a guaranteed maximum/i.test(String(fee?.label)), { label: fee?.label, basis: fee?.basis });
}

main()
  .catch((e) => { check("script completed", false, { error: e instanceof Error ? e.message.slice(0, 300) : String(e) }); process.exitCode = 1; })
  .finally(() => { save(); const failed = evidence.checks.filter((c) => !c.pass).length; console.log(`checks: ${evidence.checks.length - failed} passed, ${failed} failed -> ${out}`); });
