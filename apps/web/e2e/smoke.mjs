// Browser smoke check: every main route must render with no uncaught page error and no "Application error" screen.
// Usage: SMOKE_URL=http://127.0.0.1:3000 node e2e/smoke.mjs   (CHROME_PATH optional; needs playwright-core)
// An EIP-6963 wallet is announced on every page so wallet-dependent UI (sign-in, pay) is exercised too.
import { chromium } from "playwright-core";

const base = (process.env.SMOKE_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const APP_ROUTES = ["/app", "/app/invoices", "/app/invoices?tab=received", "/app/invoices/new", "/app/invoices/new?mode=link", "/app/activity", "/app/links", "/app/people", "/app/settings", "/app/agent-pay"];
const routes = ["/", "/how-it-works", "/use-cases", "/security", "/pricing", "/developers", "/rewards-program", "/faq", "/sign-in", ...APP_ROUTES, "/studio", "/studio/merchant-store", "/studio/tools", "/studio/payroll", "/studio/invoices", "/dev/outbox", "/pay/smoke-token", "/invoice/smoke-token", "/claim/smoke-id", "/s/smoke-store", "/does-not-exist"];
// SMOKE_SIGNIN=1: also sign in with a throwaway random wallet (SIWE from Node; the key never leaves this process and holds
// no funds) and visit every /app route signed in. Needs a server with a database.
const signedIn = process.env.SMOKE_SIGNIN === "1";
const wallet = `
  window.addEventListener("eip6963:requestProvider", () => {
    window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({
      info: { uuid: "00000000-0000-4000-8000-000000000001", name: "Smoke Wallet", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "test.smoke" },
      provider: { request: async () => null, on() {}, removeListener() {} } }) }));
  });`;

async function sessionCookies() {
  const { generatePrivateKey, privateKeyToAccount } = await import("viem/accounts");
  const account = privateKeyToAccount(generatePrivateKey());
  const origin = new URL(base).origin;
  const post = (path, body, cookie) => fetch(`${base}/api/v1/${path}`, { method: "POST", headers: { "content-type": "application/json", origin, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
  const cfg = await (await fetch(`${base}/api/v1/config`)).json();
  const challenge = await (await post("auth/challenge", { address: account.address, chainId: cfg.chainId })).json();
  if (!challenge.message) throw new Error(`challenge failed: ${JSON.stringify(challenge).slice(0, 200)}`);
  const verify = await post("auth/verify", { message: challenge.message, signature: await account.signMessage({ message: challenge.message }) });
  if (!verify.ok) throw new Error(`verify failed: HTTP ${verify.status}`);
  const host = new URL(base).hostname;
  const cookies = verify.headers.getSetCookie().map((c) => {
    const [pair] = c.split(";");
    const [name, ...rest] = pair.split("=");
    return { name, value: rest.join("="), domain: host, path: "/", secure: base.startsWith("https"), sameSite: "Lax" };
  });
  return { cookies, address: account.address };
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, channel: process.env.CHROME_PATH ? undefined : "chrome", args: ["--no-sandbox"] });
let failed = 0;
const session = signedIn ? await sessionCookies() : null;
if (session) console.log(`signed in as throwaway wallet ${session.address}`);
const plan = [...routes.map((route) => ({ route, auth: false })), ...(session ? APP_ROUTES.map((route) => ({ route, auth: true })) : [])];
for (const { route, auth } of plan) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript(wallet);
  if (auth) await context.addCookies(session.cookies);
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
  if (auth && (await page.getByText("Your wallet is your account").count()) > 0) problems.push("signed-in route showed the sign-in gate");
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
  console.log(`${problems.length ? "FAIL" : "ok  "} ${auth ? "[signed in] " : ""}${route} (HTTP ${status})${problems.length ? "\n  - " + problems.join("\n  - ") : ""}`);
  if (problems.length) failed += 1;
  if (route === "/" && process.env.SMOKE_SHOT) await page.screenshot({ path: process.env.SMOKE_SHOT, fullPage: true });
  await context.close();
}
await browser.close();
if (failed) {
  console.error(`${failed} route(s) failed`);
  process.exit(1);
}
