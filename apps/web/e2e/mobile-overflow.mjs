// Phone-width check (375px): every route must fit the viewport with no horizontal scroll. Signs in a throwaway wallet.
// Usage: OVERFLOW_URL=https://settlark.vercel.app [OVERFLOW_INVOICE=<token>] node e2e/mobile-overflow.mjs
/* global document, innerWidth, window */
import { chromium } from "playwright-core";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
const base = (process.env.OVERFLOW_URL || "http://127.0.0.1:3000").replace(/\/$/, ""); const origin = new URL(base).origin; const host = new URL(base).hostname;
const account = privateKeyToAccount(generatePrivateKey());
const post = (p, b) => fetch(`${base}/api/v1/${p}`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(b) });
const ch = await (await post("auth/challenge", { address: account.address, chainId: 44005 })).json();
const v = await post("auth/verify", { message: ch.message, signature: await account.signMessage({ message: ch.message }) });
const cookies = v.headers.getSetCookie().map((c) => { const [n, ...r] = c.split(";")[0].split("="); return { name: n, value: r.join("="), domain: host, path: "/" }; });
const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await b.newContext({ viewport: { width: 375, height: 800 } }); await ctx.addCookies(cookies);
const page = await ctx.newPage();
let failed = 0;
for (const r of ["/", "/sign-in", "/app", "/app/invoices", "/app/invoices?tab=received", "/app/invoices/new", "/app/invoices/new?mode=link", "/app/activity", "/app/links", "/app/people", "/app/settings", ...(process.env.OVERFLOW_INVOICE ? [`/invoice/${process.env.OVERFLOW_INVOICE}`] : [])]) {
  await page.goto(base + r, { waitUntil: "networkidle" });
  if (r === "/app/invoices/new") { await page.getByLabel("Bill to").fill("0x73C7A41B61e1149dc519E08CdeC20F20A64cAa6c"); await page.waitForTimeout(1500); }
  const w = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  if (w[0] > w[1]) console.log(await page.evaluate(() => { const leaf = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && ![...e.children].some((c) => c.getBoundingClientRect().right > innerWidth + 1)); return leaf.slice(0, 2).map((e) => { const chain = []; for (let a = e; a && a !== document.body; a = a.parentElement) chain.push(a.tagName + "[" + Math.round(a.getBoundingClientRect().width) + "]" + String(a.className).slice(0, 50)); return chain.join("\n   < "); }).join("\n\n"); }));
  if (w[0] > w[1]) failed += 1;
  console.log(w[0] > w[1] ? "OVERFLOW" : "ok", r, w.join("/"));
}
await b.close();
process.exit(failed ? 1 : 0);
