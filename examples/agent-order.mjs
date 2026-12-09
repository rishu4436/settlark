const api = process.env.SETTLARK_API_URL?.replace(/\/$/, "") ?? "";
const escrow = process.env.ESCROW_ADDRESS?.trim() ?? "";
const orderId = process.env.ORDER_ID?.trim() ?? "";
const missing = [];
if (!api) missing.push("SETTLARK_API_URL");
if (!escrow) missing.push("ESCROW_ADDRESS");
if (!orderId) missing.push("ORDER_ID");
if (missing.length > 0) {
  console.error(`SETTLARK API or contracts are not configured (${missing.join(", ")}). This example does not sign or settle.`);
  process.exit(1);
}

const headers = { accept: "application/json" };
if (process.env.SETTLARK_COOKIE) headers.cookie = process.env.SETTLARK_COOKIE;
if (process.env.SETTLARK_API_KEY) headers.authorization = `Bearer ${process.env.SETTLARK_API_KEY}`;

try {
  const response = await fetch(`${api}/api/v1/orders/${encodeURIComponent(orderId)}`, { headers });
  const text = await response.text();
  if (!response.ok) {
    console.error(`API rejected the order read (${response.status}). No transaction was sent. ${text}`);
    process.exit(1);
  }
  console.log(text);
  console.error("Read only. The worker submits escrow.settle only when WORKER_SIGNER_KEY is configured on the worker.");
} catch (error) {
  const message = error instanceof Error ? error.message : "request failed";
  console.error(`API is not reachable at ${api}. No transaction was sent. ${message}`);
  process.exit(1);
}
