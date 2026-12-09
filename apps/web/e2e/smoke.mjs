// Browser smoke check: every main route must render with no uncaught page error and no "Application error" screen.
// Usage: SMOKE_URL=http://127.0.0.1:3000 node e2e/smoke.mjs   (CHROME_PATH optional; needs playwright-core)
// An EIP-6963 wallet is announced on every page so wallet-dependent UI (sign-in, pay) is exercised too.
import { chromium } from "playwright-core";

const base = (process.env.SMOKE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const routes = ["/", "/how-it-works", "/use-cases", "/security", "/pricing", "/developers", "/rewards-program", "/faq", "/sign-in", "/app", "/app/orders", "/app/payroll", "/dev/outbox", "/pay/smoke-token", "/invoice/smoke-token", "/claim/smoke-id", "/s/smoke-store", "/does-not-exist"];
const wallet = `
  window.addEventListener("eip6963:requestProvider", () => {
    window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({
      info: { uuid: "00000000-0000-4000-8000-000000000001", name: "Smoke Wallet", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "test.smoke" },
      provider: { request: async () => null, on() {}, removeListener() {} } }) }));
  });`;

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : "chrome", args: ["--no-sandbox"] });
let failed = 0;
for (const route of routes) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript(wallet);
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(`uncaught: ${e.message.split("\n")[0]}`));
  page.on("console", (m) => {
    // Failed API calls on unauthenticated/placeholder routes log "Failed to load resource"; only real JS errors count.
    if (m.type() === "error" && !/Failed to load resource|ERR_ABORTED/.test(m.text())) problems.push(`console: ${m.text().slice(0, 200)}`);
  });
  const res = await page.goto(base + route, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(1000);
  if ((await page.getByText("Application error").count()) > 0) problems.push("Next.js 'Application error' screen shown");
  if ((await page.getByText("hit a problem").count()) > 0) problems.push("error boundary shown");
  if (route === "/sign-in") {
    // open the wallet picker: this is the path that used to crash
    try {
      await page.getByRole("button", { name: "Connect wallet" }).click({ timeout: 5000 });
      await page.waitForTimeout(500);
      if ((await page.getByText("Smoke Wallet").count()) === 0) problems.push("announced wallet not listed in picker");
    } catch {
      problems.push("Connect wallet button missing or not clickable");
    }
  }
  const status = res?.status();
  if (route !== "/does-not-exist" && status && status >= 500) problems.push(`HTTP ${status}`);
  console.log(`${problems.length ? "FAIL" : "ok  "} ${route} (HTTP ${status})${problems.length ? "\n  - " + problems.join("\n  - ") : ""}`);
  if (problems.length) failed += 1;
  if (route === "/" && process.env.SMOKE_SHOT) await page.screenshot({ path: process.env.SMOKE_SHOT, fullPage: true });
  await context.close();
}
await browser.close();
if (failed) {
  console.error(`${failed} route(s) failed`);
  process.exit(1);
}
