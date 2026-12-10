// Loading-indicator check: every loading UI should be the brand Loader. Usage:
/* global window, CustomEvent */
//   LOAD_URL=http://127.0.0.1:3191 LOAD_DIR=out node e2e/loading-verify.mjs
/* global document, innerWidth */
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const base = (process.env.LOAD_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const dir = process.env.LOAD_DIR || "loading-out";
mkdirSync(`${dir}/frames`, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const errors = [];
const watch = (p) => {
  p.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error" && !/ERR_ABORTED/.test(m.text())) errors.push(`console: ${m.text()}`); });
};

async function slowMe(ctx, ms = 6000) {
  await ctx.route("**/api/v1/me", async (r) => { await new Promise((res) => setTimeout(res, ms)); await r.continue(); });
}

// 1. Full-page load: delay the session check so the desk shows its loading state; capture frames.
for (const [w, name] of [[1360, "desktop"], [375, "mobile"]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: w === 375 ? 800 : 860 }, deviceScaleFactor: 1 });
  await slowMe(ctx, 8000);
  const p = await ctx.newPage(); watch(p);
  await p.goto(base + "/app", { waitUntil: "commit" });
  const frames = w === 1360 ? 50 : 1;
  for (let i = 0; i < frames; i++) {
    await p.evaluate((ms) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = ms; } }, (i * 1000) / 25);
    const file = w === 1360 ? `${dir}/frames/p${String(i).padStart(3, "0")}.png` : `${dir}/loading-page-375.png`;
    await p.screenshot({ path: file });
  }
  const n = await p.locator("[data-testid=loader]").count();
  const [sw, iw] = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  console.log(`full-page loading (${name}): loaders=${n} width=${sw}/${iw}`);
  await ctx.close();
}

// 2. Button loading: sign-in button busy state (network delayed, no signature performed).
{
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 700 } });
  const p = await ctx.newPage(); watch(p);
  await p.addInitScript(() => {
    // Minimal injected wallet that never returns a signature: keeps the button in its busy state.
    const provider = { request: async ({ method }) => { if (method === "eth_requestAccounts" || method === "eth_accounts") return ["0x" + "11".repeat(20)]; if (method === "eth_chainId") return "0xabe5"; await new Promise(() => {}); }, on() {}, removeListener() {} };
    const info = { uuid: "00000000-0000-4000-8000-000000000001", name: "Test Wallet", icon: "", rdns: "test.wallet" };
    window.addEventListener("eip6963:requestProvider", () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) })));
  });
  await p.goto(base + "/sign-in", { waitUntil: "networkidle" });
  try {
    await p.getByRole("button", { name: /connect wallet/i }).first().click({ timeout: 5000 });
    const choice = p.getByRole("dialog").getByRole("button", { name: /test wallet/i });
    if (await choice.count()) await choice.click();
    await p.waitForTimeout(800);
    await p.getByRole("button", { name: /sign in with wallet/i }).click({ timeout: 5000 });
    await p.waitForTimeout(1200);
    const loaders = await p.locator("[data-testid=loader]").count();
    console.log(`sign-in busy: loaders=${loaders}`);
    for (let i = 0; i < 50; i++) {
      await p.evaluate((ms) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = ms; } }, (i * 1000) / 25);
      await p.screenshot({ path: `${dir}/frames/b${String(i).padStart(3, "0")}.png` });
    }
  } catch (e) {
    console.log("sign-in busy capture skipped:", String(e).split("\n")[0]);
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? `ERRORS:\n${errors.join("\n")}` : "no console errors");
