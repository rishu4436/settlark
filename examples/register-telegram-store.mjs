// Run with the BotFather token and webhook secret injected into the environment.
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
let origin;
try {
  origin = new URL(process.env.APP_ORIGIN ?? "");
} catch {
  // The configuration check below reports errors without printing inputs.
}
if (!token || !/^\d+:[A-Za-z0-9_-]+$/.test(token) || !secret || !/^[A-Za-z0-9_-]{32,256}$/.test(secret) || origin?.protocol !== "https:" || origin.username || origin.password) {
  console.error("Set TELEGRAM_BOT_TOKEN, a 32–256 character TELEGRAM_WEBHOOK_SECRET, and a public HTTPS APP_ORIGIN.");
  process.exit(1);
}

try {
  const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: new URL("/api/telegram/store", origin).href, secret_token: secret, allowed_updates: ["message"] }),
    redirect: "error",
    signal: globalThis.AbortSignal.timeout(10_000),
  });
  if (response.ok && (await response.json()).ok === true) {
    console.log("Telegram storefront webhook registered.");
  } else {
    console.error(`Telegram rejected webhook registration (HTTP ${response.status}).`);
    process.exitCode = 1;
  }
} catch {
  console.error("Could not register the Telegram webhook.");
  process.exitCode = 1;
}
