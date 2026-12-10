/* global document, window */
// Live screenshots + checks for /app/rewards: no console errors, no sideways scroll at 375px, nav entry and header chip present.
// Sign-in is a message signature made in Node from LIVE_MERCHANT_KEY / LIVE_PAYER_KEY (never printed).
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { privateKeyToAccount } from "viem/accounts";

const base = (process.env.LIVE_URL || "https://settlark.vercel.app").replace(/\/$/, "");
const dir = process.env.LIVE_DIR || "../../docs/screenshots";
const origin = new URL(base).origin;
const host = new URL(base).hostname;
mkdirSync(dir, { recursive: true });

async function signIn(key) {
  const account = privateKeyToAccount(key);
  const post = (path, body) => fetch(`${base}/api/v1/${path}`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
  const challenge = await (await post("auth/challenge", { address: account.address, chainId: 44005 })).json();
  const verify = await post("auth/verify", { message: challenge.message, signature: await account.signMessage({ message: challenge.message }) });
  if (!verify.ok) throw new Error(`sign-in failed HTTP ${verify.status}`);
  return verify.headers.getSetCookie().map((c) => { const [name, ...rest] = c.split(";")[0].split("="); return { name, value: rest.join("="), domain: host, path: "/", secure: base.startsWith("https"), sameSite: "Lax" }; });
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = [];
const results = [];
async function open(cookies, width, height, path, name, theme) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme });
  await ctx.addCookies(cookies);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|ERR_ABORTED/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Rewards", level: 1 }).waitFor({ timeout: 20000 });
  await page.getByTestId("rw-credited").waitFor({ timeout: 20000 });
  await page.waitForTimeout(700);
  const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));
  const chip = await page.getByTestId("points-chip").count();
  const navEntry = await page.getByRole("link", { name: /^Rewards$/ }).count();
  results.push({ name, width, scrollWidth: overflow.sw, innerWidth: overflow.iw, fits: overflow.sw <= overflow.iw, chip: chip > 0, navLinks: navEntry });
  await page.screenshot({ path: `${dir}/rewards-${name}.png`, fullPage: true });
  return page;
}

const merchant = await signIn(process.env.LIVE_MERCHANT_KEY);
const payer = await signIn(process.env.LIVE_PAYER_KEY);
await open(merchant, 1360, 900, "/app/rewards", "merchant-desktop", "light");
await open(merchant, 375, 812, "/app/rewards", "merchant-mobile-375", "light");
await open(payer, 375, 812, "/app/rewards", "payer-mobile-375", "dark");
await open(payer, 1360, 900, "/app/rewards", "payer-desktop-dark", "dark");
await browser.close();
console.log(JSON.stringify(results, null, 1));
console.log(errors.length ? `console errors: ${errors.join(" | ")}` : "no console errors");
process.exit(errors.length || results.some((r) => !r.fits || !r.chip) ? 1 : 0);
