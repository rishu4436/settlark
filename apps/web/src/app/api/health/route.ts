import { sql } from "drizzle-orm";
import { getDb, schema } from "@settlark/db";
import { publicClientFor } from "@settlark/chain";
import { databaseReady } from "../../../server/ready";

/**
 * GET /api/health            -> liveness (process is up; no dependencies touched).
 * GET /api/health?ready=1    -> readiness: DB + migration count, RPC chain id + head, configured contracts have code,
 *                               indexer lag. Never returns credentials or connection strings.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const base = { service: "settlark", time: new Date().toISOString() };
  if (!url.searchParams.has("ready")) return Response.json({ ...base, live: true });

  const configuredChain = Number(process.env.CHAIN_ID ?? 44005);
  const body: Record<string, unknown> = { ...base, chainId: configuredChain, database: "unknown", rpc: "unknown" };
  let head: bigint | null = null;
  let ok = true;
  try {
    await databaseReady();
    const db = getDb();
    await db.select({ id: schema.seasons.id }).from(schema.seasons).limit(1);
    const applied = await db.execute(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
    body.database = "ok";
    body.migrations = (applied as unknown as { n: number }[])[0]?.n ?? null;
  } catch {
    body.database = "unavailable";
    ok = false;
  }
  try {
    const client = publicClientFor(configuredChain, process.env.RPC_URL);
    const [chainId, block] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
    head = block;
    body.rpc = chainId === configuredChain ? "ok" : "wrong_chain";
    body.block = block.toString();
    if (chainId !== configuredChain) ok = false;
    const contracts: Record<string, string> = {};
    for (const [name, env] of [
      ["checkout", "NEXT_PUBLIC_CHECKOUT_ADDRESS"],
      ["escrow", "NEXT_PUBLIC_ESCROW_ADDRESS"],
      ["claim", "NEXT_PUBLIC_CLAIM_ESCROW_ADDRESS"],
      ["batch", "NEXT_PUBLIC_BATCH_PAYOUT_ADDRESS"],
      ["subscription", "NEXT_PUBLIC_SUBSCRIPTION_ADDRESS"],
    ] as const) {
      const address = process.env[env];
      if (!address) {
        contracts[name] = "not_configured";
        continue;
      }
      const code = await client.getCode({ address: address as `0x${string}` }).catch(() => undefined);
      contracts[name] = code && code !== "0x" ? "deployed" : "no_code";
      if (contracts[name] === "no_code") ok = false;
    }
    body.contracts = contracts;
  } catch {
    body.rpc = "unavailable";
    ok = false;
  }
  if (body.database === "ok" && head !== null) {
    try {
      const rows = await getDb().select({ lastBlock: schema.indexerCheckpoints.lastBlock }).from(schema.indexerCheckpoints);
      body.indexerLag = rows.length ? (head - BigInt(Math.min(...rows.map((r) => r.lastBlock)))).toString() : "no_checkpoints";
    } catch {
      body.indexerLag = "unknown";
    }
  }
  return Response.json({ ...body, ready: ok }, { status: ok ? 200 : 503 });
}
