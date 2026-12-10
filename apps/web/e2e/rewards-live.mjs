// Read-only live check of the rewards API for the two testnet wallets. Prints balances, missions and the newest ledger rows.
// Keys come from LIVE_MERCHANT_KEY / LIVE_PAYER_KEY in the caller's environment and are never printed.
import { privateKeyToAccount } from "viem/accounts";

const base = (process.env.LIVE_URL || "https://settlark.vercel.app").replace(/\/$/, "");
const origin = new URL(base).origin;

async function session(key) {
  const account = privateKeyToAccount(key);
  const post = (path, body) => fetch(`${base}/api/v1/${path}`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
  const challenge = await (await post("auth/challenge", { address: account.address, chainId: 44005 })).json();
  const verify = await post("auth/verify", { message: challenge.message, signature: await account.signMessage({ message: challenge.message }) });
  if (!verify.ok) throw new Error(`sign-in failed HTTP ${verify.status}`);
  const pairs = verify.headers.getSetCookie().map((c) => c.split(";")[0]);
  return { address: account.address, cookie: pairs.join("; ") };
}

for (const [label, key] of [["merchant", process.env.LIVE_MERCHANT_KEY], ["payer", process.env.LIVE_PAYER_KEY]]) {
  if (!key) continue;
  const s = await session(key);
  const res = await fetch(`${base}/api/v1/rewards`, { headers: { cookie: s.cookie, origin } });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) { console.log(label, s.address, "HTTP", res.status, JSON.stringify(body)); continue; }
  console.log(label, s.address, JSON.stringify({ status: res.status, credited: body.credited, pending: body.pending, level: body.level.name, rank: body.rank, season: body.season?.name, done: body.missions.filter((m) => m.state !== "open").map((m) => `${m.key}:${m.state}`), ledger: body.ledger.slice(0, 6).map((r) => ({ mission: r.mission, points: r.points, status: r.status, at: r.createdAt })) }));
}
