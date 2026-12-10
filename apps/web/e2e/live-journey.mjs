/* global window, document, CustomEvent */
// Live wallet-first journey on Aevum testnet, driven through the real UI.
// 1. Merchant and payer sign in (SIWE, signed in Node) and claim @usernames (merchant by EIP-191 signature, payer by session).
// 2. Merchant creates an invoice to @payer in the UI (form + live preview), sees the success screen.
// 3. Payer opens the pay link in Chrome with an injected EIP-1193 wallet whose signing happens in Node (the key never
//    enters the page), clicks Pay: exact approve + Checkout.pay, then the page polls /payments/confirm until Paid.
// Keys: LIVE_MERCHANT_KEY / LIVE_PAYER_KEY from the caller's environment; never printed. Refuses to broadcast unless the
// RPC reports chain 44005. Writes screenshots and a key-free evidence JSON.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { createPublicClient, createWalletClient, defineChain, erc20Abi, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const base = (process.env.LIVE_URL || "https://settlark.vercel.app").replace(/\/$/, "");
const dir = process.env.LIVE_DIR || "shots";
const prefix = process.env.LIVE_PREFIX || "";
const amount = process.env.LIVE_AMOUNT || "0.02";
const mHandle = process.env.LIVE_MERCHANT_HANDLE || "lark_merchant";
const pHandle = process.env.LIVE_PAYER_HANDLE || "lark_payer";
const doPay = process.env.LIVE_PAY === "1";
const RPC = "https://rpc-test.qday.info";
const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483";
if (Number(amount) > 0.05) throw new Error("LIVE_AMOUNT must be <= 0.05");
mkdirSync(dir, { recursive: true });
const origin = new URL(base).origin;
const host = new URL(base).hostname;
const aevum = defineChain({ id: 44005, name: "QDay Aevum Testnet", nativeCurrency: { name: "tQDAY", symbol: "tQDAY", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain: aevum, transport: http(RPC) });
const rpcChain = await pub.getChainId();
if (rpcChain !== 44005) throw new Error(`RPC chain ${rpcChain} is not 44005; refusing to continue`);
const evidence = { url: base, chainIdFromRpc: rpcChain, startedAt: new Date().toISOString(), steps: [] };
const log = (step, data = {}) => { evidence.steps.push({ step, at: new Date().toISOString(), ...data }); console.log(step, JSON.stringify(data)); };

async function signIn(key) {
  const account = privateKeyToAccount(key);
  const post = (path, body) => fetch(`${base}/api/v1/${path}`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
  const challenge = await (await post("auth/challenge", { address: account.address, chainId: 44005 })).json();
  const verify = await post("auth/verify", { message: challenge.message, signature: await account.signMessage({ message: challenge.message }) });
  if (!verify.ok) throw new Error(`sign-in failed HTTP ${verify.status}`);
  const pairs = verify.headers.getSetCookie().map((c) => c.split(";")[0]);
  const jar = pairs.join("; ");
  const csrf = decodeURIComponent(pairs.find((p) => p.startsWith("sl_csrf="))?.slice(8) ?? "");
  const cookies = pairs.map((p) => { const [name, ...rest] = p.split("="); return { name, value: rest.join("="), domain: host, path: "/", secure: base.startsWith("https"), sameSite: "Lax" }; });
  const call = async (method, path, body) => {
    const res = await fetch(`${base}/api/v1/${path}`, { method, headers: { "content-type": "application/json", origin, cookie: jar, "x-settlark-csrf": csrf }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { account, cookies, call };
}

const merchant = await signIn(process.env.LIVE_MERCHANT_KEY);
const payer = await signIn(process.env.LIVE_PAYER_KEY);
log("signed-in", { merchant: merchant.account.address, payer: payer.account.address });

// Merchant claims by EIP-191 signature; payer by session.
let mp = (await merchant.call("GET", "me/profile")).body;
if (!mp.handle) {
  const { message } = await (await fetch(`${base}/api/v1/usernames/claim-message?handle=${mHandle}&address=${merchant.account.address}`)).json();
  const signature = await merchant.account.signMessage({ message });
  const res = await fetch(`${base}/api/v1/usernames/claim`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ message, signature }) });
  const body = await res.json();
  if (!res.ok) throw new Error(`merchant claim: ${JSON.stringify(body)}`);
  log("merchant-claimed-by-signature", { handle: body.handle });
}
let pp = (await payer.call("GET", "me/profile")).body;
if (!pp.handle) {
  const res = await payer.call("POST", "usernames/claim", { handle: pHandle });
  if (res.status !== 200) throw new Error(`payer claim: ${JSON.stringify(res.body)}`);
  log("payer-claimed-by-session", { handle: res.body.handle });
}
mp = (await merchant.call("GET", "me/profile")).body;
pp = (await payer.call("GET", "me/profile")).body;
const resolved = (await (await fetch(`${base}/api/v1/usernames/resolve?q=%40${pp.handle}`)).json());
log("resolved", { query: `@${pp.handle}`, resolved });
if (resolved.address !== payer.account.address) throw new Error("resolver mismatch");

const balance = async (who) => ({ tUSD8: (await pub.readContract({ address: TUSD8, abi: erc20Abi, functionName: "balanceOf", args: [who] })).toString(), tQDAYwei: (await pub.getBalance({ address: who })).toString() });
log("balances-before", { merchant: await balance(merchant.account.address), payer: await balance(payer.account.address) });

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = [];
async function pageFor(user, width = 1360, height = 900) {
  const context = await browser.newContext({ viewport: { width, height } });
  if (user) await context.addCookies(user.cookies);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message.split("\n")[0]}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_ABORTED/.test(m.text())) errors.push(`${page.url()}: ${m.text().slice(0, 200)}`); });
  return page;
}
const shot = async (page, name, full = false) => { await page.waitForTimeout(800); await page.screenshot({ path: `${dir}/${prefix}${name}.png`, fullPage: full }); console.log(`shot ${prefix}${name}.png`); };


// Injected EIP-1193 wallet whose signing happens in Node; the page only ever sees addresses and tx hashes.
const sent = [];
const bridgeCalls = [];
async function installBridge(page, key, label) {
  const wallet = createWalletClient({ account: privateKeyToAccount(key), chain: aevum, transport: http(RPC) });
  await page.exposeFunction("__slBridge", async (method, params) => {
    bridgeCalls.push(`${label}:${method}`);
    if (process.env.LIVE_DEBUG === "1") console.log("bridge", label, method);
    switch (method) {
      case "eth_requestAccounts":
      case "eth_accounts":
        return [wallet.account.address];
      case "eth_chainId":
        return "0xabe5";
      case "net_version":
        return "44005";
      case "wallet_switchEthereumChain":
      case "wallet_addEthereumChain":
        return null;
      case "eth_sendTransaction": {
        if (!doPay) throw new Error("LIVE_PAY is not 1: refusing to broadcast");
        if ((await pub.getChainId()) !== 44005) throw new Error("RPC chain changed; refusing");
        const tx = params[0];
        const hash = await wallet.sendTransaction({ to: tx.to, data: tx.data, value: tx.value ? BigInt(tx.value) : 0n, gas: tx.gas ? BigInt(tx.gas) : undefined });
        sent.push({ by: label, hash });
        log("broadcast", { by: label, hash, to: tx.to, selector: String(tx.data).slice(0, 10) });
        return hash;
      }
      case "personal_sign":
        throw new Error("no message signing in this journey");
      default:
        return pub.request({ method, params });
    }
  });
  await page.addInitScript(() => {
    const listeners = {};
    const provider = {
      request: async ({ method, params }) => window.__slBridge(method, params ?? []),
      on: (e, f) => { (listeners[e] ||= []).push(f); },
      removeListener: (e, f) => { listeners[e] = (listeners[e] || []).filter((x) => x !== f); },
    };
    window.addEventListener("eip6963:requestProvider", () => {
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid: "00000000-0000-4000-8000-0000000000aa", name: "Journey Wallet", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "test.journey" }, provider }) }));
    });
  });
}
async function connectIfNeeded(page, buttonName) {
  const btn = page.getByRole("button", { name: buttonName });
  if ((await btn.count()) > 0) {
    await btn.first().click();
    await page.getByRole("button", { name: "Journey Wallet" }).click();
  }
}

// Merchant creates the invoice in the UI (or LIVE_TOKEN resumes an invoice created by an earlier run).
let token = process.env.LIVE_TOKEN || "";
if (!token) {
const m = await pageFor(merchant);
await installBridge(m, process.env.LIVE_MERCHANT_KEY, "merchant");
await m.goto(`${base}/app/invoices/new`, { waitUntil: "networkidle" });
await m.getByLabel("Bill to").fill(`@${pp.handle}`);
await m.getByPlaceholder("What it’s for").first().fill("Wallet-first demo: design review");
await m.getByLabel("Amount (tUSD8)").first().fill(amount);
await m.getByTestId("resolved-recipient").waitFor({ timeout: 20000 });
await m.waitForTimeout(1500);
await connectIfNeeded(m, "Connect wallet to send");
await m.waitForFunction(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Send invoice"); return b && !b.disabled; }, null, { timeout: 30000 });
await shot(m, "create-with-preview");
if (!doPay) throw new Error("creating an invoice publishes it on-chain; set LIVE_PAY=1");
await m.getByRole("button", { name: "Send invoice" }).click();
await m.getByTestId("sent-title").waitFor({ timeout: 180000 });
await shot(m, "success");
const link = (await m.locator("p.font-mono").first().innerText()).trim();
token = link.split("/").pop();

await m.goto(`${base}/app/invoices`, { waitUntil: "networkidle" });
await shot(m, "invoice-list");
await m.goto(`${base}/app`, { waitUntil: "networkidle" });
await m.waitForTimeout(3000);
await shot(m, "home");
}
const pubInvoice = await (await fetch(`${base}/api/v1/public/invoices/${token}`)).json();
log("invoice-sent", { number: pubInvoice.invoice.number, id: pubInvoice.invoice.id, amount: pubInvoice.invoice.amount, payer: pubInvoice.invoice.payerAddress, paymentId: pubInvoice.invoice.paymentId, link: `${base}/invoice/${token}` });
if (BigInt(pubInvoice.invoice.amount) > 50000n) throw new Error("invoice above 0.05 tUSD8; refusing");

// Payer: Received tab, then the pay card with an injected wallet bridged to Node.
const p = await pageFor(payer);
await installBridge(p, process.env.LIVE_PAYER_KEY, "payer");
await p.goto(`${base}/app/invoices?tab=received`, { waitUntil: "networkidle" });
await shot(p, "received-list");

await p.goto(`${base}/invoice/${token}`, { waitUntil: "networkidle" });
await p.getByTestId("fee-breakdown").waitFor({ timeout: 20000 });
await p.waitForTimeout(3000);
await shot(p, "payer-card", true);
const feeText = await p.getByTestId("fee-breakdown").innerText();
log("payer-card-fees", { text: feeText.replace(/\s+/g, " ").trim() });

if (doPay) {
  // wagmi may already have reconnected the injected wallet; only open the picker when it has not.
  await connectIfNeeded(p, "Connect wallet to pay");
  await p.getByTestId("pay-button").waitFor({ timeout: 20000 });
  await p.waitForFunction(() => !document.querySelector('[data-testid="pay-button"]')?.hasAttribute("disabled"), null, { timeout: 30000 });
  await p.getByTestId("pay-button").click();
  try {
    await p.getByTestId("receipt").waitFor({ timeout: 240000 });
  } catch (error) {
    await p.screenshot({ path: `${dir}/${prefix}debug-pay-failure.png`, fullPage: true });
    console.error("pay did not reach a receipt; card text:\n" + (await p.getByTestId("payer-card").innerText()).slice(0, 1500));
    console.error("bridge calls: " + bridgeCalls.join(","));
    console.error("page errors: " + errors.join("\n"));
    throw error;
  }
  await shot(p, "receipt", true);
  const after = await (await fetch(`${base}/api/v1/public/invoices/${token}`)).json();
  log("paid", { status: after.invoice.status, txHash: after.invoice.txHash, paidAt: after.invoice.paidAt, explorer: after.invoice.explorer });
  log("balances-after", { merchant: await balance(merchant.account.address), payer: await balance(payer.account.address) });
  const pv = await pageFor(merchant);
  await pv.goto(`${base}/app/activity`, { waitUntil: "networkidle" });
  await pv.getByTestId("activity-list").getByRole("button").first().click();
  await pv.getByTestId("activity-drawer").waitFor();
  await shot(pv, "activity-drawer");
  await pv.goto(`${base}/app/invoices`, { waitUntil: "networkidle" });
  await shot(pv, "invoice-list-paid");
}

// Username claim + resolver view (payer settings).
const s = await pageFor(payer);
await s.goto(`${base}/app/settings`, { waitUntil: "networkidle" });
await s.getByTestId("lookup").getByRole("combobox").fill(`@${mp.handle}`);
await s.getByTestId("lookup").getByTestId("resolved-recipient").waitFor({ timeout: 15000 });
await shot(s, "username-and-resolver", true);
const mm = await pageFor(merchant, 390, 844);
await mm.goto(`${base}/app/invoices/new`, { waitUntil: "networkidle" });
await shot(mm, "mobile-create");

await browser.close();
evidence.transactions = sent;
evidence.consoleErrors = errors;
evidence.finishedAt = new Date().toISOString();
writeFileSync(`${dir}/${prefix}journey.json`, JSON.stringify(evidence, null, 2));
if (errors.length) { console.error("console/page errors:\n" + errors.join("\n")); process.exit(1); }
