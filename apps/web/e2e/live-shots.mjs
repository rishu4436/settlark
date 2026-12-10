// Extra live screenshots that need no transaction: username claim (fresh throwaway wallet typing a free handle),
// merchant activity drawer, and mobile create. Sign-in is a message signature in Node only.
import { chromium } from "playwright-core";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const base = (process.env.LIVE_URL || "https://settlark.vercel.app").replace(/\/$/, "");
const dir = process.env.LIVE_DIR || "shots";
const origin = new URL(base).origin;
const host = new URL(base).hostname;
async function signIn(key) {
  const account = privateKeyToAccount(key);
  const post = (path, body) => fetch(`${base}/api/v1/${path}`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
  const challenge = await (await post("auth/challenge", { address: account.address, chainId: 44005 })).json();
  const verify = await post("auth/verify", { message: challenge.message, signature: await account.signMessage({ message: challenge.message }) });
  if (!verify.ok) throw new Error(`sign-in failed HTTP ${verify.status}`);
  return verify.headers.getSetCookie().map((c) => { const [name, ...rest] = c.split(";")[0].split("="); return { name, value: rest.join("="), domain: host, path: "/", secure: true, sameSite: "Lax" }; });
}
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = [];
async function pageFor(cookies, width = 1360, height = 900) {
  const ctx = await browser.newContext({ viewport: { width, height } });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_ABORTED/.test(m.text())) errors.push(m.text()); });
  return page;
}
const fresh = await signIn(generatePrivateKey());
const s = await pageFor(fresh);
await s.goto(`${base}/app/settings`, { waitUntil: "networkidle" });
await s.locator("#handle").fill(`demo_${Date.now().toString(36).slice(-5)}`);
await s.getByText(/is available/).waitFor({ timeout: 15000 });
await s.getByTestId("lookup").getByRole("combobox").fill("@lark_payer");
await s.getByTestId("lookup").getByTestId("resolved-recipient").waitFor({ timeout: 15000 });
await s.waitForTimeout(600);
await s.screenshot({ path: `${dir}/ux-username-claim.png`, fullPage: true });
const merchant = await signIn(process.env.LIVE_MERCHANT_KEY);
const a = await pageFor(merchant);
await a.goto(`${base}/app/activity`, { waitUntil: "networkidle" });
await a.getByTestId("activity-list").getByRole("button").first().click();
await a.getByTestId("activity-drawer").waitFor();
await a.waitForTimeout(600);
await a.screenshot({ path: `${dir}/ux-activity-drawer.png` });
const m = await pageFor(merchant, 390, 844);
await m.goto(`${base}/app/invoices/new`, { waitUntil: "networkidle" });
await m.getByLabel("Bill to").fill("@lark_payer");
await m.getByPlaceholder("What it’s for").first().fill("Design review");
await m.getByLabel("Amount (tUSD8)").first().fill("0.02");
await m.keyboard.press("Escape");
await m.waitForTimeout(1200);
await m.screenshot({ path: `${dir}/ux-mobile-create.png` });
await browser.close();
console.log(errors.length ? `errors: ${errors.join(" | ")}` : "no console errors");
process.exit(errors.length ? 1 : 0);
