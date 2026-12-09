const api = process.env.SETTLARK_API_URL?.replace(/\/$/, "") ?? "";
const checkout = process.env.CHECKOUT_ADDRESS?.trim() ?? "";
const recipient = process.env.CHECKOUT_RECIPIENT?.trim() ?? "";
const amount = process.env.CHECKOUT_AMOUNT?.trim() ?? "";
const missing = [];
if (!api) missing.push("SETTLARK_API_URL");
if (!checkout) missing.push("CHECKOUT_ADDRESS");
if (!recipient) missing.push("CHECKOUT_RECIPIENT");
if (!/^\d+$/.test(amount) || amount === "0") missing.push("CHECKOUT_AMOUNT (positive integer base units)");
if (missing.length > 0) {
  console.error(`SETTLARK API or contracts are not configured (${missing.join(", ")}). No checkout was created and no transaction was sent.`);
  process.exit(1);
}

const scale = 1_000_000n;
const value = BigInt(amount);
const whole = value / scale;
const fraction = (value % scale).toString().padStart(6, "0").replace(/0+$/, "");
const apiAmount = fraction ? `${whole}.${fraction}` : `${whole}`;
const headers = { accept: "application/json", "content-type": "application/json" };
if (process.env.SETTLARK_COOKIE) headers.cookie = process.env.SETTLARK_COOKIE;
if (process.env.SETTLARK_CSRF) headers["x-settlark-csrf"] = process.env.SETTLARK_CSRF;
if (process.env.SETTLARK_API_KEY) headers.authorization = `Bearer ${process.env.SETTLARK_API_KEY}`;

try {
  const response = await fetch(`${api}/api/v1/checkouts`, {
    method: "POST",
    headers,
    body: JSON.stringify({ amount: apiAmount, recipient }),
  });
  const text = await response.text();
  if (!response.ok) {
    console.error(`API rejected the checkout (${response.status}). No transaction was sent. ${text}`);
    process.exit(1);
  }
  console.log(text);
} catch (error) {
  const message = error instanceof Error ? error.message : "request failed";
  console.error(`API is not reachable at ${api}. No checkout was created and no transaction was sent. ${message}`);
  process.exit(1);
}
