// Screenshot tour of the wallet-first flow. Signs in from Node (SIWE) and hands the session cookie to Chrome, so no
// key ever reaches the browser. Wallet keys come from SHOT_MERCHANT_KEY / SHOT_PAYER_KEY (sourced by the caller, never
// printed); without them, throwaway random wallets are used.
// Usage: SHOT_URL=http://127.0.0.1:3100 SHOT_DIR=../../docs/screenshots node e2e/shots.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const base = (process.env.SHOT_URL || "http://127.0.0.1:3100").replace(/\/$/, "");
const dir = process.env.SHOT_DIR || "shots";
const prefix = process.env.SHOT_PREFIX || "";
const merchantHandle = process.env.SHOT_MERCHANT_HANDLE || "nova_studio";
const payerHandle = process.env.SHOT_PAYER_HANDLE || "river_k";
const amount = process.env.SHOT_AMOUNT || "0.02";
mkdirSync(dir, { recursive: true });
const origin = new URL(base).origin;
const host = new URL(base).hostname;

async function signIn(key) {
  const account = privateKeyToAccount(key);
  const post = (path, body, cookie) => fetch(`${base}/api/v1/${path}`, { method: "POST", headers: { "content-type": "application/json", origin, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const cfg = await (await fetch(`${base}/api/v1/config`)).json();
  const challenge = await (await post("auth/challenge", { address: account.address, chainId: cfg.chainId })).json();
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

async function ensureHandle(user, handle) {
  const profile = await user.call("GET", "me/profile");
  if (profile.body?.handle) return profile.body.handle;
  const res = await user.call("POST", "usernames/claim", { handle });
  if (res.status !== 200) throw new Error(`claim @${handle}: ${JSON.stringify(res.body)}`);
  return res.body.handle;
}

const merchant = await signIn(process.env.SHOT_MERCHANT_KEY || generatePrivateKey());
const payer = await signIn(process.env.SHOT_PAYER_KEY || generatePrivateKey());
const mh = await ensureHandle(merchant, merchantHandle);
const ph = await ensureHandle(payer, payerHandle);
console.log(`merchant @${mh} ${merchant.account.address}`);
console.log(`payer    @${ph} ${payer.account.address}`);

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = [];
async function pageFor(user, width = 1360, height = 900) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  if (user) await context.addCookies(user.cookies);
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message.split("\n")[0]}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_ABORTED/.test(m.text())) errors.push(`${page.url()}: ${m.text().slice(0, 160)}`); });
  return page;
}
const shot = async (page, name, full = false) => { await page.waitForTimeout(700); await page.screenshot({ path: `${dir}/${prefix}${name}.png`, fullPage: full }); console.log(`shot ${prefix}${name}.png`); };

// Create (form + live preview), then success.
const m = await pageFor(merchant);
await m.goto(`${base}/app/invoices/new`, { waitUntil: "networkidle" });
await m.getByLabel("Bill to").fill(`@${ph}`);
await m.getByPlaceholder("What it’s for").first().fill("Logo refresh: final files");
await m.getByLabel("Amount (tUSD8)").first().fill(amount);
await m.getByTestId("resolved-recipient").waitFor({ timeout: 15000 });
await shot(m, "create-with-preview");
await m.getByRole("button", { name: "Send invoice" }).click();
await m.getByTestId("sent-title").waitFor({ timeout: 20000 });
await shot(m, "success");
const link = await m.locator("p.font-mono").first().innerText();
const token = link.trim().split("/").pop();
writeFileSync(`${dir}/${prefix}last-invoice.json`, JSON.stringify({ link: link.trim(), token, merchant: merchant.account.address, payer: payer.account.address, merchantHandle: mh, payerHandle: ph }, null, 2));

await m.goto(`${base}/app/invoices`, { waitUntil: "networkidle" });
await shot(m, "invoice-list");
await m.goto(`${base}/app`, { waitUntil: "networkidle" });
await m.waitForTimeout(2500);
await shot(m, "home");

// Payer: received tab and the payer card with fees upfront.
const p = await pageFor(payer);
await p.goto(`${base}/app/invoices?tab=received`, { waitUntil: "networkidle" });
await shot(p, "received-list");
await p.goto(`${base}/invoice/${token}`, { waitUntil: "networkidle" });
await p.getByTestId("fee-breakdown").waitFor({ timeout: 15000 });
await p.waitForTimeout(2500);
await shot(p, "payer-card", true);

// Username claim + resolver (settings).
const s = await pageFor(payer);
await s.goto(`${base}/app/settings`, { waitUntil: "networkidle" });
await s.getByLabel(/username/i).first().fill(`${ph}_studio`.slice(0, 20));
await s.getByText(/is available|taken|reserved/).first().waitFor({ timeout: 10000 }).catch(() => null);
await s.getByTestId("lookup").getByRole("combobox").fill(`@${mh}`);
await s.getByTestId("lookup").getByTestId("resolved-recipient").waitFor({ timeout: 10000 });
await shot(s, "username-claim-and-resolver", true);

// Mobile create view.
const mm = await pageFor(merchant, 390, 844);
await mm.goto(`${base}/app`, { waitUntil: "networkidle" });
await shot(mm, "mobile-home");

await browser.close();
if (errors.length) {
  console.error("console/page errors:\n" + errors.join("\n"));
  process.exit(1);
}
